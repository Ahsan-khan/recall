'use strict';

// core/flows.js: workflows worked out from the analyzers' function lists, and the check against
// the hand-made "flows" of the sample repos (test/corpus/samples/*/expected.json).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildFlows, isTestFile } = require('../../src/core/flows');

// ---------------------------------------------------------------------------------------------
// Small builders

let n = 0;
function call(file, line, extra = {}) {
  return { id: 'c' + (++n), file, line, column: extra.column || 5, name: extra.name || 'Call ' + n, api: { id: extra.api || 'acme.chat', kind: extra.kind || 'sdk' }, ...(extra.via ? { via: extra.via } : {}) };
}
function fn(file, qualname, line, endLine, calls = [], extra = {}) {
  const name = qualname.split('.').pop();
  return { id: file + '#' + qualname, file, name, qualname, line, endLine, calls, ...extra };
}
function site(line, calleeId = null, extra = {}) {
  return { calleeId, calleeName: calleeId ? calleeId.split('#')[1] : 'x', line, column: extra.column || 5, ...(extra.branch ? { branch: extra.branch } : {}) };
}
const locs = (res, calls) => res.flows.map((f) => [f.entry.function, f.steps.map((s) => {
  const c = calls.find((x) => x.id === s.callIds[0]);
  return c.file + ':' + c.line;
})]);

// ---------------------------------------------------------------------------------------------

test('test files', () => {
  for (const f of ['tests/a.py', 'pkg/test/b.py', 'src/__tests__/c.js', 'spec/d.ts', 'a.test.ts', 'b.spec.js', 'test_x.py', 'pkg/x_test.py']) assert.equal(isTestFile(f), true, f);
  for (const f of ['src/app.py', 'testing/a.py', 'latest.py', 'contest.js', 'src/tester.py']) assert.equal(isTestFile(f), false, f);
});

test('no function lists: no workflows, every call standalone or a test call', () => {
  const calls = [call('app.py', 3), call('app.py', 9), call('tests/test_app.py', 4)];
  const res = buildFlows({ calls }, undefined);
  assert.deepEqual(res.flows, []);
  assert.deepEqual(res.standalone, [calls[0].id, calls[1].id]);
  assert.deepEqual(res.testCalls, [calls[2].id]);
});

test('a function calling two step functions is a workflow, in its source order, with plain names', () => {
  const calls = [call('steps.py', 3), call('steps.py', 8), call('other.py', 2)];
  const functions = [
    fn('steps.py', 'draft_report', 1, 4, [site(3)]),
    fn('steps.py', 'check_report', 6, 9, [site(8)]),
    fn('flow.py', 'runReport', 1, 6, [site(4, 'steps.py#check_report'), site(2, 'steps.py#draft_report'), site(3, null)]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.equal(res.flows.length, 1);
  const flow = res.flows[0];
  assert.equal(flow.name, 'Run report');
  assert.deepEqual(flow.entry, { file: 'flow.py', function: 'runReport', line: 1 });
  assert.equal(flow.source, 'calls');
  assert.deepEqual(flow.steps.map((s) => [s.name, s.function, s.file, s.line, s.callIds]), [
    ['Draft report', 'draft_report', 'steps.py', 3, [calls[0].id]],
    ['Check report', 'check_report', 'steps.py', 8, [calls[1].id]],
  ]);
  assert.deepEqual(res.standalone, [calls[2].id]);
});

test('the lowest workflow wins: main() calling two workflows does not merge them', () => {
  const calls = [call('a.py', 2), call('a.py', 5), call('b.py', 2), call('b.py', 5)];
  const functions = [
    fn('a.py', 'a1', 1, 3, [site(2)]), fn('a.py', 'a2', 4, 6, [site(5)]),
    fn('b.py', 'b1', 1, 3, [site(2)]), fn('b.py', 'b2', 4, 6, [site(5)]),
    fn('a.py', 'flow_a', 7, 9, [site(8, 'a.py#a1'), site(9, 'a.py#a2')]),
    fn('b.py', 'flow_b', 7, 9, [site(8, 'b.py#b1'), site(9, 'b.py#b2')]),
    fn('main.py', 'main', 1, 3, [site(2, 'a.py#flow_a'), site(3, 'b.py#flow_b')]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.deepEqual(locs(res, calls), [['flow_a', ['a.py:2', 'a.py:5']], ['flow_b', ['b.py:2', 'b.py:5']]]);
  assert.deepEqual(res.standalone, []);
});

test('a step reached through one helper that makes no AI call counts; through two it does not', () => {
  const calls = [call('s.py', 2), call('s.py', 5), call('s.py', 8)];
  const functions = [
    fn('s.py', 'one', 1, 3, [site(2)]), fn('s.py', 'two', 4, 6, [site(5)]), fn('s.py', 'three', 7, 9, [site(8)]),
    fn('s.py', 'helper', 10, 11, [site(11, 's.py#two')]),
    fn('s.py', 'deep', 12, 13, [site(13, 's.py#deeper')]), fn('s.py', 'deeper', 14, 15, [site(15, 's.py#three')]),
    fn('s.py', 'run', 16, 20, [site(17, 's.py#one'), site(18, 's.py#helper'), site(19, 's.py#deep')]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.deepEqual(locs(res, calls), [['run', ['s.py:2', 's.py:5']]]);
  assert.deepEqual(res.standalone, [calls[2].id]);
});

test('AI calls directly in the function are steps of their own; a wrapper call site is one step with its wrapper', () => {
  const calls = [
    call('w.py', 3, { via: [{ file: 'llm.py', line: 9, function: 'summarize_text' }] }),
    call('w.py', 4, { name: 'Run (2)' }),
    call('lib.py', 2, { kind: 'framework', name: 'Lib prompt' }),
  ];
  const functions = [
    fn('lib.py', 'summarize_text', 4, 6, [], { promptRefs: [{ file: 'lib.py', line: 2, column: 5, refLine: 5, refColumn: 9 }] }),
    fn('w.py', 'run', 1, 6, [site(3, 'lib.py#summarize_text'), site(4)]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.equal(res.flows.length, 1);
  assert.deepEqual(res.flows[0].steps.map((s) => [s.name, s.function, s.callIds]), [
    ['Summarize text', 'summarize_text', [calls[0].id, calls[2].id]],
    ['Run (2)', 'run', [calls[1].id]],
  ]);
});

test('alternatives (if / else arms, a return before the next call) are no order', () => {
  const calls = [call('r.py', 2), call('r.py', 5)];
  const base = [fn('r.py', 'a', 1, 3, [site(2)]), fn('r.py', 'b', 4, 6, [site(5)])];
  const ifElse = [...base, fn('r.py', 'route', 7, 11, [site(8, 'r.py#a', { branch: ['100:0'] }), site(10, 'r.py#b', { branch: ['100:1'] })])];
  assert.deepEqual(buildFlows({ calls }, ifElse).flows, []);
  const early = [...base, fn('r.py', 'route', 7, 11, [site(8, 'r.py#a', { branch: ['100:0'] }), site(10, 'r.py#b', { branch: ['100:after:0'] })])];
  assert.deepEqual(buildFlows({ calls }, early).flows, []);
  const sequential = [...base, fn('r.py', 'route', 7, 11, [site(8, 'r.py#a', { branch: ['100:0'] }), site(10, 'r.py#b', { branch: ['100:after:1'] })])];
  assert.equal(buildFlows({ calls }, sequential).flows.length, 1);
});

test('a router helper that leads to two step functions is left out of its caller', () => {
  const calls = [call('r.py', 2), call('r.py', 5), call('r.py', 20)];
  const functions = [
    fn('r.py', 'a', 1, 3, [site(2)]), fn('r.py', 'b', 4, 6, [site(5)]), fn('r.py', 'c', 19, 21, [site(20)]),
    fn('r.py', 'route', 7, 11, [site(8, 'r.py#a', { branch: ['100:0'] }), site(10, 'r.py#b', { branch: ['100:1'] })]),
    fn('r.py', 'main', 12, 15, [site(13, 'r.py#route'), site(14, 'r.py#c')]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.deepEqual(res.flows, []);
  assert.equal(res.standalone.length, 3);
});

test('each AI call is in at most one workflow', () => {
  const calls = [call('s.py', 2), call('s.py', 5), call('s.py', 8)];
  const functions = [
    fn('s.py', 'one', 1, 3, [site(2)]), fn('s.py', 'two', 4, 6, [site(5)]), fn('s.py', 'three', 7, 9, [site(8)]),
    fn('s.py', 'first', 10, 12, [site(11, 's.py#one'), site(12, 's.py#two')]),
    fn('s.py', 'second', 13, 15, [site(14, 's.py#two'), site(15, 's.py#three')]),
  ];
  const res = buildFlows({ calls }, functions);
  const all = res.flows.flatMap((f) => f.steps.flatMap((s) => s.callIds));
  assert.equal(new Set(all).size, all.length);
  assert.equal(res.flows.length, 1);
  assert.deepEqual(res.standalone, [calls[2].id]);
});

test('a framework order defines the steps; a builder with one caller starts at that caller', () => {
  const calls = [
    call('crew.py', 4, { api: 'crewai.Agent', kind: 'framework' }), call('crew.py', 6, { api: 'crewai.Task', kind: 'framework' }),
    call('crew.py', 8, { api: 'crewai.Task', kind: 'framework' }),
  ];
  const order = { kind: 'crewai', builder: true, steps: [
    { calleeId: null, name: 'write_brief', line: 8, callAt: [{ file: 'crew.py', line: 8, column: 5 }, { file: 'crew.py', line: 4, column: 5 }] },
    { calleeId: null, name: 'scout', line: 6, callAt: [{ file: 'crew.py', line: 6, column: 5 }] },
  ] };
  const functions = [
    fn('crew.py', 'build_crew', 1, 10, [site(4), site(6), site(8)], { frameworkOrder: [order] }),
    fn('crew.py', 'run_scan', 12, 14, [site(13, 'crew.py#build_crew'), site(13, null, { column: 9 })]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.equal(res.flows.length, 1);
  const flow = res.flows[0];
  assert.equal(flow.source, 'crewai');
  assert.equal(flow.name, 'Run scan');
  assert.deepEqual(flow.entry, { file: 'crew.py', function: 'run_scan', line: 12 });
  assert.deepEqual(flow.steps.map((s) => [s.name, s.line, s.callIds.length]), [['Write brief', 8, 2], ['Scout', 6, 1]]);
  assert.equal(flow.builder, undefined);
  assert.deepEqual(res.standalone, []);
});

test('crew members made in a function without a crew order are never steps', () => {
  const calls = [call('crew.py', 4, { api: 'crewai.Agent', kind: 'framework' }), call('crew.py', 6, { api: 'crewai.Task', kind: 'framework' })];
  const res = buildFlows({ calls }, [fn('crew.py', 'build', 1, 8, [site(4), site(6)])]);
  assert.deepEqual(res.flows, []);
  assert.equal(res.standalone.length, 2);
});

test('the same wrapper called three times is three steps, numbered in the order they run', () => {
  const via = [{ file: 'ai.ts', line: 3, function: 'runStep' }];
  const calls = [call('flow.ts', 2, { via }), call('flow.ts', 3, { via }), call('flow.ts', 4, { via })];
  const functions = [
    fn('ai.ts', 'runStep', 1, 5, [site(3)]),
    fn('flow.ts', 'runSequence', 1, 5, [site(2, 'ai.ts#runStep'), site(3, 'ai.ts#runStep'), site(4, 'ai.ts#runStep')]),
  ];
  const res = buildFlows({ calls }, functions);
  assert.deepEqual(locs(res, calls), [['runSequence', ['flow.ts:2', 'flow.ts:3', 'flow.ts:4']]]);
  assert.deepEqual(res.flows[0].steps.map((s) => s.name), ['Run step', 'Run step (2)', 'Run step (3)']);
  assert.deepEqual(res.standalone, []);
});

test('functions in test files are never workflows', () => {
  const calls = [call('tests/test_a.py', 2), call('tests/test_a.py', 3)];
  const res = buildFlows({ calls }, [fn('tests/test_a.py', 'test_it', 1, 4, [site(2), site(3)])]);
  assert.deepEqual(res.flows, []);
  assert.deepEqual(res.standalone, []);
  assert.deepEqual(res.testCalls, calls.map((c) => c.id));
});

// ---------------------------------------------------------------------------------------------
// The Python sample repos: inferred workflows against the hand-made ones

const SAMPLES = path.join(__dirname, '..', 'corpus', 'samples');

/**
 * Compares a scan's flows with a sample's hand-made flows: a pair matches when their steps' call
 * locations (file:line of each step's first AI call) are equal and in the same order.
 */
function matchFlows(inventory, expected) {
  const byId = new Map(inventory.calls.map((c) => [c.id, c]));
  const key = (steps) => steps.map((s) => s.file + ':' + s.line).join(' > ');
  const inferred = inventory.flows.map((f) => ({ f, key: key(f.steps.map((s) => byId.get(s.callIds[0]))) }));
  const matched = [];
  const missed = [];
  for (const e of expected) {
    const k = key(e.steps);
    const hit = inferred.find((i) => i.key === k);
    if (hit) matched.push({ expected: e, inferred: hit.f });
    else missed.push(e.name + ' (' + k + ')');
  }
  const extra = inferred.filter((i) => !expected.some((e) => key(e.steps) === i.key)).map((i) => i.f.name + ' (' + i.key + ')');
  return { matched, missed, extra };
}

for (const sample of ['helpdesk-ai', 'research-agents']) {
  test(`sample ${sample}: every hand-made workflow is inferred, and nothing more`, async () => {
    const { scanProject } = require('../../src/core');
    const expected = JSON.parse(fs.readFileSync(path.join(SAMPLES, sample, 'expected.json'), 'utf8'));
    const inventory = await scanProject(path.join(SAMPLES, sample));
    const r = matchFlows(inventory, expected.flows);
    assert.deepEqual(r.missed, [], 'missed workflows');
    assert.deepEqual(r.extra, [], 'workflows the key does not have');
    assert.equal(r.matched.length, expected.flows.length);
    // the entry is the same function too (names may differ: ours are the humanized function names)
    for (const m of r.matched) assert.deepEqual(m.inferred.entry, m.expected.entry, m.expected.name);
    // the hand-made standalone prompts are standalone, and the test files' calls are test calls
    const at = new Map(inventory.calls.map((c) => [c.id, c.file + ':' + c.line]));
    const standalone = new Set(inventory.standalone.map((id) => at.get(id)));
    for (const s of expected.standalone) assert.ok(standalone.has(s.file + ':' + s.line), s.name);
    assert.deepEqual(inventory.testCalls.map((id) => at.get(id)), inventory.calls.filter((c) => isTestFile(c.file)).map((c) => at.get(c.id)));
  });
}

// The JS sample repos. Two hand-made flows describe what happens while the app runs, not an order
// the code fixes, so they are known misses (notes/samples.md): the meal planner's second prompt
// runs only when the model calls a tool, and the live call's later events are set off by server
// events and timers. Their prompts must stay standalone or in a workflow whose order the code does fix.
const JS_SAMPLES = {
  'recipe-studio': { missed: ['Meal planner chat'], extra: [] },
  'sales-copilot': { missed: [], extra: [] },
  'voice-concierge': { missed: ['Live call'], extra: ['On open', 'Handle function call'] },
};
for (const [sample, known] of Object.entries(JS_SAMPLES)) {
  test(`sample ${sample}: the hand-made workflows the code fixes are inferred; the known misses are not guessed`, async () => {
    const { scanProject } = require('../../src/core');
    const expected = JSON.parse(fs.readFileSync(path.join(SAMPLES, sample, 'expected.json'), 'utf8'));
    const inventory = await scanProject(path.join(SAMPLES, sample));
    const r = matchFlows(inventory, expected.flows);
    assert.deepEqual(r.missed.map((m) => m.replace(/ \(.*$/, '')), known.missed, 'missed workflows');
    assert.deepEqual(r.extra.map((m) => m.replace(/ \(.*$/, '')), known.extra, 'workflows the key does not have');
    for (const m of r.matched) assert.deepEqual(m.inferred.entry, m.expected.entry, m.expected.name);
    const at = new Map(inventory.calls.map((c) => [c.id, c.file + ':' + c.line]));
    const standalone = new Set(inventory.standalone.map((id) => at.get(id)));
    for (const s of expected.standalone) assert.ok(standalone.has(s.file + ':' + s.line), s.name);
  });
}
