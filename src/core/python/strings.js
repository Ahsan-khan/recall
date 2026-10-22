'use strict';

// Python string literals: exact decoding (with a source map) and encoding, ported from
// CPython's tokenizer and unicode-escape rules (checked against CPython 3.12 in the tests).
//
// All offsets here are UTF-16 indexes into the literal's content text (the characters
// between the quotes, or one chunk of an f-string between interpolations).

const { lookupUnicodeName } = require('./unicode-names');
const textops = require('./textops');

const BACKSLASH = 92;
const LF = 10;
const CR = 13;
const LBRACE = 123;
const RBRACE = 125;

const SIMPLE_ESCAPES = {
  92: '\\', 39: "'", 34: '"', 97: '\x07', 98: '\b', 102: '\f', 110: '\n', 114: '\r', 116: '\t', 118: '\v',
};

/**
 * Reads a string prefix ('', 'r', 'f', 'Rb', 'fR', 't', ...).
 * @param {string} prefix
 * @returns {{ raw: boolean, f: boolean, t: boolean, bytes: boolean, u: boolean }}
 */
function prefixFlags(prefix) {
  const p = String(prefix || '').toLowerCase();
  return { raw: p.includes('r'), f: p.includes('f'), t: p.includes('t'), bytes: p.includes('b'), u: p.includes('u') };
}

function isOctal(code) {
  return code >= 48 && code <= 55;
}

function hexValue(text, start, count) {
  if (start + count > text.length) return -1;
  let v = 0;
  for (let i = start; i < start + count; i++) {
    const c = text.charCodeAt(i);
    let d;
    if (c >= 48 && c <= 57) d = c - 48;
    else if (c >= 97 && c <= 102) d = c - 87;
    else if (c >= 65 && c <= 70) d = c - 55;
    else return -1;
    v = v * 16 + d;
  }
  return v;
}

/** Code point to a JS string; surrogate code points stay lone surrogates, as in Python. */
function charFromCode(cp) {
  return cp >= 0xd800 && cp <= 0xdfff ? String.fromCharCode(cp) : String.fromCodePoint(cp);
}

/**
 * Decodes literal content exactly as CPython does: escapes (unless raw), CRLF and lone CR
 * to LF (Python reads source with universal newlines), and doubled braces in f-strings.
 * Every value code unit gets the source range of the token that produced it.
 * A \N{name} that is not in the name table becomes a hole (no value characters).
 * @param {string} src  the content text
 * @param {{ raw?: boolean, fstring?: boolean }} [opts]
 * @returns {{ ok: true, value: string, starts: Int32Array, ends: Int32Array, holes: Array<{ at: number, start: number, end: number, name: string }> } | { ok: false, reason: string }}
 */
function decodeContent(src, opts = {}) {
  const raw = Boolean(opts.raw);
  const fstring = Boolean(opts.fstring);
  const n = src.length;
  const parts = [];
  const starts = [];
  const ends = [];
  const holes = [];
  let length = 0;
  const push = (text, s, e) => {
    parts.push(text);
    for (let k = 0; k < text.length; k++) { starts.push(s); ends.push(e); }
    length += text.length;
  };
  let i = 0;
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === CR) {
      const e = i + 1 < n && src.charCodeAt(i + 1) === LF ? i + 2 : i + 1;
      push('\n', i, e);
      i = e;
      continue;
    }
    if (fstring && (c === LBRACE || c === RBRACE)) {
      if (i + 1 < n && src.charCodeAt(i + 1) === c) {
        push(c === LBRACE ? '{' : '}', i, i + 2);
        i += 2;
        continue;
      }
      return { ok: false, reason: 'a single brace inside f-string text' };
    }
    if (c === BACKSLASH && !raw && i + 1 < n) {
      const step = decodeEscape(src, i, push, holes, () => length);
      if (!step.ok) return step;
      i = step.next;
      continue;
    }
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
      const c2 = src.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        push(src.slice(i, i + 2), i, i + 2);
        i += 2;
        continue;
      }
    }
    push(src[i], i, i + 1);
    i++;
  }
  return { ok: true, value: parts.join(''), starts: Int32Array.from(starts), ends: Int32Array.from(ends), holes };
}

/**
 * Decodes one backslash escape at src[i] (non-raw). Unknown escapes keep the backslash and
 * leave the next character to the main loop (so f"\{x}" keeps "\" and then the brace).
 */
function decodeEscape(src, i, push, holes, lengthNow) {
  const n = src.length;
  const c = src.charCodeAt(i + 1);
  if (c === LF || c === CR) {
    // line continuation: backslash + newline produce nothing
    const e = c === CR && i + 2 < n && src.charCodeAt(i + 2) === LF ? i + 3 : i + 2;
    return { ok: true, next: e };
  }
  if (SIMPLE_ESCAPES[c] !== undefined) {
    push(SIMPLE_ESCAPES[c], i, i + 2);
    return { ok: true, next: i + 2 };
  }
  if (isOctal(c)) {
    let j = i + 1;
    let v = 0;
    while (j < n && j < i + 4 && isOctal(src.charCodeAt(j))) { v = v * 8 + (src.charCodeAt(j) - 48); j++; }
    push(charFromCode(v), i, j);
    return { ok: true, next: j };
  }
  if (c === 120 || c === 117 || c === 85) { // x u U
    const count = c === 120 ? 2 : c === 117 ? 4 : 8;
    const v = hexValue(src, i + 2, count);
    if (v < 0) return { ok: false, reason: 'a truncated \\' + String.fromCharCode(c) + ' escape' };
    if (v > 0x10ffff) return { ok: false, reason: 'an escape above U+10FFFF' };
    push(charFromCode(v), i, i + 2 + count);
    return { ok: true, next: i + 2 + count };
  }
  if (c === 78) { // N
    if (src.charCodeAt(i + 2) !== LBRACE) return { ok: false, reason: 'a malformed \\N escape' };
    const close = src.indexOf('}', i + 3);
    if (close < 0 || close === i + 3) return { ok: false, reason: 'a malformed \\N escape' };
    const name = src.slice(i + 3, close);
    const ch = lookupUnicodeName(name);
    if (ch === null) holes.push({ at: lengthNow(), start: i, end: close + 1, name });
    else push(ch, i, close + 1);
    return { ok: true, next: close + 1 };
  }
  push('\\', i, i + 1);
  return { ok: true, next: i + 1 };
}

/**
 * Checks that `content` placed between the quotes is read back as exactly this content: no
 * early end of the string, no bare newline in a one-line string, no brace that would start an
 * f-string field, and no backslash that would swallow the closing quote.
 * @param {string} content
 * @param {{ quote: string, raw: boolean, fstring: boolean, atEnd: boolean }} opts
 * @returns {string|null}  null when it is fine, else the reason
 */
function contentProblem(content, opts) {
  const qc = opts.quote.charCodeAt(0);
  const triple = opts.quote.length === 3;
  const n = content.length;
  for (let i = 0; i < n; i++) {
    const c = content.charCodeAt(i);
    if (c === BACKSLASH) {
      if (i + 1 >= n) {
        if (opts.atEnd) return 'it would end with a backslash that escapes the closing quote';
        continue;
      }
      const nx = content.charCodeAt(i + 1);
      if (opts.fstring && (nx === LBRACE || nx === RBRACE)) continue; // the brace is still read as a brace
      if (!opts.raw && opts.fstring && nx === 78 && content.charCodeAt(i + 2) === LBRACE) {
        const close = content.indexOf('}', i + 3);
        if (close < 0) return 'a malformed \\N escape';
        i = close;
        continue;
      }
      i++; // the backslash takes the next character (quote, backslash, newline...)
      continue;
    }
    if ((c === LF || c === CR) && !triple) return 'a line break cannot appear in a one-line string';
    if (c === qc) {
      if (!triple) return 'an unescaped quote would end the string';
      if (content.charCodeAt(i + 1) === qc && content.charCodeAt(i + 2) === qc) return 'three quotes would end the string';
      let j = i;
      while (j < n && content.charCodeAt(j) === qc) j++;
      if (j === n && opts.atEnd) return 'a quote touching the closing quotes would end the string';
    }
    if (opts.fstring && (c === LBRACE || c === RBRACE)) {
      if (content.charCodeAt(i + 1) !== c) return 'a single brace would start an f-string field';
      i++;
    }
  }
  return null;
}

function hex2(code) {
  return code.toString(16).padStart(2, '0');
}

/**
 * Encodes a runtime value as literal content for the given string kind (SPEC 7).
 * @param {string} value
 * @param {{ prefix: string, quote: string, newline: string, atEnd: boolean }} lit
 * @returns {{ ok: true, content: string } | { ok: false, reason: string }}
 */
function encodeStringContent(value, lit) {
  const flags = prefixFlags(lit.prefix);
  if (flags.bytes || flags.t) return { ok: false, reason: 'this kind of string cannot hold text' };
  const triple = lit.quote.length === 3;
  const newline = lit.newline === '\r\n' ? '\r\n' : '\n';
  let content;
  if (flags.raw) {
    // Python source cannot hold a NUL byte, and a raw string has no escape for one
    if (value.includes('\0')) return { ok: false, reason: 'a raw string cannot hold a NUL character (Python source cannot contain one)' };
    content = encodeRaw(value, flags.f, triple, newline);
    if (content === null) return { ok: false, reason: 'a raw string cannot hold a carriage return or this line break' };
  } else {
    content = encodeCooked(value, lit.quote, flags.f, newline, lit.atEnd !== false);
  }
  const problem = contentProblem(content, { quote: lit.quote, raw: flags.raw, fstring: flags.f, atEnd: lit.atEnd !== false });
  if (problem) return { ok: false, reason: 'the text cannot be written in this string: ' + problem };
  const back = decodeContent(content, { raw: flags.raw, fstring: flags.f });
  if (!back.ok || back.holes.length || back.value !== value) {
    return { ok: false, reason: 'the text cannot be written exactly in this string' };
  }
  return { ok: true, content };
}

function encodeRaw(value, fstring, triple, newline) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === CR) return null;
    if (c === LF) {
      // a one-line raw string can only hold a newline right after a backslash (kept as both)
      if (!triple && (i === 0 || value.charCodeAt(i - 1) !== BACKSLASH)) return null;
      out += newline;
      continue;
    }
    if (fstring && (c === LBRACE || c === RBRACE)) { out += value[i] + value[i]; continue; }
    out += value[i];
  }
  return out;
}

function encodeCooked(value, quote, fstring, newline, atEnd) {
  const qc = quote.charCodeAt(0);
  const triple = quote.length === 3;
  const runEscapes = triple ? quoteRunEscapes(value, qc, atEnd) : null;
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === BACKSLASH) { out += '\\\\'; continue; }
    if (c === LF) { out += triple ? newline : '\\n'; continue; }
    if (c === CR) { out += '\\r'; continue; }
    if (c === 9) { out += '\t'; continue; }
    if (c === qc) { out += (!triple || runEscapes.has(i)) ? '\\' + value[i] : value[i]; continue; }
    if (fstring && (c === LBRACE || c === RBRACE)) { out += value[i] + value[i]; continue; }
    if (c < 0x20 || c === 0x7f || c === 0x85) { out += '\\x' + hex2(c); continue; }
    if (c === 0x2028 || c === 0x2029 || c === 0xfeff) { out += '\\u' + c.toString(16); continue; }
    if (c >= 0xd800 && c <= 0xdfff) {
      const pair = c <= 0xdbff && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff;
      if (pair) { out += value.slice(i, i + 2); i++; continue; }
      out += '\\u' + c.toString(16);
      continue;
    }
    out += value[i];
  }
  return out;
}

/** In triple-quoted strings: escape every third quote of a run, and a run touching the end. */
function quoteRunEscapes(value, qc, atEnd) {
  const escaped = new Set();
  let i = 0;
  while (i < value.length) {
    if (value.charCodeAt(i) !== qc) { i++; continue; }
    let j = i;
    while (j < value.length && value.charCodeAt(j) === qc) j++;
    if (j === value.length && atEnd) {
      for (let k = i; k < j; k++) escaped.add(k);
    } else {
      for (let k = i + 2; k < j; k += 3) escaped.add(k);
    }
    i = j;
  }
  return escaped;
}

/**
 * Decodes literal content (a whole string's content or one chunk) and applies the literal's
 * transforms, using the context the analyzer recorded for this chunk.
 * @param {import('../model').LiteralInfo & { ctx?: object[], atEnd?: boolean }} literal
 * @param {string} content
 * @returns {{ ok: true, value: string } | { ok: false, reason: string }}
 */
function decodeLiteral(literal, content) {
  let value;
  if (literal.kind === 'file') {
    value = content.replace(/\r\n?/g, '\n');
  } else {
    const flags = prefixFlags(literal.prefix);
    if (flags.bytes || flags.t) return { ok: false, reason: 'this kind of string does not hold text' };
    const decoded = decodeContent(content, { raw: flags.raw, fstring: flags.f });
    if (!decoded.ok) return decoded;
    if (decoded.holes.length) return { ok: false, reason: 'it contains a named Unicode escape that Recall cannot read' };
    value = decoded.value;
  }
  const transforms = literal.transforms || [];
  for (let k = 0; k < transforms.length; k++) {
    const step = textops.forwardChunk(transforms[k], value, (literal.ctx || [])[k]);
    if (!step.ok) return step;
    value = step.value;
  }
  return { ok: true, value };
}

/**
 * Encodes a new runtime value as the new content of the literal (or chunk) described by
 * `literal`, so that decodeLiteral(literal, content) === newValue exactly.
 * @param {import('../model').LiteralInfo & { ctx?: object[], atEnd?: boolean }} literal
 * @param {string} newValue
 * @returns {{ ok: true, content: string } | { ok: false, reason: string }}
 */
function encodeContent(literal, newValue) {
  if (!literal || literal.lang !== 'python') return { ok: false, reason: 'not a Python literal' };
  if (typeof newValue !== 'string') return { ok: false, reason: 'the new text is not a string' };
  const transforms = literal.transforms || [];
  let value = newValue;
  for (let k = transforms.length - 1; k >= 0; k--) {
    const step = textops.inverseChunk(transforms[k], value, (literal.ctx || [])[k]);
    if (!step.ok) return step;
    value = step.value;
  }
  let content;
  if (literal.kind === 'file') {
    if (value.includes('\r')) return { ok: false, reason: 'a text file read by Python cannot keep a carriage return' };
    content = literal.newline === '\r\n' ? value.replace(/\n/g, '\r\n') : value;
  } else {
    const encoded = encodeStringContent(value, literal);
    if (!encoded.ok) return encoded;
    content = encoded.content;
  }
  const back = decodeLiteral(literal, content);
  if (!back.ok) return { ok: false, reason: back.reason };
  if (back.value !== newValue) {
    return { ok: false, reason: 'the program would not send this text exactly: ' + describeTransforms(transforms) + ' would change it' };
  }
  return { ok: true, content };
}

const TRANSFORM_WORDS = {
  dedent: 'textwrap.dedent()', cleandoc: 'inspect.cleandoc()', strip: '.strip()', lstrip: '.lstrip()', rstrip: '.rstrip()',
  format: '.format()', percent: '% formatting', template: 'the template', mustache: 'the template', replace: '.replace()',
};

/** Plain words for a list of transform names: "textwrap.dedent() and .strip()". */
function describeTransforms(transforms) {
  const words = transforms.map((t) => TRANSFORM_WORDS[textops.parseTransform(t).op] || t);
  if (!words.length) return 'decoding';
  return words.length === 1 ? words[0] : words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
}

module.exports = {
  prefixFlags,
  decodeContent,
  contentProblem,
  encodeStringContent,
  decodeLiteral,
  encodeContent,
};
