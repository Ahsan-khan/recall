'use strict';
// Unit tests for the workflow map's model (src/renderer/mapmodel.js): grouping into workflows,
// Standalone, Other prompts and In tests; node states; tooltips; the stats line; and the
// git-style hunks of Review diff. No DOM, no Electron.
// Run: node --test src/renderer/fixtures/map.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const RENDERER = path.join(__dirname, '..');
const M = require(path.join(RENDERER, 'mapmodel.js'));
const L = require(path.join(RENDERER, 'logic.js'));
const sample = require('./sample-inventory.js');
const project = require('./sample-project.js');
const { linesWithBytes } = require('./fake-rc.js');
const { withFlows } = require('./sample-flows.js');

const clone = (v) => JSON.parse(JSON.stringify(v));
const byName = (inv, name) => inv.calls.find((c) => c.name === name);
const names = (g) => g.steps.map((s) => s.name);

test('source templates stay separate from AI calls and remain reachable without workflows', () => {
  const template = { ...clone(sample.calls[0]), id: 'source-template', sourceOnly: true, name: 'Default system prompt' };
  const m = M.buildModel({ calls: [], templates: [template], issues: [], flows: [], standalone: [], testCalls: [] });
  assert.deepEqual(m.groups.map((g) => g.name), ['Source templates']);
  assert.equal(m.byId.get(template.id).call.sourceOnly, true);
  assert.equal(M.statsOf(m).prompts, 0, 'a definition does not inflate the AI call count');
  assert.equal(M.statsOf(m).fresh, 0, 'a source template is not waiting for runtime verification');
});

test('test files follow the contract’s rule', () => {
  for (const f of ['tests/a.py', 'src/test/b.js', 'web/__tests__/c.ts', 'spec/d.rb', 'a/b.test.ts', 'a/b.spec.js', 'pkg/test_x.py', 'pkg/x_test.py']) assert.equal(M.isTestFile(f), true, f);
  for (const f of ['src/testing/a.py', 'contest.py', 'latest/b.js', 'src/attest.ts', 'a/testdata.py', 'my_tests.py']) assert.equal(M.isTestFile(f), false, f);
});

test('workflows keep the core’s order; each call sits in one place; the rest is Standalone', () => {
  const inv = withFlows(clone(sample));
  const m = M.buildModel(inv);
  assert.deepEqual(m.groups.map((g) => g.name), ['Handle ticket', 'Notes crew', 'Standalone', 'Other prompts']);
  assert.deepEqual(names(m.flows[0]), ['Triage ticket', 'Extract fields', 'Write reply', 'Score answer']);
  assert.deepEqual(m.flows[0].steps.map((s) => [s.no, s.count]), [[1, 4], [2, 4], [3, 4], [4, 4]]);
  assert.equal(m.flows[1].source, 'crewai');
  const callItems = m.items.filter((it) => it.kind === 'call');
  assert.equal(callItems.length, inv.calls.length, 'every call once');
  assert.equal(new Set(callItems.map((it) => it.id)).size, inv.calls.length, 'no call twice');
  assert.equal(m.groups[2].steps.length, inv.standalone.length);
  assert.ok(m.hasFlows);
});

test('a call listed twice stays in its first workflow; unknown ids and empty steps drop out', () => {
  const inv = withFlows(clone(sample));
  const extract = byName(inv, 'Extract fields').id;
  inv.flows.push({ id: 'x#y', name: 'Again', source: 'calls', entry: { file: 'x.py', function: 'y', line: 1 },
    steps: [{ name: 'Extract', function: 'extract_fields', file: 'support/extract.py', line: 10, callIds: [extract] }, { name: 'Ghost', function: 'g', file: 'x.py', line: 2, callIds: ['nope'] }] });
  const m = M.buildModel(inv);
  assert.deepEqual(m.flows.map((g) => g.name), ['Handle ticket', 'Notes crew'], 'a workflow left with no steps is not shown');
  assert.equal(m.byId.get(extract).group.name, 'Handle ticket');
});

test('a step with two calls is one node with two versions', () => {
  const inv = withFlows(clone(sample));
  const reply = byName(inv, 'Write reply').id;
  const score = byName(inv, 'Score answer').id;
  inv.flows[0].steps = inv.flows[0].steps.filter((s) => !s.callIds.includes(score));
  inv.flows[0].steps.find((s) => s.callIds.includes(reply)).callIds.push(score);
  const m = M.buildModel(inv);
  const step = m.flows[0].steps[2];
  assert.equal(step.items.length, 2);
  assert.deepEqual(step.items.map((it) => it.version), [0, 1]);
  assert.equal(M.stepState(step), 'look', 'the worse state shows');
  assert.equal(step.count, 3);
});

test('without flows from the core, every prompt is an Other prompt, by file; test files go to In tests', () => {
  const inv = clone(sample);
  const tagged = byName(inv, 'Tag ticket');
  tagged.file = 'tests/test_tags.py';
  const m = M.buildModel(inv);
  assert.equal(m.flows.length, 0);
  assert.equal(m.hasFlows, false);
  const other = m.groups.find((g) => g.kind === 'other');
  const files = other.files.map((f) => f.file);
  assert.deepEqual(files, files.slice().sort(), 'files in order');
  assert.ok(files.includes('support/extract.py'));
  const tests = m.groups.find((g) => g.kind === 'tests');
  assert.deepEqual(tests.steps.map((s) => s.items[0].id), [tagged.id]);
  for (const f of other.files) for (let i = 1; i < f.steps.length; i++) assert.ok(f.steps[i - 1].line <= f.steps[i].line, 'lines in order');
});

test('inventory.testCalls decides In tests when the core gives it', () => {
  const inv = withFlows(clone(sample));
  const tag = byName(inv, 'Tag ticket').id;
  inv.standalone = inv.standalone.filter((id) => id !== tag);
  inv.testCalls = [tag];
  const m = M.buildModel(inv);
  assert.equal(m.byId.get(tag).group.kind, 'tests');
});

test('places the scanner couldn’t read are couldn’t-read nodes; reader-extra is not one', () => {
  const inv = withFlows(clone(sample));
  inv.issues.push({ file: 'support/extract.py', line: 10, kind: 'reader-extra', message: 'Claude didn’t list it', callId: byName(inv, 'Extract fields').id });
  const m = M.buildModel(inv);
  const issues = m.items.filter((it) => it.kind === 'issue');
  assert.deepEqual(issues.map((it) => [it.file, it.issue.kind]), [['support/legacy.py', 'possible-call'], ['web/src/lib/gateway.ts', 'reader-missed'], ['workers/qa_program.py', 'unsupported']]);
  assert.ok(issues.every((it) => M.itemState(it) === 'bad'));
  assert.equal(issues[0].name, 'A possible AI call');
});

test('node states come from the real verification and the scanner’s reading', () => {
  const mk = (state, status) => ({ verification: { state }, prompt: { status, parts: [] } });
  assert.equal(M.callState(mk('verified', 'complete')), 'ok');
  assert.equal(M.callState(mk('verified', 'unresolved')), 'bad');
  assert.equal(M.callState(mk('mismatch', 'partial')), 'look');
  assert.equal(M.callState(mk('pending', 'complete')), 'pending');
  assert.equal(M.callState(mk('error', 'complete')), 'error');
  assert.equal(M.callState(mk('unchecked', 'complete')), 'new');
  assert.equal(M.callState({ prompt: { status: 'complete', parts: [] } }), 'new');
  const m = M.buildModel(withFlows(clone(sample)));
  const s = M.statsOf(m);
  assert.deepEqual([s.prompts, s.workflows, s.look, s.bad], [16, 2, 2, 4]);
  assert.equal(s.ok + s.look + s.bad + s.fresh + s.pending, m.items.length);
});

test('tooltips start with the prompt’s first sentence; values show as {expr}', () => {
  assert.equal(M.firstLine(byName(sample, 'Extract fields')), 'You are the support assistant for Acme Helpdesk.');
  assert.equal(M.firstLine(byName(sample, 'Escalation note')), null);
  const long = { prompt: { parts: [{ role: 'user', segments: [{ type: 'placeholder', expr: 'name' }, { type: 'text', value: ' ' + 'word '.repeat(40) }] }] } };
  const line = M.firstLine(long);
  assert.ok(line.startsWith('{name} word'));
  assert.ok(Array.from(line).length <= 96 && line.endsWith('…'));
});

test('shares link prompts that use the same text both ways', () => {
  const m = M.buildModel(withFlows(clone(sample)));
  const a = byName(sample, 'Extract fields').id;
  const b = byName(sample, 'Write reply').id;
  assert.ok(m.shares.get(a).has(b));
  assert.ok(m.shares.get(b).has(a));
  assert.ok(!m.shares.get(a).has(a));
});

test('section labels are short and plain', () => {
  assert.deepEqual(['system', 'user', 'assistant', 'human', 'instructions', 'expected_output', 'backstory'].map((role) => M.sectionLabel({ role })),
    ['System', 'User', 'Assistant', 'User', 'Instructions', 'Expected output', 'Backstory']);
  assert.equal(M.sectionLabel({ role: '*', slot: 'messages' }), 'Messages');
});

test('workflow order is described by how the core found it', () => {
  assert.equal(M.orderWords({ source: 'calls', entry: { function: 'run_report' } }), 'In the order run_report() calls them');
  assert.equal(M.orderWords({ source: 'langgraph', entry: { function: 'build' } }), 'In the order of the LangGraph edges in build()');
  assert.equal(M.orderWords({ source: 'crewai', entry: { function: 'run' } }), 'In the order of the Crew’s tasks in run()');
});

/**
 * A logic.makeView of lines a..z of a sample file, as rc.readSource gives them.
 * @param {string} rel
 * @param {number} a
 * @param {number} z
 * @returns {object}
 */
function viewOf(rel, a, z) {
  const res = linesWithBytes(project.bytesOf(rel), a, z);
  return L.makeView(res, null);
}

test('Review diff: the exact before and after lines, with old and new numbers and an @@ header', () => {
  const extract = byName(sample, 'Extract fields');
  const seg = extract.prompt.parts[0].segments[2];
  const edit = { source: seg.source, value: seg.value + 'Be brief. ', original: seg.value };
  const r = M.regionFor([edit]);
  assert.deepEqual(r, { startLine: seg.source.line - 3, endLine: seg.source.endLine + 3 });
  const view = viewOf('support/prompts.py', r.startLine, r.endLine);
  const d = M.regionDiff(view, [edit]);
  assert.equal(d.fallbacks.length, 0);
  const hunks = M.hunksOf(d.rows, 3);
  assert.equal(hunks.length, 1);
  const h = hunks[0];
  assert.deepEqual([h.oldStart, h.oldLines, h.newStart, h.newLines], [r.startLine, 7, r.startLine, 7]);
  const del = h.rows.find((x) => x.type === 'del');
  const add = h.rows.find((x) => x.type === 'add');
  assert.equal(del.text, '    "Return JSON with the keys order_id, product and problem. "');
  assert.equal(add.text, '    "Return JSON with the keys order_id, product and problem. Be brief. "');
  assert.equal(del.oldLine, seg.source.line);
  assert.equal(add.newLine, seg.source.line);
  assert.deepEqual(add.runs.filter((x) => x.changed).map((x) => x.text.trim()), ['Be brief.']);
});

test('hunks: separate changes get separate @@ headers; added lines move the new numbers', () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
  const after = before.slice();
  after.splice(2, 0, 'new A');
  after[15] = 'changed';
  const hunks = M.hunksOf(L.lineDiff(before, after, 1), 3);
  assert.equal(hunks.length, 2);
  assert.deepEqual([hunks[0].oldStart, hunks[0].oldLines, hunks[0].newStart, hunks[0].newLines], [1, 5, 1, 6]);
  assert.deepEqual([hunks[1].oldStart, hunks[1].oldLines, hunks[1].newStart, hunks[1].newLines], [12, 7, 13, 7]);
  const onlyAdd = M.hunksOf(L.lineDiff(['a', 'b'], ['a', 'b', 'c'], 1), 0);
  assert.deepEqual([onlyAdd[0].oldStart, onlyAdd[0].oldLines, onlyAdd[0].newStart, onlyAdd[0].newLines], [2, 0, 3, 1]);
});

test('a piece the preview can’t mirror exactly is shown as new text, never as a guessed diff', () => {
  const extract = byName(sample, 'Extract fields');
  const seg = extract.prompt.parts[0].segments[2];
  const source = clone(seg.source);
  source.literal.transforms = ['dedent'];
  const view = viewOf('support/prompts.py', 5, 14);
  const d = M.regionDiff(view, [{ source, value: 'x', original: seg.value }]);
  assert.equal(d.rows.length, 0);
  assert.equal(d.fallbacks.length, 1);
  const moved = clone(seg.source);
  moved.line += 1;
  moved.endLine += 1;
  const e = M.regionDiff(view, [{ source: moved, value: 'x', original: seg.value }]);
  assert.equal(e.fallbacks.length, 1, 'a ref that doesn’t line up with the file is not previewed');
});

test('the board: STEP columns follow the longest workflow; provider marks have keys', () => {
  const m = M.buildModel(withFlows(clone(sample)));
  assert.equal(M.boardColumns(m), 4);
  assert.equal(M.boardColumns(M.buildModel(clone(sample))), 1, 'no workflows: one column for the wrapped lanes');
  assert.deepEqual(['openai', 'anthropic', 'gemini', 'langchain', 'llamaindex', 'llama_index', 'crewai', 'litellm', 'ai-sdk', 'mistral', ''].map(M.providerKey),
    ['openai', 'anthropic', 'gemini', 'langchain', 'llamaindex', 'llamaindex', 'crewai', 'litellm', 'other', 'other', 'other']);
  assert.equal(M.providerKey(M.providerShort({ api: { provider: 'google' } })), 'gemini');
});

test('the board keys: Left/Right stay in the lane, Up/Down go to the nearest card in the next lane with cards', () => {
  const row = (y, n, x0 = 0) => Array.from({ length: n }, (_, i) => ({ x: x0 + i * 220, y }));
  const lanes = [row(0, 4), row(100, 2), [], [...row(200, 3), ...row(280, 3)]];
  assert.deepEqual(M.boardMove(lanes, 0, 1, 'ArrowRight'), { lane: 0, card: 2 });
  assert.deepEqual(M.boardMove(lanes, 0, 3, 'ArrowRight'), { lane: 0, card: 3 }, 'stops at the end');
  assert.deepEqual(M.boardMove(lanes, 0, 0, 'ArrowLeft'), { lane: 0, card: 0 }, 'stops at the start');
  assert.deepEqual(M.boardMove(lanes, 0, 3, 'ArrowDown'), { lane: 1, card: 1 }, 'nearest card below');
  assert.deepEqual(M.boardMove(lanes, 1, 1, 'ArrowDown'), { lane: 3, card: 1 }, 'skips a lane with no cards; the nearest row');
  assert.deepEqual(M.boardMove(lanes, 3, 4, 'ArrowUp'), { lane: 1, card: 1 });
  assert.deepEqual(M.boardMove(lanes, 0, 2, 'ArrowUp'), { lane: 0, card: 2 }, 'nothing above');
  assert.deepEqual(M.boardMove(lanes, 3, 0, 'ArrowDown'), { lane: 3, card: 0 }, 'nothing below');
});
