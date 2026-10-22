'use strict';

/**
 * Exact ECMAScript decoding and encoding of string literal and template literal contents
 * (SPEC section 5, "Literal decoding", and section 7).
 *
 * Every decoder returns `map`: map[k] is the index into `content` where the source of value
 * code unit k starts, and map[value.length] === content.length. A value boundary k is a safe
 * place to split the literal when isBoundary(decoded, k) is true; the source range of the value
 * slice [a, b) is then [map[a], map[b]).
 */

const SINGLE_ESCAPES = Object.freeze({
  "'": "'", '"': '"', '\\': '\\', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
});

const HEX = /^[0-9a-fA-F]$/;

/** @param {string} c */
const isOctal = (c) => c >= '0' && c <= '7';
/** @param {string} c */
const isDecimal = (c) => c >= '0' && c <= '9';
/** @param {number} u */
const isHigh = (u) => u >= 0xd800 && u <= 0xdbff;
/** @param {number} u */
const isLow = (u) => u >= 0xdc00 && u <= 0xdfff;

/**
 * Collects decoded code units and the source index each one came from.
 */
class Builder {
  constructor() {
    this.parts = [];
    this.map = [];
  }

  /**
   * Appends `text` (one or more code units) produced by the source starting at `at`.
   * @param {string} text
   * @param {number} at
   * @param {boolean} [ownIndexes]  true for raw source characters: unit j maps to at + j
   */
  push(text, at, ownIndexes) {
    this.parts.push(text);
    for (let j = 0; j < text.length; j++) this.map.push(ownIndexes ? at + j : at);
  }

  /**
   * @param {number} end  content.length
   * @returns {{value: string, map: number[]}}
   */
  finish(end) {
    this.map.push(end);
    return { value: this.parts.join(''), map: this.map };
  }
}

/**
 * Length of the line terminator sequence at content[i] (CRLF is 2), or 0.
 * @param {string} content
 * @param {number} i
 * @returns {number}
 */
function lineTerminatorAt(content, i) {
  const c = content[i];
  if (c === '\r') return content[i + 1] === '\n' ? 2 : 1;
  if (c === '\n' || c === '\u2028' || c === '\u2029') return 1;
  return 0;
}

/**
 * Reads \xHH, \uHHHH or \u{H+} starting at the backslash at i.
 * @param {string} content
 * @param {number} i
 * @returns {{text: string, length: number}|null}  null when malformed
 */
function readHexEscape(content, i) {
  const kind = content[i + 1];
  if (kind === 'x') {
    const h = content.slice(i + 2, i + 4);
    if (h.length === 2 && HEX.test(h[0]) && HEX.test(h[1])) return { text: String.fromCharCode(parseInt(h, 16)), length: 4 };
    return null;
  }
  if (content[i + 2] === '{') {
    const close = content.indexOf('}', i + 3);
    if (close < 0) return null;
    const h = content.slice(i + 3, close);
    if (h.length === 0 || ![...h].every((c) => HEX.test(c))) return null;
    const cp = parseInt(h, 16);
    if (cp > 0x10ffff) return null;
    return { text: String.fromCodePoint(cp), length: close + 1 - i };
  }
  const h = content.slice(i + 2, i + 6);
  if (h.length === 4 && [...h].every((c) => HEX.test(c))) return { text: String.fromCharCode(parseInt(h, 16)), length: 6 };
  return null;
}

/**
 * Length of the source character at i: 2 for a surrogate pair, else 1.
 * @param {string} content
 * @param {number} i
 * @returns {number}
 */
function charLength(content, i) {
  return isHigh(content.charCodeAt(i)) && isLow(content.charCodeAt(i + 1)) ? 2 : 1;
}

/**
 * Reads a legacy octal escape (Annex B LegacyOctalEscapeSequence) at the backslash at i.
 * @param {string} content
 * @param {number} i
 * @returns {{text: string, length: number}}
 */
function readLegacyOctal(content, i) {
  const first = content[i + 1];
  const max = first <= '3' ? 3 : 2;
  let digits = first;
  while (digits.length < max && isOctal(content[i + 1 + digits.length] || '')) digits += content[i + 1 + digits.length];
  return { text: String.fromCharCode(parseInt(digits, 8)), length: 1 + digits.length };
}

/**
 * Decodes the content of a '...' or "..." literal (the text between the quotes).
 * Legacy octal escapes (\101, \01) and \8 \9 decode as sloppy-mode JavaScript does, and set
 * `legacyOctal` so the caller can mark the literal read-only (strict code rejects them).
 * @param {string} content
 * @returns {{value: string, map: number[], legacyOctal: boolean, error: string|null}}
 */
function decodeStringContent(content) {
  const out = new Builder();
  let legacyOctal = false;
  let error = null;
  let i = 0;
  while (i < content.length) {
    if (content[i] !== '\\') {
      const n = charLength(content, i);
      out.push(content.slice(i, i + n), i, true);
      i += n;
      continue;
    }
    const d = content[i + 1];
    if (d === undefined) { error = 'a backslash at the end of the string'; out.push('\\', i, true); i += 1; continue; }
    const lt = lineTerminatorAt(content, i + 1);
    if (lt) { i += 1 + lt; continue; }
    if (Object.prototype.hasOwnProperty.call(SINGLE_ESCAPES, d)) { out.push(SINGLE_ESCAPES[d], i); i += 2; continue; }
    if (d === 'x' || d === 'u') {
      const esc = readHexEscape(content, i);
      if (!esc) { error = `a malformed \\${d} escape`; out.push(d, i); i += 2; continue; }
      out.push(esc.text, i);
      i += esc.length;
      continue;
    }
    if (d === '0' && !isDecimal(content[i + 2] || '')) { out.push('\0', i); i += 2; continue; }
    if (isOctal(d)) {
      legacyOctal = true;
      const esc = readLegacyOctal(content, i);
      out.push(esc.text, i);
      i += esc.length;
      continue;
    }
    if (d === '8' || d === '9') { legacyOctal = true; out.push(d, i); i += 2; continue; }
    const n = charLength(content, i + 1);
    out.push(content.slice(i + 1, i + 1 + n), i);
    i += 1 + n;
  }
  return { ...out.finish(content.length), legacyOctal, error };
}

/**
 * Decodes one template literal chunk to its cooked value (the text between ` and ${, between
 * } and ${, or between } and `). CRLF and CR become LF. A NotEscapeSequence (\1, \01, a bad \x
 * or \u) makes the cooked value undefined: `invalid` then says why and `value` is unusable.
 * @param {string} content
 * @returns {{value: string, map: number[], invalid: string|null}}
 */
function decodeTemplateCooked(content) {
  const out = new Builder();
  let invalid = null;
  let i = 0;
  while (i < content.length) {
    const c = content[i];
    if (c === '\r') {
      out.push('\n', i);
      i += content[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (c !== '\\') {
      const n = charLength(content, i);
      out.push(content.slice(i, i + n), i, true);
      i += n;
      continue;
    }
    const d = content[i + 1];
    if (d === undefined) { invalid = 'a backslash at the end of the template'; i += 1; continue; }
    const lt = lineTerminatorAt(content, i + 1);
    if (lt) { i += 1 + lt; continue; }
    if (Object.prototype.hasOwnProperty.call(SINGLE_ESCAPES, d)) { out.push(SINGLE_ESCAPES[d], i); i += 2; continue; }
    if (d === 'x' || d === 'u') {
      const esc = readHexEscape(content, i);
      if (!esc) { invalid = invalid || `a malformed \\${d} escape`; out.push(d, i); i += 2; continue; }
      out.push(esc.text, i);
      i += esc.length;
      continue;
    }
    if (d === '0' && !isDecimal(content[i + 2] || '')) { out.push('\0', i); i += 2; continue; }
    if (isDecimal(d)) { invalid = invalid || `the escape \\${d}${isDecimal(content[i + 2] || '') ? content[i + 2] : ''}`; out.push(d, i); i += 2; continue; }
    const n = charLength(content, i + 1);
    out.push(content.slice(i + 1, i + 1 + n), i);
    i += 1 + n;
  }
  return { ...out.finish(content.length), invalid };
}

/**
 * The raw value of a template chunk (what String.raw and TemplateStringsArray.raw give):
 * the source text with CRLF and CR normalised to LF.
 * @param {string} content
 * @returns {{value: string, map: number[]}}
 */
function decodeTemplateRaw(content) {
  const out = new Builder();
  let i = 0;
  while (i < content.length) {
    if (content[i] === '\r') {
      out.push('\n', i);
      i += content[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    const n = charLength(content, i);
    out.push(content.slice(i, i + n), i, true);
    i += n;
  }
  return out.finish(content.length);
}

/**
 * True when value boundary k of a decoding can be used as a split point: it does not fall
 * inside one escape sequence, a CRLF, or a surrogate pair.
 * @param {{value: string, map: number[]}} decoded
 * @param {number} k
 * @returns {boolean}
 */
function isBoundary(decoded, k) {
  const { value, map } = decoded;
  if (k <= 0 || k >= value.length) return k === 0 || k === value.length;
  if (map[k] === map[k - 1]) return false;
  return !(isHigh(value.charCodeAt(k - 1)) && isLow(value.charCodeAt(k)));
}

/**
 * Escape for a code unit that must never be written raw: line terminators, C0 controls other
 * than tab, and lone surrogates (UTF-8 cannot hold them). Returns null when the unit can be raw.
 * @param {string} value
 * @param {number} k
 * @returns {string|null}
 */
function controlEscape(value, k) {
  const u = value.charCodeAt(k);
  if (u === 0x08) return '\\b';
  if (u === 0x0c) return '\\f';
  if (u === 0x0b) return '\\v';
  if (u === 0x2028) return '\\u2028';
  if (u === 0x2029) return '\\u2029';
  if (u < 0x20 && u !== 0x09 && u !== 0x0a && u !== 0x0d) return '\\x' + u.toString(16).padStart(2, '0');
  if (isHigh(u) && !isLow(value.charCodeAt(k + 1))) return '\\u' + u.toString(16).padStart(4, '0');
  if (isLow(u) && !isHigh(value.charCodeAt(k - 1))) return '\\u' + u.toString(16).padStart(4, '0');
  return null;
}

/**
 * Encodes a runtime value as the content of a '...' or "..." literal: escapes the backslash, the
 * quote character, line terminators and control characters; everything else is written as is.
 * @param {string} value
 * @param {string} quote  "'" or '"'
 * @returns {string}
 */
function encodeStringContent(value, quote) {
  let out = '';
  for (let k = 0; k < value.length; k++) {
    const c = value[k];
    if (c === '\\') out += '\\\\';
    else if (c === quote) out += '\\' + quote;
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else out += controlEscape(value, k) || c;
  }
  return out;
}

/**
 * Encodes a runtime value as the content of a template chunk (cooked): escapes \, ` and ${
 * (and a trailing $, which could meet a { after it), writes LF as the file's newline and CR as \r.
 * @param {string} value
 * @param {'\n'|'\r\n'} newline
 * @returns {string}
 */
function encodeTemplateContent(value, newline) {
  let out = '';
  for (let k = 0; k < value.length; k++) {
    const c = value[k];
    if (c === '\\') out += '\\\\';
    else if (c === '`') out += '\\`';
    else if (c === '$' && (value[k + 1] === '{' || k === value.length - 1)) out += '\\$';
    else if (c === '\n') out += newline;
    else if (c === '\r') out += '\\r';
    else out += controlEscape(value, k) || c;
  }
  return out;
}

/**
 * Encodes a value as raw template content (String.raw and raw-reading tags), where nothing can
 * be escaped. Returns { ok: false, reason } when no raw text has this value.
 * @param {string} value
 * @param {'\n'|'\r\n'} newline
 * @returns {{ok: true, content: string}|{ok: false, reason: string}}
 */
function encodeRawTemplateContent(value, newline) {
  let out = '';
  let backslashes = 0;
  for (let k = 0; k < value.length; k++) {
    const c = value[k];
    const u = value.charCodeAt(k);
    if (c === '\r') return { ok: false, reason: 'a raw template cannot hold a carriage return' };
    if ((isHigh(u) && !isLow(value.charCodeAt(k + 1))) || (isLow(u) && !isHigh(value.charCodeAt(k - 1)))) {
      return { ok: false, reason: 'a raw template cannot hold a lone surrogate' };
    }
    if (c === '`' && backslashes % 2 === 0) return { ok: false, reason: 'a raw template cannot hold a backtick' };
    if (c === '$' && value[k + 1] === '{' && backslashes % 2 === 0) return { ok: false, reason: 'a raw template cannot hold ${' };
    out += c === '\n' ? newline : c;
    backslashes = c === '\\' ? backslashes + 1 : 0;
  }
  if (backslashes % 2 === 1) return { ok: false, reason: 'a raw template cannot end with a backslash' };
  return { ok: true, content: out };
}

module.exports = {
  SINGLE_ESCAPES,
  decodeStringContent,
  decodeTemplateCooked,
  decodeTemplateRaw,
  isBoundary,
  encodeStringContent,
  encodeTemplateContent,
  encodeRawTemplateContent,
};
