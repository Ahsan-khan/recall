'use strict';

// Small shared helpers. Labels come from core/model.js when it provides labelForExpr, so every
// language labels expressions the same way; the fallback follows SPEC 2's examples.

let modelModule;

function model() {
  if (modelModule === undefined) {
    try {
      modelModule = require('../model');
    } catch {
      modelModule = null;
    }
  }
  return modelModule;
}

const NOISE = new Set(['self', 'cls', 'str', 'repr', 'format', 'len', 'json', 'dumps', 'get', 'strip', 'lower', 'upper']);

/**
 * Friendly label for a code expression: 'customer.name' -> 'customer name',
 * 'ticket["text"]' -> 'ticket text', 'self.system_prompt' -> 'system prompt'.
 * @param {string} expr
 */
function fallbackLabel(expr) {
  const e = stripFieldSuffix(String(expr));
  const words = [];
  const re = /"([^"]*)"|'([^']*)'|([A-Za-z_][A-Za-z0-9_]*)/g;
  let m;
  while ((m = re.exec(e))) {
    const w = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
    if (!w) continue;
    if (m[3] !== undefined && NOISE.has(w)) continue;
    for (const part of w.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[_\s]+/)) {
      if (part) words.push(part.toLowerCase());
    }
  }
  const label = words.join(' ').trim();
  return label || String(expr).trim() || 'value';
}

/**
 * Drops an f-string field's conversion, format spec and debug '=' ("x!r:>10" -> "x"),
 * looking only outside brackets and quotes.
 * @param {string} text
 */
function stripFieldSuffix(text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0) {
      if (c === '!' && text[i + 1] !== '=') return text.slice(0, i).replace(/\s*=\s*$/, '');
      if (c === ':' && text[i + 1] !== '=') return text.slice(0, i).replace(/\s*=\s*$/, '');
    }
  }
  return text.replace(/([^=!<>])\s*=\s*$/, '$1');
}

/** @param {string} expr */
function labelForExpr(expr) {
  const m = model();
  if (m && typeof m.labelForExpr === 'function') {
    try {
      const label = m.labelForExpr(expr);
      if (typeof label === 'string' && label) return label;
    } catch {
      // use the fallback
    }
  }
  return fallbackLabel(expr);
}

/** Escapes a string for use inside a regular expression. @param {string} s */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A SourceRef for UTF-16 range [start, end) of a module's text.
 * @param {object} mod  module info (rel, offsets)
 * @param {number} start
 * @param {number} end
 */
function sourceRef(mod, start, end) {
  const a = mod.offsets.lineCol(start);
  const b = mod.offsets.lineCol(end);
  return {
    file: mod.rel,
    start: mod.offsets.byteAt(start),
    end: mod.offsets.byteAt(end),
    line: a.line,
    column: a.column,
    endLine: b.line,
    endColumn: b.column,
  };
}

module.exports = { labelForExpr, fallbackLabel, stripFieldSuffix, escapeRegExp, sourceRef };
