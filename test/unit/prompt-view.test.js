'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/renderer/mapmodel');
const { scanFiles } = require('../helpers/scan-temp');

const call = (id, file, segments, extra = {}) => ({
  id, file, line: 1, name: id, api: { provider: 'synthetic' },
  prompt: { parts: [{ role: 'user', segments }], status: 'complete' }, ...extra,
});
const text = (value) => [{ type: 'text', value }];
const visible = (m, view) => M.promptGroups(m, view).flatMap((g) => g.steps.flatMap((s) => s.items.map((it) => it.id)));

test('the prompt library isolates source messages and groups them by file', () => {
  const calls = [call('one', 'src/b.mjs', text('Synthetic user message.')),
    call('two', 'src/a.mjs', text('Synthetic assistant message.')),
    call('test', 'test/app.test.mjs', text('Synthetic test message.')),
    call('unknown-body', 'src/a.mjs', [], { prompt: { parts: [{ role: '*', segments: [{ type: 'dynamic', expr: 'payload', reason: 'runtime' }] }], status: 'unresolved' } })];
  const template = call('definition', 'src/prompts.mjs', text('Synthetic system instruction.'), { sourceOnly: true });
  const model = M.buildModel({ calls, templates: [template], issues: [{ kind: 'possible-call', file: 'src/helper.mjs', line: 9 }], flows: [], standalone: calls.map((c) => c.id) });
  assert.deepEqual(visible(model, 'all'), ['two', 'one', 'definition']);
  assert.deepEqual(M.promptGroups(model, 'all').map((g) => g.name), ['src/a.mjs', 'src/b.mjs', 'src/prompts.mjs']);
  assert.deepEqual(new Set(visible(model, 'details')), new Set(['test', 'unknown-body', 'issue:0']));
  assert.equal(model.byId.size, 6, 'details remain accessible; they are not deleted from the scan');
});

test('every known message role and runtime placeholder stays available', () => {
  for (const role of ['system', 'developer', 'user', 'assistant', 'tool']) {
    assert.equal(M.hasPromptText(call(role, 'app.js', text('Synthetic text.'), { prompt: { parts: [{ role, segments: text('Synthetic text.') }] } })), true);
  }
  assert.equal(M.hasPromptText(call('runtime', 'app.js', [{ type: 'placeholder', expr: 'history' }])), true);
});

test('the core test-call classification is respected even without a test filename', () => {
  const model = M.buildModel({ calls: [call('synthetic-test', 'examples/check.mjs', text('Synthetic fixture message.'))], testCalls: ['synthetic-test'] });
  assert.equal(model.promptItems.length, 0);
  assert.deepEqual(visible(model, 'details'), ['synthetic-test']);
  assert.equal(M.promptGroups(model, 'details')[0].kind, 'tests');
});

test('only source-established sequences become workflows; unrelated prompts stay grouped by file', async () => {
  const out = await scanFiles({ 'app.mjs': [
    'async function draft() { return fetch("http://localhost:11434/api/generate", { body: JSON.stringify({ prompt: "Draft a synthetic kite." }) }); }',
    'async function review() { return fetch("http://localhost:11434/api/generate", { body: JSON.stringify({ prompt: "Review the synthetic design." }) }); }',
    'export async function run() { await draft(); await review(); }',
    'export async function separate() { return fetch("http://localhost:11434/api/generate", { body: JSON.stringify({ prompt: "Describe a synthetic boat." }) }); }',
  ].join('\n') });
  const model = M.buildModel(out.inv);
  assert.equal(model.promptFlows.length, 1);
  assert.equal(model.promptFlows[0].steps.length, 2);
  assert.equal(new Set(visible(model, 'workflows')).size, 3);
  assert.equal(M.promptGroups(model, 'workflows').filter((g) => g.kind === 'file').length, 1);
});
