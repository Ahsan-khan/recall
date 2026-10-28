'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/renderer/mapmodel');
const L = require('../../src/renderer/logic');

function candidate(id, extra = {}) {
  return { id, file: 'src/synthetic.mjs', line: 3, name: 'Make a paper kite', api: { provider: 'novel-model' },
    prompt: { status: 'unresolved', parts: [{ role: '*', segments: [{ type: 'dynamic', expr: 'build()', reason: 'runtime value' }] }] },
    analysis: { discovery: { title: 'Claude title', summary: 'Explains a synthetic craft.', confidence: 'possible', sourceChecked: false } }, ...extra };
}

test('possible Claude discoveries remain visible without recovered text and stay out of confirmed jobs', () => {
  const first = candidate('possible');
  const second = candidate('empty', { prompt: { status: 'unresolved', parts: [] } });
  const inv = { calls: [first, second], standalone: ['possible', 'empty'] };
  const before = structuredClone(inv);
  const model = M.buildModel(inv);
  assert.deepEqual(model.promptItems.map((it) => it.id), ['possible', 'empty']);
  assert.deepEqual(model.overview.possible.map((it) => it.id), ['possible', 'empty']);
  assert.equal(model.overview.jobs.length, 0);
  assert.equal(model.detailItems.length, 0);
  assert.deepEqual(inv, before);
});

test('grounded Claude summary is separate from exact excerpt and original variant titles win', () => {
  const call = candidate('grounded', { name: 'Generate image: synthetic kite', prompt: { status: 'complete', parts: [{ role: 'prompt', segments: [{ type: 'text', value: 'Exact synthetic model input.' }] }] },
    analysis: { conditions: [{ expr: 'flag', value: true }], discovery: { title: 'Broad image title', summary: 'Describe a synthetic craft.', confidence: 'likely', sourceChecked: true } } });
  const model = M.buildModel({ calls: [call], standalone: [call.id] });
  assert.equal(model.byId.get(call.id).name, 'Generate image: synthetic kite');
  assert.equal(model.overview.jobs[0].summary, 'Describe a synthetic craft.');
  assert.equal(model.overview.jobs[0].excerpt, 'Exact synthetic model input.');
  assert.equal(model.overview.possible.length, 0);
  assert.equal(M.isPossibleDiscovery(call), false);
});

test('Claude-inferred edges remain possible links and never establish execution order', () => {
  const one = candidate('one');
  const two = candidate('two');
  const edge = { from: 'one', to: 'two', kind: 'ai-inferred', certainty: 'possible' };
  const model = M.buildModel({ calls: [one, two], connections: [edge] });
  assert.deepEqual(model.overview.connections, [edge]);
  assert.equal(model.overview.sequences.length, 0);
  assert.equal(model.overview.jobs.length, 0);
});

test('discovery source matching and classifier confidence are separate checks', () => {
  assert.equal(M.isPossibleDiscovery(candidate('a', { analysis: { discovery: { confidence: 'possible', sourceChecked: true } } })), true);
  assert.equal(M.isPossibleDiscovery(candidate('b', { analysis: { discovery: { confidence: 'likely', sourceChecked: false } } })), true);
  assert.equal(M.isPossibleDiscovery(candidate('c', { analysis: { discovery: { confidence: 'likely', sourceChecked: true } } })), false);
});

test('possible discoveries cannot lock independently editable source, while ordinary readonly uses still do', () => {
  const source = { file: 'src/synthetic.mjs', start: 10, end: 17, literal: { contentStart: 11, contentEnd: 16, transforms: [] } };
  const known = candidate('known', { analysis: undefined, prompt: { parts: [{ role: 'prompt', segments: [{ type: 'text', value: 'kite', editable: true, source }] }] } });
  const possible = candidate('possible', { prompt: { parts: [{ role: 'prompt', segments: [{ type: 'text', value: 'kite', editable: false, readonlyReason: 'Possible input', source }] }] } });
  const plainReadonly = candidate('readonly', { analysis: undefined, prompt: { parts: [{ role: 'prompt', segments: [{ type: 'text', value: 'KITE', editable: false, readonlyReason: 'An ordinary readonly transform', source }] }] } });
  assert.equal(L.lockedPieces([known, possible]).has(L.pieceKey(source)), true);
  assert.equal(L.lockedPieces(M.editLockRecords([known, possible])).has(L.pieceKey(source)), false);
  assert.equal(L.lockedPieces(M.editLockRecords([known, possible, plainReadonly])).get(L.pieceKey(source)), 'An ordinary readonly transform');
  assert.deepEqual(M.editLockRecords([possible]), []);
});

test('edit destination files follow literal sources across imports instead of the model call file', () => {
  const source = (file, start) => ({ file, start, end: start + 6, literal: { contentStart: start + 1, contentEnd: start + 5, transforms: [] } });
  const imported = source('instructions/synthetic_rules.mjs', 10);
  const helper = source('helpers/synthetic_suffix.mjs', 20);
  const locked = source('shared/readonly.mjs', 30);
  const call = candidate('linked', { file: 'app.mjs', analysis: undefined, prompt: { parts: [{ role: 'prompt', segments: [
    { type: 'text', value: 'kite', editable: true, source: imported },
    { type: 'placeholder', expr: 'userInput', source: { file: 'app.mjs' } },
    { type: 'text', value: 'blue', editable: true, source: helper },
    { type: 'text', value: 'fixed', editable: false, source: locked },
  ] }] } });
  assert.deepEqual(M.promptSourceFiles(call), { sourceFiles: ['instructions/synthetic_rules.mjs', 'helpers/synthetic_suffix.mjs', 'shared/readonly.mjs'], editableFiles: ['instructions/synthetic_rules.mjs', 'helpers/synthetic_suffix.mjs'] });
  assert.deepEqual(M.promptSourceFiles({ ...call, analysis: { discovery: { confidence: 'possible', sourceChecked: false } } }).editableFiles, []);
});

test('coverage counts and progress do not imply a complete Claude review when unavailable', () => {
  assert.deepEqual(M.discoveryCoverage({ discovery: { state: 'partial', totalFiles: 5, reviewedFiles: 2, totalChunks: 9, reviewedChunks: 3, cachedChunks: 1, message: 'Synthetic timeout', files: [{ file: 'src/a.mjs', state: 'partial' }] } }),
    { state: 'partial', totalFiles: 5, reviewedFiles: 2, totalChunks: 9, reviewedChunks: 3, cachedChunks: 1, contextLimited: false, message: 'Synthetic timeout', files: [{ file: 'src/a.mjs', state: 'partial' }] });
  assert.equal(M.discoveryCoverage({ discovery: { state: 'invented', totalFiles: -4 } }).state, 'unavailable');
  assert.equal(M.discoveryCoverage({ discovery: { totalFiles: '12' } }).totalFiles, 0);
  assert.equal(M.discoveryCoverage({}), null);
  assert.equal(M.discoveryCoverage({ discovery: { state: 'complete', contextLimited: true } }).contextLimited, true);
  assert.equal(L.progressText({ phase: 'discovering', done: 2, total: 9 }), 'Claude is finding prompts: 2 of 9 sections…');
  assert.equal(L.progressText({ phase: 'validating', done: 3, total: 7 }), 'Checking prompt sources: 3 of 7…');
});
