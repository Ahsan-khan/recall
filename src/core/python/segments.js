'use strict';

// Val atoms -> SPEC 2 segments: text (with SourceRef + LiteralInfo), placeholder, dynamic.
// Offsets become UTF-8 byte offsets into the raw file (BOM included); lines/columns 1-based.

const V = require('./values');
const { sourceRef } = require('./util');

/**
 * Edit context for every op recorded on a text atom, or the reason it cannot be edited.
 * @param {object} atom
 * @returns {{ ok: true, ctx: object[] } | { ok: false, reason: string }}
 */
function contextsOf(atom) {
  const ctx = [];
  for (const op of atom.ops) {
    const r = V.opContext(op, atom.chunk);
    if (!r.ok) return { ok: false, reason: r.reason };
    ctx.push(r.ctx);
  }
  return { ok: true, ctx };
}

/**
 * Converts a Val to segments.
 * @param {Array} val
 * @returns {object[]}
 */
function valToSegments(val) {
  const out = [];
  for (const atom of val) {
    if (atom.t === 'ph') {
      out.push({ type: 'placeholder', expr: atom.expr, label: atom.label, origin: atom.origin, source: sourceRef(atom.src.mod, atom.src.start, atom.src.end) });
      continue;
    }
    if (atom.t === 'dyn') {
      out.push({ type: 'dynamic', expr: atom.expr, reason: atom.reason, source: sourceRef(atom.src.mod, atom.src.start, atom.src.end) });
      continue;
    }
    const chunk = atom.chunk;
    // an empty piece only stays when it is an empty literal the user may want to fill
    if (atom.text === '' && !(chunk.start === chunk.end && atom.ops.length === 0)) continue;
    out.push(textSegment(atom, chunk));
  }
  return out;
}

function textSegment(atom, chunk) {
  const mod = chunk.mod;
  const isFile = chunk.kind === 'file';
  const source = isFile ? sourceRef(mod, 0, mod.text.length) : sourceRef(mod, chunk.info.start, chunk.info.end);
  if (isFile) source.start = 0; // the whole file, BOM included
  const literal = {
    lang: 'python',
    kind: chunk.kind,
    prefix: isFile ? '' : chunk.info.prefix,
    quote: isFile ? '' : chunk.info.quote,
    contentStart: mod.offsets.byteAt(chunk.start),
    contentEnd: mod.offsets.byteAt(chunk.end),
    transforms: atom.ops.map((o) => o.name),
    newline: mod.newline,
    atEnd: Boolean(chunk.atEnd),
  };
  let editable = chunk.editable !== false;
  let readonlyReason = chunk.readonlyReason || null;
  const ctx = contextsOf(atom);
  if (!ctx.ok) {
    editable = false;
    readonlyReason = readonlyReason || ctx.reason;
  } else if (ctx.ctx.length) {
    literal.ctx = ctx.ctx;
  }
  const seg = { type: 'text', value: atom.text, source: { ...source, literal }, editable };
  if (!editable) seg.readonlyReason = readonlyReason || 'this text cannot be edited here';
  return seg;
}

/**
 * SPEC 2 status, as core/model.js computes it: unresolved when there is nothing at all or no
 * readable text beside a dynamic piece; complete when nothing is dynamic; partial otherwise.
 * @param {Array<{ segments: object[] }>} parts
 * @returns {'complete'|'partial'|'unresolved'}
 */
function promptStatus(parts) {
  let any = false;
  let dynamic = false;
  let text = false;
  for (const p of parts) {
    for (const s of p.segments) {
      any = true;
      if (s.type === 'dynamic') dynamic = true;
      else if (s.type === 'text' && s.value !== '') text = true;
    }
  }
  if (!any) return 'unresolved';
  if (!dynamic) return 'complete';
  return text ? 'partial' : 'unresolved';
}

module.exports = { valToSegments, promptStatus, contextsOf };
