'use strict';

// Field scanners for str.format, %-formatting, framework templates ({var}, {{var}}) and
// str.replace, plus the rule that says when a value filled in at runtime could change how the
// text around it is read. The scanners work on "joined" text: the characters of a value's
// literal pieces, with MARK standing for each value (its position is passed separately, since
// the text itself may hold a real U+FFFC).

const MARK = '\u{FFFC}';

/**
 * Splits text at str.format fields. `{{` and `}}` read as single braces.
 * Text items list the [index, length] of every kept character ([i, 2] for an escaped pair).
 * @param {string} text
 * @returns {{ ok: true, items: Array<object> } | { ok: false, reason: string }}
 */
function scanFormat(text) {
  const items = [];
  let keep = [];
  let i = 0;
  const n = text.length;
  const flushText = () => { if (keep.length) items.push({ kind: 'text', keep }); keep = []; };
  while (i < n) {
    const c = text[i];
    if (c === '{') {
      if (text[i + 1] === '{') { keep.push([i, 2]); i += 2; continue; }
      // a field: up to the matching brace, allowing nested fields in the format spec
      let depth = 1;
      let j = i + 1;
      while (j < n && depth > 0) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        if (depth > 0) j++;
      }
      if (j >= n) return { ok: false, reason: 'an unclosed { in a format string' };
      flushText();
      items.push({ kind: 'field', from: i, to: j + 1, field: parseFormatField(text.slice(i + 1, j)) });
      i = j + 1;
      continue;
    }
    if (c === '}') {
      if (text[i + 1] === '}') { keep.push([i, 2]); i += 2; continue; }
      return { ok: false, reason: 'a single } in a format string' };
    }
    keep.push([i, 1]);
    i++;
  }
  flushText();
  return { ok: true, items };
}

/**
 * Reads one format field: "name.attr[0]!r:>10" -> { arg: 'name', rest: '.attr[0]', conversion: 'r',
 * spec: '>10', nested: [] , text }. `nested` lists the fields inside the spec ("{:{w}}" -> ['w']).
 * @param {string} text  the text between the braces
 */
function parseFormatField(text) {
  let i = 0;
  while (i < text.length && !'.[!:'.includes(text[i])) i++;
  const arg = text.slice(0, i);
  let j = i;
  while (j < text.length && text[j] !== '!' && text[j] !== ':') {
    if (text[j] === '[') { const close = text.indexOf(']', j); j = close < 0 ? text.length : close + 1; continue; }
    j++;
  }
  const rest = text.slice(i, j);
  let conversion = null;
  let spec = null;
  if (text[j] === '!') { conversion = text[j + 1] || ''; j += 2; }
  if (text[j] === ':') spec = text.slice(j + 1);
  const nested = [];
  if (spec) {
    const re = /\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(spec))) nested.push(m[1]);
  }
  return { arg, rest, conversion, spec, nested, text };
}

/**
 * Splits text at %-format specifiers. `%%` reads as one percent sign.
 * @param {string} text
 */
function scanPercent(text) {
  const items = [];
  let keep = [];
  let i = 0;
  const n = text.length;
  const flushText = () => { if (keep.length) items.push({ kind: 'text', keep }); keep = []; };
  const re = /%(?:\(([^)]*)\))?([#0\- +]*)(\*|\d+)?(?:\.(\*|\d+))?[hlL]?([diouxXeEfFgGcrsa%])/y;
  while (i < n) {
    if (text[i] !== '%') { keep.push([i, 1]); i++; continue; }
    if (text[i + 1] === '%') { keep.push([i, 2]); i += 2; continue; }
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) return { ok: false, reason: 'an unreadable % field' };
    if (m[3] === '*' || m[4] === '*') return { ok: false, reason: 'a % field with a * width' };
    if (m[5] === '%') return { ok: false, reason: 'a % field written with flags or a width before %' };
    flushText();
    items.push({ kind: 'field', from: i, to: i + m[0].length, field: { key: m[1] === undefined ? null : m[1], conversion: m[5], text: m[0] } });
    i += m[0].length;
  }
  flushText();
  return { ok: true, items };
}

/**
 * Splits text at mustache tags {{ name }}. Sections and partials are reported as fields too
 * (the caller marks them dynamic).
 * @param {string} text
 */
function scanMustache(text) {
  const items = [];
  let keep = [];
  let i = 0;
  const n = text.length;
  const flushText = () => { if (keep.length) items.push({ kind: 'text', keep }); keep = []; };
  while (i < n) {
    if (text[i] === '{' && text[i + 1] === '{') {
      const close = text.indexOf('}}', i + 2);
      if (close < 0) return { ok: false, reason: 'an unclosed {{ tag' };
      let end = close + 2;
      if (text[i + 2] === '{' && text[end] === '}') end++;
      flushText();
      items.push({ kind: 'field', from: i, to: end, field: { text: text.slice(i, end), inner: text.slice(i + 2, close).trim() } });
      i = end;
      continue;
    }
    keep.push([i, 1]);
    i++;
  }
  flushText();
  return { ok: true, items };
}

/**
 * Splits text the way Google ADK fills in an agent's instruction (inject_session_state):
 * re.sub(r'{+[^{}]*}+', ...) where a match whose inner text (braces stripped, trimmed, a trailing
 * '?' dropped) is a session-state name (an identifier, or app:/user:/temp: and one), or starts with
 * 'artifact.', is replaced braces and all; any other match is sent as it is. {{ is not an escape.
 * @param {string} text
 */
function scanAdk(text) {
  const items = [];
  let keep = [];
  let i = 0;
  const re = /\{+[^{}]*\}+/g;
  const flushText = () => { if (keep.length) items.push({ kind: 'text', keep }); keep = []; };
  let m;
  while ((m = re.exec(text)) !== null) {
    let inner = m[0].replace(/^\{+/, '').replace(/\}+$/, '').trim();
    if (inner.endsWith('?')) inner = inner.slice(0, -1);
    if (!adkVariable(inner)) continue;
    for (; i < m.index; i++) keep.push([i, 1]);
    flushText();
    items.push({ kind: 'field', from: m.index, to: m.index + m[0].length, field: { text: m[0], inner, arg: inner, rest: '' } });
    i = m.index + m[0].length;
  }
  for (; i < text.length; i++) keep.push([i, 1]);
  flushText();
  return { ok: true, items };
}

/**
 * True when ADK reads `inner` as a variable. Python's str.isidentifier() also takes non-ASCII
 * letters; inner text with non-ASCII characters counts as a variable (the safe side: shown as a
 * value, never as text the program sends as it is).
 * @param {string} inner
 * @returns {boolean}
 */
function adkVariable(inner) {
  if (inner.startsWith('artifact.')) return true;
  const ident = (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) || (/[^\x00-\x7f]/.test(s) && /^[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*$/u.test(s));
  const parts = inner.split(':');
  if (parts.length === 1) return ident(inner);
  return parts.length === 2 && ['app', 'user', 'temp'].includes(parts[0]) && ident(parts[1]);
}

/**
 * Splits text the way LlamaIndex's SafeFormatter fills in a prompt template:
 * re.sub(r"\{([^{}]+)\}", value of a known key or the match as it is). Every such match may be
 * filled in; {{ is not an escape.
 * @param {string} text
 */
function scanSafeFormat(text) {
  return scanPattern(text, /\{([^{}]+)\}/g);
}

/**
 * Splits text at CrewAI's template fields. CrewAI changed how it fills in agent and task text:
 * older versions used str.format ({{ escapes, any {field}), newer ones replace only
 * {identifier} and keep other braces. Both read a plain {name} the same way, so those are fields;
 * any other brace reads differently by version, so the text is not read.
 * @param {string} text
 */
function scanCrewai(text) {
  const r = scanPattern(text, /\{([A-Za-z_][A-Za-z0-9_-]*)\}/g);
  for (const it of r.items) {
    if (it.kind !== 'text') continue;
    if (it.keep.some(([j]) => text[j] === '{' || text[j] === '}')) return { ok: false, reason: 'braces that CrewAI reads differently in different versions' };
  }
  return r;
}

/**
 * Splits text at every match of a global regex whose group 1 is the field's name.
 * @param {string} text
 * @param {RegExp} re
 */
function scanPattern(text, re) {
  const items = [];
  let keep = [];
  let i = 0;
  const flushText = () => { if (keep.length) items.push({ kind: 'text', keep }); keep = []; };
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    for (; i < m.index; i++) keep.push([i, 1]);
    flushText();
    items.push({ kind: 'field', from: m.index, to: m.index + m[0].length, field: { text: m[0], inner: m[1], arg: m[1], rest: '' } });
    i = m.index + m[0].length;
  }
  for (; i < text.length; i++) keep.push([i, 1]);
  flushText();
  return { ok: true, items };
}

/**
 * Splits text at the occurrences str.replace(search, ...) replaces: left to right, without overlaps.
 * @param {string} text
 * @param {string} search
 */
function scanReplace(text, search) {
  const items = [];
  let keep = [];
  let i = 0;
  while (i < text.length) {
    if (search && text.startsWith(search, i)) {
      if (keep.length) items.push({ kind: 'text', keep });
      keep = [];
      items.push({ kind: 'field', from: i, to: i + search.length, field: {} });
      i += search.length;
      continue;
    }
    keep.push([i, 1]);
    i++;
  }
  if (keep.length) items.push({ kind: 'text', keep });
  return { ok: true, items };
}

/**
 * Reads an op name: 'format', 'percent', 'template', 'mustache', 'adk', 'safe-format', 'crewai', 'replace:"{x}"', 'strip:" "'.
 * @param {string} name
 * @returns {{ op: string, arg: string|null }}
 */
function parseOp(name) {
  const colon = name.indexOf(':');
  if (colon < 0) return { op: name, arg: null };
  return { op: name.slice(0, colon), arg: JSON.parse(name.slice(colon + 1)) };
}

/** The scanner of a split op, or null when the op is not one. */
function scannerFor(name) {
  const { op, arg } = parseOp(name);
  switch (op) {
    case 'format':
    case 'template': return scanFormat;
    case 'percent': return scanPercent;
    case 'mustache': return scanMustache;
    case 'adk': return scanAdk;
    case 'safe-format': return scanSafeFormat;
    case 'crewai': return scanCrewai;
    case 'replace': return (text) => scanReplace(text, arg);
    default: return null;
  }
}

/**
 * Characters that change how a value is read by a split op: a value known before the app runs
 * that holds one is not treated as plain text. str.replace treats every value as unknown.
 * @param {string} name
 * @returns {RegExp|null}
 */
function specialChars(name) {
  const { op } = parseOp(name);
  if (['format', 'template', 'mustache', 'adk', 'safe-format', 'crewai'].includes(op)) return /[{}]/;
  if (op === 'percent') return /%/;
  return null;
}

/**
 * Says whether values filled in at runtime could change how the literal text of a split op is
 * read (a value holding "{" in a template, "%" in a %-format, or part of a replaced string).
 * @param {string} name  the op
 * @param {string} joined  the joined text (MARK at every value)
 * @param {Array<{ at: number, unknown: boolean }>} values  the value positions, in order
 * @returns {string|null}  the reason, or null when the text is read the same for any values
 */
function valueRisk(name, joined, values) {
  const { op, arg } = parseOp(name);
  const unknown = values.filter((v) => v.unknown).map((v) => v.at);
  if (op === 'format' || op === 'template') {
    if (!unknown.length) return null;
    for (let i = unknown[0] + 1; i < joined.length; i++) {
      if (isValueAt(values, i)) continue;
      if (joined[i] === '{' || joined[i] === '}') {
        return 'the braces after a value filled in at runtime would be read differently if that value held a brace';
      }
    }
    return null;
  }
  if (op === 'percent') {
    if (!unknown.length) return null;
    for (let i = unknown[0] + 1; i < joined.length; i++) {
      if (!isValueAt(values, i)) return 'the text after a value filled in at runtime would be read differently if that value held a %';
    }
    return null;
  }
  if (['mustache', 'adk', 'safe-format', 'crewai'].includes(op)) {
    if (!unknown.length) return null;
    for (let i = 0; i < joined.length; i++) {
      if (!isValueAt(values, i) && (joined[i] === '{' || joined[i] === '}')) {
        return 'the braces next to a value filled in at runtime would be read differently if that value held a brace';
      }
    }
    return null;
  }
  if (op === 'replace') return replaceRisk(joined, values, arg || '');
  return null;
}

function isValueAt(values, i) {
  for (const v of values) if (v.at === i) return true;
  return false;
}

/** str.replace: a value next to literal text could complete an occurrence of `search` with it. */
function replaceRisk(joined, values, search) {
  if (search.length < 2 || !values.length) return null;
  const at = new Set(values.map((v) => v.at));
  const s = search;
  let i = 0;
  while (i <= joined.length) {
    // one literal run [i, j)
    let j = i;
    while (j < joined.length && !at.has(j)) j++;
    const run = joined.slice(i, j);
    const before = i > 0 && at.has(i - 1);
    const after = j < joined.length;
    if (run.length) {
      for (let k = 1; k < s.length; k++) {
        if (before && run.startsWith(s.slice(s.length - k))) return 'a value filled in at runtime could form "' + s + '" with the text next to it';
        if (after && run.endsWith(s.slice(0, k))) return 'a value filled in at runtime could form "' + s + '" with the text next to it';
      }
      if (before && after && run.length <= s.length - 2) {
        for (let p = 1; p + run.length <= s.length - 1; p++) {
          if (s.startsWith(run, p)) return 'two values filled in at runtime could form "' + s + '" with the text between them';
        }
      }
    }
    i = j + 1;
  }
  return null;
}

module.exports = {
  MARK,
  scanFormat,
  parseFormatField,
  scanPercent,
  scanMustache,
  scanAdk,
  scanSafeFormat,
  scanCrewai,
  scanReplace,
  parseOp,
  scannerFor,
  specialChars,
  valueRisk,
};
