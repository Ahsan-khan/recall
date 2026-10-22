'use strict';

// test/run-corpus.js: the optional "textSources" check (SPEC 2 byte offsets). Each non-empty text
// segment's literal content range, in render order, must equal the expected list.

const test = require('node:test');
const assert = require('node:assert/strict');

const { compareCalls, textSourcesOf } = require('../run-corpus.js');

/**
 * A minimal actual CallSite whose prompt has the given segments in one part.
 * @param {object[]} segments
 * @returns {object}
 */
function callWith(segments) {
  return {
    file: 'a.py', line: 3, column: 1, api: { id: 'anthropic.messages.create' },
    prompt: { status: 'complete', parts: [{ role: 'system', slot: 'system', segments }] },
  };
}

const text = (value, contentStart, contentEnd) => ({
  type: 'text', value, editable: true,
  source: { file: 'a.py', start: contentStart - 1, end: contentEnd + 1, literal: { contentStart, contentEnd } },
});
const ph = (expr) => ({ type: 'placeholder', expr, label: expr, origin: 'fstring', source: { file: 'a.py', start: 0, end: 0 } });

test('textSources: equal ranges in render order pass; empty text segments are skipped', () => {
  const call = callWith([text('Hi ', 10, 13), ph('name'), text('', 19, 19), text('!', 19, 20)]);
  assert.deepEqual(textSourcesOf(call), [{ contentStart: 10, contentEnd: 13 }, { contentStart: 19, contentEnd: 20 }]);
  const expected = [{ line: 3, api: 'anthropic.messages.create', textSources: [{ contentStart: 10, contentEnd: 13 }, { contentStart: 19, contentEnd: 20 }] }];
  assert.deepEqual(compareCalls(expected, [call]), []);
});

test('textSources: a wrong offset, a missing range or a text without literal info is a problem', () => {
  const call = callWith([text('Hi ', 10, 13), text('!', 19, 20)]);
  const wrong = compareCalls([{ line: 3, api: 'anthropic.messages.create', textSources: [{ contentStart: 10, contentEnd: 14 }, { contentStart: 19, contentEnd: 20 }] }], [call]);
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /text byte ranges are \[10, 13\) \[19, 20\), expected \[10, 14\) \[19, 20\)/);
  const fewer = compareCalls([{ line: 3, api: 'anthropic.messages.create', textSources: [{ contentStart: 10, contentEnd: 13 }] }], [call]);
  assert.equal(fewer.length, 1);
  const noLiteral = callWith([{ type: 'text', value: 'x', editable: false, source: { file: 'a.py', start: 0, end: 1 } }]);
  const missing = compareCalls([{ line: 3, api: 'anthropic.messages.create', textSources: [{ contentStart: 0, contentEnd: 1 }] }], [noLiteral]);
  assert.match(missing[0], /\[null, null\)/);
});

test('textSources: absent from an expectation means no byte check', () => {
  const call = callWith([text('Hi', 1, 3)]);
  assert.deepEqual(compareCalls([{ line: 3, api: 'anthropic.messages.create' }], [call]), []);
});
