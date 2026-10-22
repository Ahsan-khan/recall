'use strict';

// Helpers core/edit.js uses to re-check an edited Python literal after re-parsing:
//   findLiteralAt(tree, text, byteStart, byteEnd, bom?) -> handle | null
//   literalValue(handle, text, literalInfo | transformNames) -> { value, editable, readonlyReason? }
// Byte offsets are UTF-8 offsets into the file's raw bytes. Pass the text exactly as parsed:
// either without the BOM (then bom = 3 or true), or with it kept as a leading U+FEFF (bom = 0).

const { OffsetMap } = require('./offsets');
const { readString, decodePiece } = require('./literals');
const { decodeLiteral } = require('./strings');
const textops = require('./textops');
const V = require('./values');

/**
 * Finds the string literal whose content holds the byte range [byteStart, byteEnd): the whole
 * content of a plain string, or one text chunk of an f-string (never a field).
 * @param {import('web-tree-sitter').Tree} tree  from parsePython(text)
 * @param {string} text  the text that was parsed
 * @param {number} byteStart  UTF-8 byte offset in the file (BOM included)
 * @param {number} byteEnd
 * @param {number|boolean} [bom]  bytes before `text` in the file: 3 (or true) for a removed BOM
 * @returns {null | { node: object, info: object, start: number, end: number, kind: string, prefix: string, quote: string, contentStart: number, contentEnd: number }}
 *   start/end/contentStart/contentEnd are UTF-16 indexes into `text`
 */
function findLiteralAt(tree, text, byteStart, byteEnd, bom = 0) {
  const bomBytes = bom === true ? 3 : typeof bom === 'number' ? bom : 0;
  const offsets = new OffsetMap(text, bomBytes);
  const s = offsets.indexAtByte(byteStart);
  const e = offsets.indexAtByte(byteEnd);
  if (s < 0 || e < 0 || e < s) return null;
  let node = tree.rootNode.descendantForIndex(s, e);
  for (; node; node = node.parent) {
    if (node.type !== 'string') continue;
    const r = readString(node, text);
    if (!r.ok) return null;
    const info = r.info;
    if (s < info.contentStart || e > info.contentEnd) continue;
    for (const p of info.pieces) {
      if (p.kind === 'field' && s < p.end && e > p.start) return null;
    }
    return {
      node, info, start: s, end: e, kind: info.flags.f ? 'fstring-chunk' : 'string',
      prefix: info.prefix, quote: info.quote, contentStart: info.contentStart, contentEnd: info.contentEnd,
    };
  }
  return null;
}

/**
 * The runtime value of a literal (or of one chunk of it) with its transforms applied.
 * Pass the segment's LiteralInfo as the third argument to use the exact edit contexts the scan
 * recorded (literal.ctx). With only transform names, the transforms are recomputed over this one
 * string, with its f-string fields as unknown values.
 * @param {object} handle  from findLiteralAt (a tree-sitter string node is also accepted)
 * @param {string} text  the parsed text
 * @param {string[]|object} transforms  LiteralInfo, or transform names
 * @returns {{ value: string|null, editable: boolean, readonlyReason?: string }}
 */
function literalValue(handle, text, transforms) {
  let h = handle;
  if (h && h.type === 'string' && !h.info) {
    const r = readString(h, text);
    if (!r.ok) return { value: null, editable: false, readonlyReason: r.reason };
    h = { node: h, info: r.info, start: r.info.contentStart, end: r.info.contentEnd, kind: r.info.flags.f ? 'fstring-chunk' : 'string', prefix: r.info.prefix, quote: r.info.quote };
  }
  if (!h || !h.info) return { value: null, editable: false, readonlyReason: 'not a string literal' };
  const info = h.info;
  if (info.flags.bytes) return { value: null, editable: false, readonlyReason: 'bytes, not text' };
  if (info.flags.t) return { value: null, editable: false, readonlyReason: 'a t-string makes a Template object, not text' };
  const literal = transforms && !Array.isArray(transforms) && typeof transforms === 'object' ? transforms : null;
  const names = literal ? literal.transforms || [] : Array.isArray(transforms) ? transforms : [];
  if (literal && names.length) {
    if (!Array.isArray(literal.ctx) || literal.ctx.length !== names.length) {
      return { value: null, editable: false, readonlyReason: 'the edit context of this text is missing' };
    }
    const r = decodeLiteral({ ...literal, lang: 'python', prefix: info.prefix, quote: info.quote, kind: h.kind || literal.kind }, text.slice(h.start, h.end));
    if (!r.ok) return { value: null, editable: false, readonlyReason: r.reason };
    return { value: r.value, editable: true };
  }
  const piece = decodePiece(text, info, h.start, h.end);
  if (!piece.ok) return { value: null, editable: false, readonlyReason: piece.reason };
  if (piece.holes.length) return { value: null, editable: false, readonlyReason: 'it contains a named Unicode escape that Recall cannot read' };
  if (!names.length) return { value: piece.value, editable: true };
  const whole = wholeValue(info, text, names, h.start, h.end);
  if (!whole.ok) return { value: null, editable: false, readonlyReason: whole.reason };
  return { value: whole.value, editable: true };
}

/** Recomputes the transforms over the whole string and returns the chunk [start, end). */
function wholeValue(info, text, names, start, end) {
  const mod = { rel: '', text };
  let val = [];
  for (const p of info.pieces) {
    if (p.kind === 'field') { val.push(V.phAtom({ expr: '', label: '', origin: 'fstring', src: { mod, start: p.start, end: p.end } })); continue; }
    const d = decodePiece(text, info, p.start, p.end);
    if (!d.ok) return d;
    if (d.holes.length) return { ok: false, reason: 'it contains a named Unicode escape that Recall cannot read' };
    val.push(V.textAtom(V.makeChunk({ mod, info, start: p.start, end: p.end }), d.value, d.starts, d.ends));
  }
  const field = (f, src) => [V.phAtom({ expr: '', label: '', origin: 'format', src: { mod, start: src.start, end: src.end } })];
  for (const name of names) {
    const { op } = textops.parseTransform(name);
    const r = textops.TRANSFORM_OPS.has(op) ? V.applyTransform(val, name) : V.splitFields(val, name, field);
    if (!r.ok) return r;
    val = r.val;
  }
  for (const a of val) {
    if (a.t === 'text' && a.chunk.start === start && a.chunk.end === end) return { ok: true, value: a.text };
  }
  if (start === end) return { ok: true, value: '' };
  for (const a of val) {
    if (a.t === 'text' && a.chunk.start <= start && end <= a.chunk.end) return { ok: false, reason: 'the edited range does not match a piece of this string' };
  }
  return { ok: true, value: '' };
}

module.exports = { findLiteralAt, literalValue };
