'use strict';

// Reads tree-sitter `string` nodes into exact literal structure. The content range is taken
// from the quotes themselves (tree-sitter-python 0.25 puts `\"` of a raw string into
// string_end), and every interpolation is checked against the source text.

const { prefixFlags, decodeContent } = require('./strings');

const QUOTES = ['"""', "'''", '"', "'"];

/**
 * @typedef {{
 *   node: object, prefix: string, quote: string, flags: ReturnType<typeof prefixFlags>,
 *   start: number, end: number, contentStart: number, contentEnd: number,
 *   pieces: Array<{ kind: 'text', start: number, end: number } | { kind: 'field', node: object, start: number, end: number }>,
 * }} StringInfo  all offsets are UTF-16 indexes into the file text
 */

/**
 * Reads a `string` node. Returns null with a reason when the node is not a well-formed literal.
 * @param {object} node  a tree-sitter node of type 'string'
 * @param {string} text  the parsed text
 * @returns {{ ok: true, info: StringInfo } | { ok: false, reason: string }}
 */
function readString(node, text) {
  if (node.type !== 'string') return { ok: false, reason: 'not a string' };
  if (node.hasError || node.isMissing) return { ok: false, reason: 'the string has a syntax error' };
  const startTok = node.child(0);
  if (!startTok || startTok.type !== 'string_start') return { ok: false, reason: 'the string has no start' };
  const startText = text.slice(startTok.startIndex, startTok.endIndex);
  const m = /^([A-Za-z]*)('''|"""|'|")$/.exec(startText);
  if (!m) return { ok: false, reason: 'unexpected string start' };
  const prefix = m[1];
  const quote = m[2];
  if (!/^(?:[rRuUfFbBtT]|[rR][fFbBtT]|[fFbBtT][rR])?$/.test(prefix)) return { ok: false, reason: 'unknown string prefix ' + prefix };
  const contentStart = startTok.endIndex;
  const contentEnd = node.endIndex - quote.length;
  if (contentEnd < contentStart || text.slice(contentEnd, node.endIndex) !== quote) {
    return { ok: false, reason: 'the string is not closed' };
  }
  const flags = prefixFlags(prefix);
  const pieces = [];
  let pos = contentStart;
  for (let i = 1; i < node.childCount; i++) {
    const child = node.child(i);
    if (child.type !== 'interpolation') continue;
    if (!flags.f && !flags.t) return { ok: false, reason: 'a field in a string without an f prefix' };
    if (child.startIndex < pos || child.endIndex > contentEnd) return { ok: false, reason: 'overlapping fields' };
    if (text[child.startIndex] !== '{' || text[child.endIndex - 1] !== '}') return { ok: false, reason: 'a field without braces' };
    if (child.startIndex > pos) pieces.push({ kind: 'text', start: pos, end: child.startIndex });
    pieces.push({ kind: 'field', node: child, start: child.startIndex, end: child.endIndex });
    pos = child.endIndex;
  }
  if (pos < contentEnd) pieces.push({ kind: 'text', start: pos, end: contentEnd });
  return {
    ok: true,
    info: { node, prefix, quote, flags, start: node.startIndex, end: node.endIndex, contentStart, contentEnd, pieces },
  };
}

/**
 * Decodes one text piece of a string (UTF-16 range [start, end) of the file text).
 * @param {string} text
 * @param {StringInfo} info
 * @param {number} start
 * @param {number} end
 */
function decodePiece(text, info, start, end) {
  const r = decodeContent(text.slice(start, end), { raw: info.flags.raw, fstring: info.flags.f || info.flags.t });
  if (!r.ok) return r;
  for (let k = 0; k < r.starts.length; k++) { r.starts[k] += start; r.ends[k] += start; }
  for (const h of r.holes) { h.start += start; h.end += start; }
  return r;
}

/**
 * The text inside an f-string field's braces, exactly as written ("x!r:>10", "n=").
 * @param {object} field  interpolation node
 * @param {string} text
 */
function fieldText(field, text) {
  return text.slice(field.startIndex + 1, field.endIndex - 1);
}

module.exports = { readString, decodePiece, fieldText, QUOTES };
