'use strict';

// Evaluated text ("Val"): an ordered list of atoms.
//   text atom: characters from one literal chunk, each with the source range that produced it
//   ph atom:   a placeholder (a value the code fills in)
//   dyn atom:  a piece the scanner cannot read statically
// Transforms and field splits record the input they ran on (op records), so an edit of any one
// chunk can later be given the exact context it needs (textops.chunkContext / splitContext).
//
// A value atom can be "known": an f-string field whose expression is a constant the scanner reads
// exactly. Known values take part in transforms with their real text (they are still shown as
// placeholders, as SPEC 5 says f-string fields are).

const textops = require('./textops');
const fields = require('./fields');

let chunkIds = 0;

/**
 * A chunk: one region of literal content [start, end) (UTF-16 indexes into mod.text).
 * @param {object} chunkFields
 */
function makeChunk(chunkFields) {
  chunkIds++;
  return { id: chunkIds, editable: true, readonlyReason: null, ...chunkFields };
}

/** Sub-region of a chunk (after a field split). */
function subChunk(chunk, start, end) {
  chunkIds++;
  return { ...chunk, id: chunkIds, start, end };
}

/**
 * A text atom: characters of one literal chunk, with the source range of each.
 * @param {object} chunk
 * @param {string} text
 * @param {Int32Array} starts
 * @param {Int32Array} ends
 */
function textAtom(chunk, text, starts, ends) {
  return { t: 'text', chunk, text, starts, ends, ops: [] };
}

/** A placeholder atom: a value the code fills in at runtime. @param {object} atomFields */
function phAtom(atomFields) {
  return { t: 'ph', ...atomFields };
}

/** A dynamic atom: a piece the scanner cannot read statically. @param {object} atomFields */
function dynAtom(atomFields) {
  return { t: 'dyn', ...atomFields };
}

/** True when a Val holds a dynamic atom. @param {Array} val */
function hasDynamic(val) {
  return val.some((a) => a.t === 'dyn');
}

/** True when every atom is literal text. */
function isPlainText(val) {
  return val.every((a) => a.t === 'text');
}

/** The text of a Val's text atoms, joined. @param {Array} val */
function valText(val) {
  return val.map((a) => (a.t === 'text' ? a.text : '')).join('');
}

/**
 * The function parameters a Val depends on: those of its placeholders (`param`) and of its dynamic
 * pieces (`params`, kept when a value that depends on a parameter could not be read). SPEC 5
 * wrappers: a prompt that depends on a parameter makes its function a wrapper candidate.
 * @param {Array} val
 * @returns {Array<{ fn: object, name: string, path: string }>}
 */
function paramsIn(val) {
  const out = [];
  for (const a of val || []) {
    if (a.t === 'ph' && a.param && a.param.fn) out.push(a.param);
    else if (a.t === 'dyn' && Array.isArray(a.params)) out.push(...a.params);
  }
  return out;
}

function knownOf(opts, atom) {
  if (!opts || typeof opts.known !== 'function' || atom.t === 'text') return null;
  const k = opts.known(atom);
  return typeof k === 'string' ? k : null;
}

/**
 * Applies a whole-value transform (dedent, cleandoc, strip...) to a Val.
 * @param {Array} val
 * @param {string} name
 * @param {{ known?: (atom: object) => string|null }} [opts]
 * @returns {{ ok: true, val: Array } | { ok: false, reason: string, versions?: boolean }}
 */
function applyTransform(val, name, opts) {
  const units = [];
  const atomStart = new Int32Array(val.length + 1);
  for (let a = 0; a < val.length; a++) {
    atomStart[a] = units.length;
    const atom = val[a];
    if (atom.t === 'text') {
      for (let k = 0; k < atom.text.length; k++) units.push(atom.text.charCodeAt(k));
      continue;
    }
    const known = knownOf(opts, atom);
    if (known !== null) for (let k = 0; k < known.length; k++) units.push(known.charCodeAt(k));
    else units.push(textops.OPAQUE);
  }
  atomStart[val.length] = units.length;
  const r = textops.applyUnits(name, units);
  if (!r.ok) return r;
  const rec = { name, kind: 'transform', input: val, units, atomStart };
  const out = [];
  for (let a = 0; a < val.length; a++) {
    const atom = val[a];
    if (atom.t !== 'text') { out.push(atom); continue; }
    let text = '';
    const starts = [];
    const ends = [];
    const base = atomStart[a];
    for (let k = 0; k < atom.text.length; k++) {
      const piece = r.out[base + k];
      if (!piece) continue;
      text += piece;
      for (let q = 0; q < piece.length; q++) { starts.push(atom.starts[k]); ends.push(atom.ends[k]); }
    }
    out.push({
      ...atom, text, starts: Int32Array.from(starts), ends: Int32Array.from(ends),
      ops: atom.ops.concat([{ name, rec, index: a }]),
    });
  }
  return { ok: true, val: out };
}

/**
 * Splits a Val at the fields of a split op ('format', 'percent', 'template', 'mustache',
 * 'replace:"..."'), keeping exact sub-chunks. The scanner runs over the joined text of the Val,
 * where each value atom appears as one MARK; a value that could change how the text around it is
 * read refuses the split (fields.valueRisk).
 * @param {Array} val
 * @param {string} opName
 * @param {(field: object, src: { chunk: object, start: number, end: number }) => Array} makeField  atoms for a field
 * @param {{ known?: (atom: object) => string|null }} [opts]
 * @returns {{ ok: true, val: Array } | { ok: false, reason: string }}
 */
function splitFields(val, opName, makeField, opts) {
  const scan = fields.scannerFor(opName);
  if (!scan) return { ok: false, reason: 'unknown field syntax ' + opName };
  const special = fields.specialChars(opName);
  const replaceOp = fields.parseOp(opName).op === 'replace';
  // the joined text, the atom/unit each joined unit came from, and where the values are
  let joined = '';
  const owner = [];
  const values = [];
  const atomStart = new Int32Array(val.length + 1);
  for (let a = 0; a < val.length; a++) {
    atomStart[a] = joined.length;
    const atom = val[a];
    if (atom.t === 'text') {
      joined += atom.text;
      for (let k = 0; k < atom.text.length; k++) owner.push([a, k]);
      continue;
    }
    const known = replaceOp ? null : knownOf(opts, atom);
    if (known !== null && special && special.test(known)) {
      return { ok: false, reason: 'a value filled in here holds characters this text would read as a field' };
    }
    values.push({ at: joined.length, unknown: known === null });
    joined += fields.MARK;
    owner.push([a, -1]);
  }
  atomStart[val.length] = joined.length;
  const parsed = scan(joined);
  if (!parsed.ok) return parsed;
  const risk = fields.valueRisk(opName, joined, values);
  if (risk) return { ok: false, reason: risk };
  const rec = { name: opName, kind: 'split', input: val, atomStart, joined, values };
  const out = [];
  const cutOf = new Map(); // atom index -> source position where its next sub-chunk starts
  let cur = null; // { a, cut, units: [[k, len]] } text being collected for one atom

  const close = (end) => {
    if (!cur) return;
    const atom = val[cur.a];
    const chunk = cur.cut === atom.chunk.start && end === atom.chunk.end ? atom.chunk : subChunk(atom.chunk, cur.cut, end);
    let text = '';
    const starts = [];
    const ends = [];
    for (const [k, len] of cur.units) {
      text += atom.text[k]; // an escaped pair ("{{", "%%") reads as its first character
      starts.push(atom.starts[k]);
      ends.push(atom.ends[k + len - 1]);
    }
    out.push({
      ...atom, chunk, text, starts: Int32Array.from(starts), ends: Int32Array.from(ends),
      ops: atom.ops.concat([{ name: opName, rec, index: cur.a }]),
    });
    cur = null;
  };

  for (const item of parsed.items) {
    if (item.kind === 'text') {
      for (const [j, len] of item.keep) {
        const [a, k] = owner[j];
        if (k < 0) { // a value atom passes through
          if (cur) close(val[cur.a].chunk.end);
          out.push(val[a]);
          continue;
        }
        if (len > 1 && owner[j + len - 1][0] !== a) return { ok: false, reason: 'an escaped pair is split across several pieces' };
        if (cur && cur.a !== a) close(val[cur.a].chunk.end);
        if (!cur) cur = { a, cut: cutOf.has(a) ? cutOf.get(a) : val[a].chunk.start, units: [] };
        cur.units.push([k, len]);
      }
      continue;
    }
    const first = owner[item.from];
    const last = owner[item.to - 1];
    if (!first || !last || first[0] !== last[0] || first[1] < 0 || last[1] < 0) {
      return { ok: false, reason: 'a template field is split across several pieces' };
    }
    const a = first[0];
    const atom = val[a];
    const fs = atom.starts[first[1]];
    const fe = atom.ends[last[1]];
    if (cur) close(cur.a === a ? fs : val[cur.a].chunk.end);
    cutOf.set(a, fe);
    for (const fieldAtom of makeField(item.field, { chunk: atom.chunk, start: fs, end: fe })) out.push(fieldAtom);
  }
  if (cur) close(val[cur.a].chunk.end);
  return { ok: true, val: out };
}

/**
 * The [p0, p1) range, in an op's input units, of the characters of chunk `chunk`.
 * @param {{ rec: object, index: number }} op
 * @param {{ start: number, end: number }} chunk
 * @returns {[number, number]}
 */
function portionOf(op, chunk) {
  const rec = op.rec;
  const atom = rec.input[op.index];
  const base = rec.atomStart[op.index];
  let first = -1;
  let last = -1;
  let before = 0;
  for (let k = 0; k < atom.text.length; k++) {
    if (atom.starts[k] >= chunk.start && atom.ends[k] <= chunk.end) {
      if (first < 0) first = k;
      last = k;
    } else if (atom.ends[k] <= chunk.start) before = k + 1;
  }
  if (first < 0) return [base + before, base + before];
  return [base + first, base + last + 1];
}

/**
 * The edit context of `chunk` for one recorded op (see textops.forwardChunk).
 * @param {{ name: string, rec: object, index: number }} op
 * @param {{ start: number, end: number }} chunk
 * @returns {{ ok: true, ctx: object } | { ok: false, reason: string }}
 */
function opContext(op, chunk) {
  if (!op.rec) return { ok: false, reason: 'this text has no edit record for ' + op.name };
  const [p0, p1] = portionOf(op, chunk);
  if (op.rec.kind === 'split') {
    return { ok: true, ctx: { input: op.rec.joined, values: op.rec.values.map((v) => ({ at: v.at, unknown: v.unknown })), p0, p1 } };
  }
  return textops.chunkContext(op.name, op.rec.units, p0, p1);
}

module.exports = {
  makeChunk,
  subChunk,
  textAtom,
  phAtom,
  dynAtom,
  hasDynamic,
  isPlainText,
  valText,
  paramsIn,
  applyTransform,
  splitFields,
  portionOf,
  opContext,
};
