'use strict';

// UTF-16 index -> UTF-8 byte offset, lines and columns (src/core/python/offsets.js): emoji, CJK,
// combining marks, CRLF, a lone CR and a BOM. Tree-sitter positions are UTF-16 units; the
// inventory wants byte offsets into the raw file and 1-based character columns (SPEC 2).

const test = require('node:test');
const assert = require('node:assert/strict');

const { OffsetMap, bomLength } = require('../../src/core/python/offsets');
const model = require('../../src/core/model');

const SAMPLE = 'a = "é 中文 😀 é"\r\nb = 1\rc = "\u{2000B}"\n';

test('byteAt equals the UTF-8 length of the text before every index', () => {
  const m = new OffsetMap(SAMPLE);
  for (let i = 0; i <= SAMPLE.length; i++) {
    const code = SAMPLE.charCodeAt(i - 1);
    const insidePair = i > 0 && i < SAMPLE.length && code >= 0xd800 && code <= 0xdbff;
    if (insidePair) continue; // the middle of a surrogate pair is not a character boundary
    assert.equal(m.byteAt(i), Buffer.byteLength(SAMPLE.slice(0, i), 'utf8'), 'index ' + i);
    assert.equal(m.byteAt(i), model.utf16ToUtf8Offset(SAMPLE, i), 'model agrees at ' + i);
  }
  assert.equal(m.byteLength, Buffer.byteLength(SAMPLE, 'utf8'));
});

test('a BOM shifts every byte offset by 3', () => {
  const m = new OffsetMap(SAMPLE, 3);
  assert.equal(m.byteAt(0), 3);
  assert.equal(m.byteAt(SAMPLE.length), Buffer.byteLength(SAMPLE, 'utf8') + 3);
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SAMPLE, 'utf8')]);
  const i = SAMPLE.indexOf('中');
  assert.equal(bytes.subarray(m.byteAt(i), m.byteAt(i + 2)).toString('utf8'), '中文');
});

test('indexAtByte inverts byteAt and rejects offsets inside a character', () => {
  const m = new OffsetMap(SAMPLE, 3);
  const e = SAMPLE.indexOf('😀');
  assert.equal(m.indexAtByte(m.byteAt(e)), e);
  assert.equal(m.indexAtByte(m.byteAt(e) + 1), -1);
  assert.equal(m.indexAtByte(m.byteAt(e) + 4), e + 2);
  assert.equal(m.indexAtByte(1), -1); // inside the BOM
  assert.equal(m.indexAtByte(m.byteAt(SAMPLE.length)), SAMPLE.length);
});

test('lines break after LF, CRLF and a lone CR; columns count characters', () => {
  const m = new OffsetMap(SAMPLE);
  assert.deepEqual(m.lineCol(0), { line: 1, column: 1 });
  const emoji = SAMPLE.indexOf('😀');
  assert.deepEqual(m.lineCol(emoji), { line: 1, column: 11 });
  assert.deepEqual(m.lineCol(emoji + 2), { line: 1, column: 12 }); // the emoji is one character
  assert.deepEqual(m.lineCol(SAMPLE.indexOf('b')), { line: 2, column: 1 });
  assert.deepEqual(m.lineCol(SAMPLE.indexOf('c')), { line: 3, column: 1 });
  assert.equal(m.line(SAMPLE.length), 4);
  for (const i of [0, emoji, SAMPLE.indexOf('b'), SAMPLE.indexOf('c'), SAMPLE.length]) {
    assert.deepEqual(m.lineCol(i), model.lineColumnAt(SAMPLE, i), 'model agrees at ' + i);
  }
});

test('bomLength: 3 only when the bytes have a BOM that the text does not keep', () => {
  const withBom = Buffer.from([0xef, 0xbb, 0xbf, 0x61]);
  assert.equal(bomLength(withBom, 'a'), 3);
  assert.equal(bomLength(withBom, '﻿a'), 0);
  assert.equal(bomLength(Buffer.from('a'), 'a'), 0);
});
