'use strict';

// Runtime text transforms, ported exactly from CPython:
//   textwrap.dedent   up to 3.13 (regex version, "old") and 3.14+ (split version, "new")
//   inspect.cleandoc  up to 3.12 (lstrip(), "old") and 3.13+ (lstrip(' '), "new")
//   str.strip / lstrip / rstrip, str.expandtabs
// When the versions disagree on a text, the result is reported as version-dependent and the
// caller shows the value as dynamic: we never pick one.
//
// Whole-value functions work on "units": UTF-16 code units of the transform's input, with
// OPAQUE (-1) for a value filled in at runtime whose text is unknown. A result that some value
// could change (a value with a line break changes what dedent removes) is refused, never assumed.
// They return, for every input unit, its output text (null when removed).
//
// Edits: chunkContext() records the transform's whole input and the edited chunk's place in it.
// forwardChunk() recomputes the transform with the chunk replaced and accepts the new text only
// when every other part of the result stays exactly the same. inverseChunk() proposes the text
// to write; the caller always checks it with forwardChunk().

const fields = require('./fields');

const OPAQUE = -1;
const LF = 10;
const CR = 13;
const MARK = fields.MARK;

const PY_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
]);

const TRANSFORM_OPS = new Set(['dedent', 'cleandoc', 'strip', 'lstrip', 'rstrip']);

const DEPENDS = {
  dedent: 'what textwrap.dedent() removes depends on the values filled in when the app runs',
  cleandoc: 'what inspect.cleandoc() removes depends on the values filled in when the app runs',
  strip: 'what .strip() removes depends on the values filled in when the app runs',
};
const OTHER_TEXT = 'the change would also change other text of this prompt';

/** True for characters Python's str.isspace() accepts (all are in the BMP). */
function isPySpace(code) {
  return PY_SPACE.has(code);
}

function isSpaceTab(code) {
  return code === 32 || code === 9;
}

/** True when every character of a non-empty string is Python whitespace. */
function isAllPySpace(text) {
  if (!text.length) return false;
  for (let i = 0; i < text.length; i++) if (!PY_SPACE.has(text.charCodeAt(i))) return false;
  return true;
}

/** The UTF-16 code units of a string. */
function toUnits(text) {
  const units = new Array(text.length);
  for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i);
  return units;
}

function unitText(code) {
  return code === OPAQUE ? MARK : String.fromCharCode(code);
}

function joinOut(out) {
  let s = '';
  for (const piece of out) if (piece) s += piece;
  return s;
}

function unitsText(units, a, b) {
  let s = '';
  for (let i = a; i < b; i++) s += unitText(units[i]);
  return s;
}

function hasOpaque(units) {
  for (const u of units) if (u === OPAQUE) return true;
  return false;
}

function lineRanges(units) {
  const lines = [];
  let start = 0;
  for (let i = 0; i <= units.length; i++) {
    if (i === units.length || units[i] === LF) { lines.push([start, i]); start = i + 1; }
  }
  return lines;
}

function lineInfo(units, a, b) {
  const empty = a === b;
  let allSpaceTab = !empty;
  let allPy = !empty;
  for (let i = a; i < b; i++) {
    const u = units[i];
    if (!isSpaceTab(u)) allSpaceTab = false;
    if (u === OPAQUE || !PY_SPACE.has(u)) allPy = false;
  }
  let indentEnd = a;
  while (indentEnd < b && isSpaceTab(units[indentEnd])) indentEnd++;
  return { a, b, empty, blankOld: allSpaceTab, blankNew: allPy, indentEnd };
}

function commonIndent(units, lines, version) {
  let len = -1;
  let from = -1;
  for (const L of lines) {
    const blank = version === 'old' ? L.blankOld : L.blankNew;
    if (L.empty || blank) continue;
    const width = L.indentEnd - L.a;
    if (len < 0) { len = width; from = L.a; continue; }
    let k = 0;
    const max = Math.min(len, width);
    while (k < max && units[L.a + k] === units[from + k]) k++;
    len = k;
  }
  return len < 0 ? { len: 0, from: 0 } : { len, from };
}

/**
 * textwrap.dedent on units, for one CPython version.
 * @param {number[]} units
 * @param {'old'|'new'} version  'old' = Python 3.13 and earlier, 'new' = 3.14 and later
 * @returns {{ out: Array<string|null>, margin: string }}
 */
function dedentUnits(units, version) {
  const out = units.map(unitText);
  const lines = lineRanges(units).map(([a, b]) => lineInfo(units, a, b));
  const m = commonIndent(units, lines, version);
  for (const L of lines) {
    const blank = version === 'old' ? L.blankOld : L.blankNew;
    if (blank) for (let i = L.a; i < L.b; i++) out[i] = null;
    else if (!L.empty) for (let i = L.a; i < L.a + m.len; i++) out[i] = null;
  }
  let margin = '';
  for (let k = 0; k < m.len; k++) margin += String.fromCharCode(units[m.from + k]);
  return { out, margin };
}

/**
 * True when textwrap.dedent gives the same result for any values in the OPAQUE units:
 * (A) some line starts with a literal character that is not whitespace, so the common margin is
 *     empty whatever the values hold; and
 * (B) on every line that holds a value, each run of literal characters between values that has
 *     whitespace also has a character that is not whitespace (a value with a line break could
 *     otherwise leave that whitespace alone on a line, which dedent empties).
 * @param {number[]} units
 */
function dedentIsExact(units) {
  const lines = lineRanges(units);
  const anchored = lines.some(([a, b]) => a < b && units[a] !== OPAQUE && !PY_SPACE.has(units[a]));
  if (!anchored) return false;
  for (const [a, b] of lines) {
    let withValue = false;
    for (let i = a; i < b; i++) if (units[i] === OPAQUE) { withValue = true; break; }
    if (!withValue) continue;
    let ws = false;
    let other = false;
    for (let i = a; i <= b; i++) {
      if (i === b || units[i] === OPAQUE) {
        if (ws && !other) return false;
        ws = false;
        other = false;
        continue;
      }
      if (PY_SPACE.has(units[i])) ws = true;
      else other = true;
    }
  }
  return true;
}

/**
 * str.expandtabs(8) on units. The column resets after \n and \r and counts code points.
 * @param {number[]} units
 * @returns {{ ok: true, out: string[] } | { ok: false, reason: string }}
 */
function expandtabsUnits(units) {
  const out = new Array(units.length);
  let col = 0;
  let unknownCol = false;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u === 9) {
      if (unknownCol) return { ok: false, reason: 'a tab after a value filled in at runtime has a width that depends on that value' };
      const width = 8 - (col % 8);
      out[i] = ' '.repeat(width);
      col += width;
    } else if (u === LF || u === CR) {
      out[i] = String.fromCharCode(u);
      col = 0;
      unknownCol = false;
    } else if (u === OPAQUE) {
      out[i] = unitText(u);
      unknownCol = true;
    } else {
      out[i] = String.fromCharCode(u);
      if (!(u >= 0xdc00 && u <= 0xdfff && i > 0 && units[i - 1] >= 0xd800 && units[i - 1] <= 0xdbff)) col++;
    }
  }
  return { ok: true, out };
}

/**
 * inspect.cleandoc on units, for one CPython version.
 * @param {number[]} units
 * @param {'old'|'new'} version  'old' = Python 3.12 and earlier, 'new' = 3.13 and later
 * @returns {{ ok: true, out: Array<string|null>, margin: number } | { ok: false, reason: string }}
 */
function cleandocUnits(units, version) {
  const exp = expandtabsUnits(units);
  if (!exp.ok) return exp;
  // expanded units with a back-reference to the input unit
  const E = [];
  const owner = [];
  for (let i = 0; i < units.length; i++) {
    if (units[i] === OPAQUE) { E.push(OPAQUE); owner.push(i); continue; }
    const piece = exp.out[i];
    for (let k = 0; k < piece.length; k++) { E.push(piece.charCodeAt(k)); owner.push(i); }
  }
  const keep = new Array(E.length).fill(true);
  const stripSet = version === 'old' ? (u) => u !== OPAQUE && PY_SPACE.has(u) : (u) => u === 32;
  const lines = lineRanges(E);
  let margin = Infinity;
  for (let li = 1; li < lines.length; li++) {
    const [a, b] = lines[li];
    let j = a;
    while (j < b && stripSet(E[j])) j++;
    if (j < b) margin = Math.min(margin, j - a);
  }
  if (lines.length) {
    const [a, b] = lines[0];
    for (let j = a; j < b && stripSet(E[j]); j++) keep[j] = false;
  }
  if (margin !== Infinity) {
    for (let li = 1; li < lines.length; li++) {
      const [a, b] = lines[li];
      for (let j = a; j < Math.min(b, a + margin); j++) keep[j] = false;
    }
  }
  const lineHasContent = (li) => {
    const [a, b] = lines[li];
    for (let j = a; j < b; j++) if (keep[j]) return true;
    return false;
  };
  let last = lines.length - 1;
  while (last >= 0 && !lineHasContent(last)) last--;
  if (last < 0) {
    keep.fill(false);
  } else {
    let first = 0;
    while (!lineHasContent(first)) first++;
    // drop the lines before `first` (and their line breaks) and after `last`
    const startKeep = lines[first][0];
    const endKeep = lines[last][1];
    for (let j = 0; j < startKeep; j++) keep[j] = false;
    for (let j = endKeep; j < E.length; j++) keep[j] = false;
  }
  const out = new Array(units.length).fill(null);
  for (let j = 0; j < E.length; j++) {
    if (!keep[j]) continue;
    const i = owner[j];
    out[i] = (out[i] || '') + unitText(E[j]);
  }
  return { ok: true, out, margin: margin === Infinity ? -1 : margin };
}

/**
 * str.strip / lstrip / rstrip on units. `chars` null means Python whitespace. A value (OPAQUE)
 * stops the stripping; stripFates() says whether that is exact.
 * @param {number[]} units
 * @param {'strip'|'lstrip'|'rstrip'} kind
 * @param {string|null} chars
 * @returns {{ out: Array<string|null>, lead: number, trail: number }}
 */
function stripUnits(units, kind, chars) {
  const set = stripSet(chars);
  const out = units.map(unitText);
  const n = units.length;
  let lead = 0;
  let trail = 0;
  if (kind !== 'rstrip') while (lead < n && units[lead] !== OPAQUE && set.has(units[lead])) lead++;
  if (kind !== 'lstrip') while (trail < n - lead && units[n - 1 - trail] !== OPAQUE && set.has(units[n - 1 - trail])) trail++;
  for (let i = 0; i < lead; i++) out[i] = null;
  for (let i = n - trail; i < n; i++) out[i] = null;
  return { out, lead, trail };
}

function stripSet(chars) {
  return chars === null ? PY_SPACE : new Set(toUnits(chars));
}

/**
 * True when str.strip / lstrip / rstrip removes the same literal characters for any values:
 * after a value, the next literal character (skipping values) must be one strip keeps, unless
 * the other side removes it anyway.
 * @param {number[]} units
 * @param {'strip'|'lstrip'|'rstrip'} kind
 * @param {string|null} chars
 */
function stripIsExact(units, kind, chars) {
  const set = stripSet(chars);
  const n = units.length;
  const fate = new Array(n).fill(0); // 0 kept, 1 removed, 2 depends on a value
  const side = (start, step) => {
    let i = start;
    while (i >= 0 && i < n && units[i] !== OPAQUE && set.has(units[i])) { fate[i] = 1; i += step; }
    if (i < 0 || i >= n) return;
    for (; i >= 0 && i < n; i += step) {
      const u = units[i];
      if (u === OPAQUE) continue;
      if (!set.has(u)) return;
      if (fate[i] !== 1) fate[i] = 2;
    }
  };
  if (kind !== 'rstrip') side(0, 1);
  if (kind !== 'lstrip') side(n - 1, -1);
  return !fate.includes(2);
}

/**
 * Applies a whole-value transform to units: 'dedent', 'cleandoc', 'strip', 'lstrip', 'rstrip',
 * or 'strip:"<chars>"'. Version-dependent and value-dependent results are refused.
 * @param {string} name
 * @param {number[]} units
 * @returns {{ ok: true, out: Array<string|null> } | { ok: false, reason: string, versions?: boolean }}
 */
function applyUnits(name, units) {
  const { op, arg } = fields.parseOp(name);
  if (op === 'dedent') {
    const a = dedentUnits(units, 'old');
    const b = dedentUnits(units, 'new');
    if (joinOut(a.out) !== joinOut(b.out)) {
      return { ok: false, versions: true, reason: 'textwrap.dedent gives different text on Python 3.13 and 3.14 here' };
    }
    if (hasOpaque(units) && !dedentIsExact(units)) return { ok: false, reason: DEPENDS.dedent };
    return { ok: true, out: b.out };
  }
  if (op === 'cleandoc') {
    if (hasOpaque(units)) return { ok: false, reason: DEPENDS.cleandoc };
    const a = cleandocUnits(units, 'old');
    const b = cleandocUnits(units, 'new');
    if (!a.ok) return a;
    if (!b.ok) return b;
    if (joinOut(a.out) !== joinOut(b.out)) {
      return { ok: false, versions: true, reason: 'inspect.cleandoc gives different text on Python 3.12 and 3.13 here' };
    }
    return { ok: true, out: b.out };
  }
  if (op === 'strip' || op === 'lstrip' || op === 'rstrip') {
    if (arg !== null && [...arg].some((c) => c.length > 1)) return { ok: false, reason: 'strip() with characters outside the basic plane' };
    if (hasOpaque(units) && !stripIsExact(units, op, arg)) return { ok: false, reason: DEPENDS.strip };
    return { ok: true, out: stripUnits(units, op, arg).out };
  }
  return { ok: false, reason: 'unknown transform ' + name };
}

/**
 * Parses a transform name: 'dedent', 'cleandoc', 'strip', 'strip:"\\n"', 'format', 'percent',
 * 'template', 'mustache', 'replace:"{x}"'.
 * @param {string} name
 * @returns {{ op: string, arg: string|null }}
 */
function parseTransform(name) {
  return fields.parseOp(name);
}

// ---------------------------------------------------------------------------------------------
// Plain-string versions (used by tests and by whole-value checks)

/** textwrap.dedent(text) for one version. */
function dedent(text, version = 'new') {
  return joinOut(dedentUnits(toUnits(text), version).out);
}

/** inspect.cleandoc(text) for one version. */
function cleandoc(text, version = 'new') {
  const r = cleandocUnits(toUnits(text), version);
  if (!r.ok) throw new Error(r.reason);
  return joinOut(r.out);
}

/** str.expandtabs() with tab size 8. */
function expandtabs(text) {
  return joinOut(expandtabsUnits(toUnits(text)).out);
}

/** str.strip / lstrip / rstrip with Python's whitespace (chars null) or the given chars. */
function pyStrip(text, kind = 'strip', chars = null) {
  return joinOut(stripUnits(toUnits(text), kind, chars).out);
}

// ---------------------------------------------------------------------------------------------
// Edit contexts

function fail(reason) {
  return { ok: false, reason };
}

/**
 * The edit context of units[p0, p1) for a whole-value transform: the transform's input as text
 * (MARK at each value, whose positions are listed in `opaque`) and the chunk's place in it.
 * @param {string} name
 * @param {number[]} units
 * @param {number} p0
 * @param {number} p1
 * @returns {{ ok: true, ctx: { input: string, opaque: number[], p0: number, p1: number } } | { ok: false, reason: string }}
 */
function chunkContext(name, units, p0, p1) {
  const { op } = fields.parseOp(name);
  if (!TRANSFORM_OPS.has(op)) return fail('not a whole-value transform: ' + name);
  let input = '';
  const opaque = [];
  for (let i = 0; i < units.length; i++) {
    if (units[i] === OPAQUE) { opaque.push(i); input += MARK; } else input += String.fromCharCode(units[i]);
  }
  return { ok: true, ctx: { input, opaque, p0, p1 } };
}

function unpackUnits(ctx) {
  const units = toUnits(ctx.input);
  for (const i of ctx.opaque || []) units[i] = OPAQUE;
  return units;
}

function validCtx(ctx) {
  return ctx && typeof ctx.input === 'string' && Number.isInteger(ctx.p0) && Number.isInteger(ctx.p1)
    && ctx.p0 >= 0 && ctx.p0 <= ctx.p1 && ctx.p1 <= ctx.input.length;
}

/**
 * Applies transform `name` to one chunk's decoded text, using the chunk's context: the
 * transform's result with the chunk replaced must keep every other part exactly as it was.
 * @param {string} name
 * @param {string} text
 * @param {object} ctx  from chunkContext() (whole-value transforms) or values.js (split ops)
 * @returns {{ ok: true, value: string } | { ok: false, reason: string }}
 */
function forwardChunk(name, text, ctx) {
  if (!validCtx(ctx)) return fail('the edit context of this text is missing');
  const { op } = fields.parseOp(name);
  if (TRANSFORM_OPS.has(op)) return transformForward(name, text, ctx);
  const scan = fields.scannerFor(name);
  if (scan) return splitForward(name, scan, text, ctx);
  return fail('unknown transform ' + name);
}

function transformForward(name, text, ctx) {
  const units = unpackUnits(ctx);
  const { p0, p1 } = ctx;
  const before = applyUnits(name, units);
  if (!before.ok) return fail(before.reason);
  const repl = toUnits(text);
  const next = units.slice(0, p0).concat(repl, units.slice(p1));
  const after = applyUnits(name, next);
  if (!after.ok) return fail(after.reason);
  const delta = repl.length - (p1 - p0);
  for (let i = 0; i < p0; i++) if (after.out[i] !== before.out[i]) return fail(OTHER_TEXT);
  for (let i = p1; i < units.length; i++) if (after.out[i + delta] !== before.out[i]) return fail(OTHER_TEXT);
  return { ok: true, value: joinOut(after.out.slice(p0, p0 + repl.length)) };
}

function splitForward(name, scan, text, ctx) {
  const { input, p0, p1 } = ctx;
  const values = Array.isArray(ctx.values) ? ctx.values : [];
  const delta = text.length - (p1 - p0);
  const q1 = p0 + text.length;
  const next = input.slice(0, p0) + text + input.slice(p1);
  const nextValues = values.map((v) => (v.at >= p1 ? { at: v.at + delta, unknown: v.unknown } : v));
  const a = scan(input);
  if (!a.ok) return fail(a.reason);
  const b = scan(next);
  if (!b.ok) return fail('the new text would make this template unreadable (' + b.reason + ')');
  const risk = fields.valueRisk(name, next, nextValues);
  if (risk) return fail(risk);
  const fa = a.items.filter((it) => it.kind === 'field');
  const fb = b.items.filter((it) => it.kind === 'field');
  if (fa.some((f) => f.from < p1 && f.to > p0)) return fail('this text is part of a field');
  if (fa.length !== fb.length) return fail(OTHER_TEXT);
  for (let k = 0; k < fa.length; k++) {
    const f = fa[k];
    const g = fb[k];
    const from = f.from >= p1 ? f.from + delta : f.from;
    const to = f.to > p0 ? f.to + delta : f.to;
    if (g.from !== from || g.to !== to || next.slice(g.from, g.to) !== input.slice(f.from, f.to)) {
      return fail('the change would turn part of the text into a field, or a field into text');
    }
  }
  let value = '';
  for (const it of b.items) {
    if (it.kind !== 'text') continue;
    for (const [j, len] of it.keep) {
      if (j + len <= p0 || j >= q1) continue;
      if (j < p0 || j + len > q1) return fail('the change would join text with the text next to it');
      value += next[j];
    }
  }
  return { ok: true, value };
}

/**
 * Turns a wanted value of one chunk into the text to encode, using the chunk's context. The
 * result is a proposal: callers check it with forwardChunk().
 * @param {string} name
 * @param {string} value
 * @param {object} ctx
 * @returns {{ ok: true, value: string } | { ok: false, reason: string }}
 */
function inverseChunk(name, value, ctx) {
  const { op, arg } = fields.parseOp(name);
  switch (op) {
    case 'format':
    case 'template': return { ok: true, value: value.replace(/[{}]/g, (c) => c + c) };
    case 'percent': return { ok: true, value: value.replace(/%/g, '%%') };
    case 'mustache':
    case 'adk':
    case 'safe-format':
    case 'crewai':
    case 'replace': return { ok: true, value };   // written as typed; forwardChunk refuses a new field
    default:
      break;
  }
  if (!TRANSFORM_OPS.has(op)) return fail('unknown transform ' + name);
  if (!validCtx(ctx)) return fail('the edit context of this text is missing');
  if (op === 'dedent') return dedentInverse(value, ctx);
  if (op === 'cleandoc') return cleandocInverse(value, ctx);
  return stripInverse(value, ctx, op, arg);
}

function dedentInverse(value, ctx) {
  const units = unpackUnits(ctx);
  const { p0, p1 } = ctx;
  const margin = dedentUnits(units, 'new').margin;
  const startsLine = p0 === 0 || units[p0 - 1] === LF;
  const endsLine = p1 === units.length || units[p1] === LF;
  const orig = unitsText(units, p0, p1).split('\n');
  const lastOrig = orig[orig.length - 1];
  const lines = value.split('\n');
  const last = lines.length - 1;
  const out = lines.map((line, k) => {
    if (k === 0 && !startsLine) return line;
    if (line !== '') return margin + line;
    // keep the original spaces of a whitespace-only last line (the closing quotes' indent)
    if (k === last && endsLine && (orig.length > 1 || startsLine) && /^[ \t]+$/.test(lastOrig)) return lastOrig;
    return '';
  });
  return { ok: true, value: out.join('\n') };
}

function cleandocInverse(value, ctx) {
  const units = unpackUnits(ctx);
  const { p0, p1 } = ctx;
  const n = units.length;
  const r = cleandocUnits(units, 'new');
  if (!r.ok) return r;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) if (r.out[i]) { if (first < 0) first = i; last = i; }
  const pad = ' '.repeat(Math.max(0, r.margin));
  const head = p0 === 0 ? unitsText(units, 0, first < 0 ? p1 : Math.min(first, p1)) : '';
  const tail = p1 === n && last >= 0 ? unitsText(units, Math.max(last + 1, p0), n) : '';
  const startsLine = p0 > 0 && units[p0 - 1] === LF;
  let text = '';
  value.split('\n').forEach((line, k) => {
    if (k > 0) text += '\n' + (line === '' ? '' : pad + line);
    else text += (p0 === 0 ? head : startsLine && line !== '' ? pad : '') + line;
  });
  return { ok: true, value: text + tail };
}

function stripInverse(value, ctx, op, chars) {
  const units = unpackUnits(ctx);
  const { p0, p1 } = ctx;
  const n = units.length;
  const { lead, trail } = stripUnits(units, op, chars);
  const left = p0 === 0 ? unitsText(units, 0, Math.min(lead, p1)) : '';
  const right = p1 === n ? unitsText(units, Math.max(n - trail, p0, p0 === 0 ? Math.min(lead, p1) : 0), n) : '';
  return { ok: true, value: left + value + right };
}

module.exports = {
  OPAQUE,
  MARK,
  TRANSFORM_OPS,
  isPySpace,
  isAllPySpace,
  toUnits,
  parseTransform,
  applyUnits,
  dedentIsExact,
  stripIsExact,
  chunkContext,
  forwardChunk,
  inverseChunk,
  dedentUnits,
  cleandocUnits,
  stripUnits,
  expandtabsUnits,
  dedent,
  cleandoc,
  expandtabs,
  pyStrip,
};
