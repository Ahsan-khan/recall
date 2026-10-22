'use strict';

// Python parsing with web-tree-sitter (WASM) and the tree-sitter-python grammar.
// Node startIndex/endIndex and column numbers are UTF-16 code units into the parsed
// string (see notes/setup.md); offsets.js converts them to UTF-8 bytes.

const fs = require('node:fs');
const { Parser, Language } = require('web-tree-sitter');

let pythonLanguage = null;
let loadedLanguage = null;

/**
 * Loads the web-tree-sitter runtime and the Python grammar, once per process or worker.
 * @returns {Promise<import('web-tree-sitter').Language>}
 */
function loadPython() {
  if (!pythonLanguage) {
    pythonLanguage = (async () => {
      const runtime = fs.readFileSync(require.resolve('web-tree-sitter/web-tree-sitter.wasm'));
      await Parser.init({ wasmBinary: runtime });
      const grammar = fs.readFileSync(require.resolve('tree-sitter-python/tree-sitter-python.wasm'));
      loadedLanguage = await Language.load(grammar);
      return loadedLanguage;
    })();
    // A failed load must not poison every later call.
    pythonLanguage.catch(() => { pythonLanguage = null; });
  }
  return pythonLanguage;
}

/**
 * Parses synchronously once loadPython() has finished (used while following imports).
 * @param {string} text
 * @returns {import('web-tree-sitter').Tree}
 */
function parsePythonSync(text) {
  if (!loadedLanguage) throw new Error('the Python grammar is not loaded yet (await loadPython() first)');
  const parser = new Parser();
  try {
    parser.setLanguage(loadedLanguage);
    const tree = parser.parse(text);
    if (!tree) throw new Error('tree-sitter returned no tree');
    return tree;
  } finally {
    parser.delete();
  }
}

/**
 * Parses Python source text (BOM already removed, or kept as a leading U+FEFF; both parse).
 * Node startIndex/endIndex and startPosition/endPosition.column are UTF-16 code units
 * into `text`; rows are 0-based. The caller must call tree.delete() when finished.
 * @param {string} text
 * @returns {Promise<import('web-tree-sitter').Tree>}
 */
async function parsePython(text) {
  const language = await loadPython();
  const parser = new Parser();
  try {
    parser.setLanguage(language);
    const tree = parser.parse(text);
    if (!tree) throw new Error('tree-sitter returned no tree');
    return tree;
  } finally {
    parser.delete();
  }
}

/**
 * Counts ERROR and MISSING nodes (the "parser error count" for edit checks).
 * @param {import('web-tree-sitter').Node} node
 * @returns {number}
 */
function countPythonErrors(node) {
  let count = 0;
  const cursor = node.walk();
  try {
    let more = true;
    while (more) {
      const current = cursor.currentNode;
      if (current.isError || current.isMissing) count++;
      if (current.hasError && cursor.gotoFirstChild()) continue;
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) { more = false; break; }
      }
    }
  } finally {
    cursor.delete();
  }
  return count + unterminatedStrings(node).length;
}

/**
 * Single-quoted strings that hold a line break with no backslash before it. tree-sitter-python
 * accepts them; CPython rejects the file (SyntaxError: unterminated string literal), so they
 * count as parse errors. Line breaks inside an f-string's {} (allowed since 3.12) do not count.
 * @param {import('web-tree-sitter').Node} root
 * @returns {import('web-tree-sitter').Node[]}
 */
function unterminatedStrings(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop();
    if (n.type === 'string') {
      if (hasBareNewline(n)) out.push(n);
    }
    for (let i = n.namedChildCount - 1; i >= 0; i--) stack.push(n.namedChild(i));
  }
  return out.sort((a, b) => a.startIndex - b.startIndex);
}

/**
 * True for a one-line string (one quote character) whose literal text holds an unescaped line break.
 * @param {import('web-tree-sitter').Node} str  a string node
 * @returns {boolean}
 */
function hasBareNewline(str) {
  const startNode = str.namedChildren.find((c) => c.type === 'string_start');
  if (!startNode || /'''|"""/.test(startNode.text)) return false;
  const text = str.text;
  const base = str.startIndex;
  const skip = str.namedChildren.filter((c) => c.type === 'interpolation').map((c) => [c.startIndex - base, c.endIndex - base]);
  // byte offsets from tree-sitter: compare on the UTF-8 bytes of the node text
  const bytes = Buffer.from(text, 'utf8');
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10 && bytes[i] !== 13) continue;
    if (skip.some(([a, b]) => i >= a && i < b)) continue;
    let j = i - 1;
    if (bytes[i] === 10 && bytes[j] === 13) j--;   // CRLF: the backslash comes before the CR
    if (bytes[i] === 13 && bytes[i + 1] === 10) i++;
    let slashes = 0;
    while (j >= 0 && bytes[j] === 92) { slashes++; j--; }
    if (slashes % 2 === 0) return true;
  }
  return false;
}

/**
 * Returns the first ERROR or MISSING node in document order, or null.
 * @param {import('web-tree-sitter').Node} node
 * @returns {import('web-tree-sitter').Node|null}
 */
function firstErrorNode(node) {
  if (!node.hasError && !node.isMissing) return node.parent ? null : unterminatedStrings(node)[0] || null;
  if (node.isError || node.isMissing) return node;
  for (let i = 0; i < node.childCount; i++) {
    const found = firstErrorNode(node.child(i));
    if (found) return found;
  }
  return null;
}

module.exports = { loadPython, parsePython, parsePythonSync, countPythonErrors, firstErrorNode, unterminatedStrings };
