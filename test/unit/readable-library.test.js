'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/renderer/mapmodel');

test('library headings and search remain readable without changing source records', () => {
  const calls = [
    { id: 'kite', name: 'Describe a kite', file: 'src/image_writer.mjs', line: 3, api: { provider: 'synthetic' }, prompt: { parts: [{ role: 'user', segments: [{ type: 'text', value: 'Describe a blue paper kite.' }] }], status: 'complete' } },
    { id: 'boat', name: 'Describe a boat', file: 'src/image_writer.mjs', line: 9, api: { provider: 'synthetic' }, prompt: { parts: [{ role: 'user', segments: [{ type: 'text', value: 'Describe a red paper boat.' }] }], status: 'complete' } },
  ];
  const original = structuredClone(calls);
  const model = M.buildModel({ calls, standalone: calls.map((c) => c.id) });
  assert.deepEqual(M.libraryGroups(model).map((g) => g.name), ['Image writer']);
  assert.deepEqual(M.libraryGroups(model, 'red').flatMap((g) => g.items.map((it) => it.id)), ['boat']);
  assert.deepEqual(M.libraryGroups(model, 'missing'), []);
  assert.deepEqual(calls, original);
});

test('all message roles keep a distinct plain-language label', () => {
  assert.equal(M.readableSectionLabel({ role: 'system' }), 'Rules for the AI');
  assert.equal(M.readableSectionLabel({ role: 'developer' }), 'Additional instructions');
  assert.equal(M.readableSectionLabel({ role: 'user' }), 'Message sent to the AI');
  assert.equal(M.readableSectionLabel({ role: 'assistant' }), 'Earlier AI reply');
  assert.equal(M.readableSectionLabel({ role: 'tool' }), 'Information from a tool');
});
