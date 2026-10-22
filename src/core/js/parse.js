'use strict';

/**
 * TypeScript compiler API loader for the JS/TS analyzer (SPEC section 1).
 * One parser for .js .jsx .mjs .cjs .ts .tsx .mts .cts; the extension picks the dialect.
 *
 * Positions: node.getStart(sf), node.getEnd() and sf.getLineAndCharacterOfPosition() are UTF-16
 * code units into the BOM-less text that was parsed. Convert them with model.createOffsetMap().
 */

const ts = require('typescript');

const SCRIPT_KINDS = Object.freeze({
  '.js': ts.ScriptKind.JS, '.jsx': ts.ScriptKind.JSX, '.mjs': ts.ScriptKind.JS, '.cjs': ts.ScriptKind.JS,
  '.ts': ts.ScriptKind.TS, '.tsx': ts.ScriptKind.TSX, '.mts': ts.ScriptKind.TS, '.cts': ts.ScriptKind.TS,
});

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts']);

/** Diagnostics that only flag a legacy octal or \8 \9 escape (the literal is then read-only). */
const OCTAL_DIAGNOSTICS = new Set([1487, 1488]);

/**
 * The lower-case extension of a file name ('' when it has none).
 * @param {string} fileName
 * @returns {string}
 */
function extensionOf(fileName) {
  const name = String(fileName);
  const slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
  const dot = name.lastIndexOf('.');
  return dot > slash ? name.slice(dot).toLowerCase() : '';
}

/**
 * True for the eight JS/TS extensions the analyzer reads.
 * @param {string} fileName
 * @returns {boolean}
 */
function isJsFile(fileName) {
  return Object.prototype.hasOwnProperty.call(SCRIPT_KINDS, extensionOf(fileName));
}

/**
 * The inventory language of a JS/TS file: 'typescript' for .ts .tsx .mts .cts, else 'javascript'.
 * @param {string} fileName
 * @returns {'javascript'|'typescript'}
 */
function languageOf(fileName) {
  return TS_EXTENSIONS.has(extensionOf(fileName)) ? 'typescript' : 'javascript';
}

/**
 * Parses JS/TS source text (BOM already removed).
 * The argument order is (text, fileName). A call with the two swapped is detected, because a
 * file name without one of the eight extensions cannot be parsed anyway.
 * @param {string} text
 * @param {string} fileName  its extension picks the dialect (.js .jsx .mjs .cjs .ts .tsx .mts .cts)
 * @returns {import('typescript').SourceFile}
 */
function parseJs(text, fileName) {
  let source = String(text);
  let name = String(fileName);
  if (!isJsFile(name) && isJsFile(source) && !/[\r\n]/.test(source)) {
    [source, name] = [name, source];
  }
  const kind = SCRIPT_KINDS[extensionOf(name)];
  if (kind === undefined) throw new Error(`parseJs: "${name}" is not a .js .jsx .mjs .cjs .ts .tsx .mts or .cts file`);
  return ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, kind);
}

/**
 * Syntax error count for edit checks. parseDiagnostics is internal (not in typescript.d.ts)
 * but present in the pinned 6.0.3. Legacy octal escapes count too (1487 / 1488), so compare
 * counts before and after an edit rather than against zero.
 * @param {import('typescript').SourceFile} sf
 * @returns {number}
 */
function countJsErrors(sf) {
  return sf.parseDiagnostics.length;
}

/**
 * The syntax errors of a parse, minus the octal-escape diagnostics, as { code, start, message }.
 * @param {import('typescript').SourceFile} sf
 * @returns {Array<{code: number, start: number, message: string}>}
 */
function syntaxErrors(sf) {
  return sf.parseDiagnostics
    .filter((d) => !OCTAL_DIAGNOSTICS.has(d.code))
    .map((d) => ({ code: d.code, start: d.start || 0, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') }));
}

const KIND_NAMES = (() => {
  const names = {};
  for (const [key, value] of Object.entries(ts.SyntaxKind)) {
    if (typeof value === 'number' && !(value in names)) names[value] = key;
  }
  return names;
})();

/**
 * Debug name of a SyntaxKind (the first name for each value, never a marker alias).
 * @param {number} kind
 * @returns {string}
 */
function kindName(kind) {
  return KIND_NAMES[kind] || String(kind);
}

module.exports = {
  ts,
  SCRIPT_KINDS,
  extensionOf,
  isJsFile,
  languageOf,
  parseJs,
  countJsErrors,
  syntaxErrors,
  kindName,
};
