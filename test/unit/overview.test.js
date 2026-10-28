'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/renderer/mapmodel');

function call(id, name, extra = {}) {
  return { id, name, file: 'src/synthetic.mjs', line: 1, api: { provider: 'synthetic' },
    enclosing: { kind: 'function', qualname: name, name },
    prompt: { status: 'complete', parts: [{ role: 'system', segments: [{ type: 'text', value: `Synthetic instruction for ${name}.` }] }] }, ...extra };
}

test('overview is organized by code-established jobs and sequences, not source files', () => {
  const calls = [call('one', 'Understand request'), call('two', 'Write reply'), call('three', 'Describe photo')];
  const inventory = { calls, flows: [{ id: 'reply-flow', name: 'Answer a customer', steps: [
    { name: 'Understand request', callIds: ['one'] }, { name: 'Write reply', callIds: ['two'] },
  ] }], standalone: ['three'] };
  const before = structuredClone(inventory);
  const overview = M.buildModel(inventory).overview;
  assert.equal(overview.jobs.length, 2);
  assert.equal(overview.requestCount, 3);
  assert.deepEqual(overview.sequences[0].steps.map((s) => s.callIds), [['one'], ['two']]);
  assert.equal(overview.requests[0].name, 'Describe photo');
  assert.equal(overview.requests[0].steps.length, 0, 'sharing a file does not establish an order');
  assert.equal(overview.requests[0].excerpt, 'Synthetic instruction for Describe photo.');
  assert.deepEqual(inventory, before);
});

test('request variants in one function form one job with no invented sequence', () => {
  const calls = [call('one', 'Choose reply'), call('two', 'Choose reply')];
  const overview = M.buildModel({ calls, standalone: ['one', 'two'] }).overview;
  assert.equal(overview.jobs.length, 1);
  assert.deepEqual(overview.requests[0].callIds, ['one', 'two']);
  assert.equal(overview.sequences.length, 0);
});

test('definitions, tests, and unknown request bodies do not masquerade as confirmed jobs', () => {
  const unknown = call('unknown', 'Unknown request', { prompt: { status: 'unresolved', parts: [{ role: '*', segments: [{ type: 'dynamic', expr: 'payload', reason: 'runtime' }] }] } });
  const fixture = call('test', 'Test request', { file: 'test/synthetic.test.mjs' });
  const definition = call('definition', 'Unused prompt', { sourceOnly: true });
  const overview = M.buildModel({ calls: [unknown, fixture], templates: [definition], testCalls: ['test'] }).overview;
  assert.equal(overview.jobs.length, 0);
  assert.equal(overview.requestCount, 0);
  assert.deepEqual(overview.definitions.map((it) => it.id), ['definition']);
  assert.equal(overview.reviewCount, 1);
});

test('shared prompt text is a separate relationship and never creates flow arrows', () => {
  const one = call('one', 'First job');
  const two = call('two', 'Second job');
  one.prompt.parts[0].segments[0].sharedBy = ['two'];
  two.prompt.parts[0].segments[0].sharedBy = ['one'];
  const overview = M.buildModel({ calls: [one, two] }).overview;
  assert.equal(overview.sequences.length, 0);
  assert.deepEqual(overview.requests[0].sharedWith, [overview.requests[1].id]);
  assert.deepEqual(overview.requests[1].sharedWith, [overview.requests[0].id]);
});
