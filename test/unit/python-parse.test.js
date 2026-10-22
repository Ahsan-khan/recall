'use strict';

// Tree-sitter loading and the literal reader (src/core/python/parse.js, literals.js), and the
// lookups core/edit.js uses after re-parsing an edited file (edithelpers.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadPython, parsePython, parsePythonSync, countPythonErrors, firstErrorNode } = require('../../src/core/python/parse');
const { readString, fieldText } = require('../../src/core/python/literals');
const { findLiteralAt, literalValue } = require('../../src/core/python/edithelpers');
const { OffsetMap } = require('../../src/core/python/offsets');

const B = '\\';

/** The string node assigned on the first line: `x = <literal>`. */
async function stringNode(literal) {
  const text = 'x = ' + literal + '\n';
  const tree = await parsePython(text);
  const node = tree.rootNode.namedChildren[0].namedChildren[0].childForFieldName('right');
  return { tree, node, text };
}

test('the grammar loads once and parses synchronously after that', async () => {
  const a = await loadPython();
  const b = await loadPython();
  assert.equal(a, b);
  const tree = parsePythonSync('x = 1\n');
  assert.equal(tree.rootNode.type, 'module');
  tree.delete();
});

test('countPythonErrors counts ERROR and MISSING nodes; firstErrorNode finds the first', async () => {
  const ok = await parsePython('def f(x):\n    return x\n');
  assert.equal(countPythonErrors(ok.rootNode), 0);
  assert.equal(firstErrorNode(ok.rootNode), null);
  ok.delete();
  const bad = await parsePython('def f(:\n    pass\n');
  assert.ok(countPythonErrors(bad.rootNode) >= 1);
  assert.equal(firstErrorNode(bad.rootNode).startPosition.row, 0);
  bad.delete();
  const bom = await parsePython('﻿x = "a"\n');
  assert.equal(countPythonErrors(bom.rootNode), 0); // a kept BOM character parses
  bom.delete();
});

test('readString reads every prefix and quote kind, keeping their case', async () => {
  const cases = [
    ['"a"', '', '"'], ["'a'", '', "'"], ['"""a"""', '', '"""'], ["'''a'''", '', "'''"],
    ['r"a"', 'r', '"'], ['R"a"', 'R', '"'], ['u"a"', 'u', '"'], ['f"a"', 'f', '"'], ['F"a"', 'F', '"'],
    ['rf"a"', 'rf', '"'], ['fR"a"', 'fR', '"'], ['Rb"a"', 'Rb', '"'], ['b"a"', 'b', '"'], ['t"a"', 't', '"'],
  ];
  for (const [lit, prefix, quote] of cases) {
    const { tree, node, text } = await stringNode(lit);
    const r = readString(node, text);
    assert.ok(r.ok, lit);
    assert.equal(r.info.prefix, prefix, lit);
    assert.equal(r.info.quote, quote, lit);
    assert.equal(text.slice(r.info.contentStart, r.info.contentEnd), 'a', lit);
    tree.delete();
  }
});

test('raw strings: a backslash-quote stays inside the content', async () => {
  for (const lit of ['r"' + B + '""', 'r"a' + B + '"b"', 'r"""a' + B + '"""b"""', "r'" + B + "''"]) {
    const { tree, node, text } = await stringNode(lit);
    const r = readString(node, text);
    assert.ok(r.ok, lit);
    assert.equal(text.slice(r.info.start, r.info.end), lit);
    assert.equal(r.info.contentEnd, r.info.end - r.info.quote.length);
    tree.delete();
  }
});

test('f-strings: text pieces and fields with exact ranges, PEP 701 nesting', async () => {
  const lit = 'f"Hi {name!r:>10}, {d["k"]} {f"{n}"} {{x}} {y=}"';
  const { tree, node, text } = await stringNode(lit);
  const r = readString(node, text);
  assert.ok(r.ok);
  const pieces = r.info.pieces.map((p) => (p.kind === 'field' ? '{' + fieldText(p.node, text) + '}' : text.slice(p.start, p.end)));
  assert.deepEqual(pieces, ['Hi ', '{name!r:>10}', ', ', '{d["k"]}', ' ', '{f"{n}"}', ' {{x}} ', '{y=}']);
  tree.delete();
  const empty = await stringNode('f""');
  assert.deepEqual(readString(empty.node, empty.text).info.pieces, []);
  empty.tree.delete();
});

test('a string with a syntax error inside is not read', async () => {
  const text = 'x = f"{a"\n';
  const tree = await parsePython(text);
  const strings = tree.rootNode.descendantsOfType('string');
  for (const s of strings) assert.equal(readString(s, text).ok && s.hasError, false);
  tree.delete();
});

// ---------------------------------------------------------------------------------------------
// findLiteralAt / literalValue (used by core/edit.js)

test('findLiteralAt finds a literal by the byte range of its content, with or without a kept BOM', async () => {
  const body = 'x = "é😀 one"\ny = f"Hi {name} there"\n';
  for (const [text, bom] of [[body, 3], ['﻿' + body, 0]]) {
    const tree = await parsePython(text);
    const map = new OffsetMap(text, bom);
    const i = text.indexOf('é');
    const h = findLiteralAt(tree, text, map.byteAt(i), map.byteAt(text.indexOf('"', i)), bom);
    assert.ok(h);
    assert.equal(h.kind, 'string');
    assert.equal(text.slice(h.start, h.end), 'é😀 one');
    // one chunk of an f-string, never a field
    const j = text.indexOf(' there');
    const c = findLiteralAt(tree, text, map.byteAt(j), map.byteAt(j + 6), bom);
    assert.equal(c.kind, 'fstring-chunk');
    const k = text.indexOf('{name}');
    assert.equal(findLiteralAt(tree, text, map.byteAt(k), map.byteAt(k + 6), bom), null);
    // not on a character boundary
    const e = text.indexOf('😀');
    assert.equal(findLiteralAt(tree, text, map.byteAt(e) + 1, map.byteAt(e) + 2, bom), null);
    tree.delete();
  }
});

test('literalValue decodes the chunk, with transform names or with the scan literal info', async () => {
  const text = 'a = "x' + B + 'ty"\nb = "  pad  "\n';
  const tree = await parsePython(text);
  const map = new OffsetMap(text);
  const s = text.indexOf('x' + B);
  const h = findLiteralAt(tree, text, map.byteAt(s), map.byteAt(s + 4));
  assert.deepEqual(literalValue(h, text, []), { value: 'x\ty', editable: true });
  const p = text.indexOf('  pad');
  const h2 = findLiteralAt(tree, text, map.byteAt(p), map.byteAt(p + 7));
  assert.deepEqual(literalValue(h2, text, ['strip']), { value: 'pad', editable: true });
  // a tree-sitter node is accepted too
  assert.equal(literalValue(h.node, text, []).value, 'x\ty');
  // literal info with transforms but no recorded contexts is refused
  assert.equal(literalValue(h2, text, { lang: 'python', kind: 'string', transforms: ['strip'] }).editable, false);
  tree.delete();
  const bytes = await parsePython('c = b"x"\n');
  const bn = bytes.rootNode.namedChildren[0].namedChildren[0].childForFieldName('right');
  assert.equal(literalValue(bn, 'c = b"x"\n', []).editable, false);
  bytes.delete();
});
