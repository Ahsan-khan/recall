'use strict';

/**
 * The JS/TS analyzer's function list (the workflow contract): which functions are listed, their
 * ids and places, the calls in their bodies with resolved callees, branch arms, prompt references
 * and LangGraph orders. Ends with a workflow worked out by core/flows.js from these lists.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzeJs } = require('../../src/core/js');
const catalog = require('../../src/core/catalog');

const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;

/**
 * An in-memory project (SPEC 4.4 shape). Every file is listed; only JS/TS files are sources.
 * @param {Record<string, string>} files
 * @returns {object}
 */
function makeProject(files) {
  const all = new Map(Object.entries(files).map(([rel, c]) => [rel, Buffer.from(c, 'utf8')]));
  const list = [...all.keys()].sort();
  return {
    root: '/project',
    files: list.map((p) => ({ path: p })),
    list: () => list.slice(),
    language: (rel) => (/\.(ts|tsx|mts|cts)$/.test(rel) ? 'typescript' : 'javascript'),
    isCandidate: (rel) => SOURCE.test(rel),
    exists: (rel) => all.has(rel),
    read(rel) {
      if (!all.has(rel)) throw Object.assign(new Error(`${rel} is missing`), { code: 'NOT_FOUND' });
      const b = all.get(rel);
      return { path: rel, bytes: b, text: b.toString('utf8'), bom: false, newline: '\n', size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') };
    },
    grep(re) {
      const r = new RegExp(re.source || re, String(re.flags || '').replace('g', ''));
      return list.filter((rel) => SOURCE.test(rel) && r.test(all.get(rel).toString('utf8')));
    },
  };
}

/**
 * Runs analyzeJs with the real catalog.
 * @param {Record<string, string>} files
 * @returns {Promise<object>}
 */
async function scan(files) {
  return analyzeJs(makeProject(files), catalog.cloneCatalog(), {});
}

/** The function with this id (fails when missing). */
function fn(r, id) {
  const f = r.functions.find((x) => x.id === id);
  assert.ok(f, `no function ${id}; have ${r.functions.map((x) => x.id).join(', ')}`);
  return f;
}

/** [calleeName, calleeId] of each call. */
const callees = (f) => f.calls.map((c) => [c.calleeName, c.calleeId]);

test('lists declarations, arrows, function expressions, methods, exports and default exports', async () => {
  const r = await scan({
    'src/a.ts': [
      'export function one() { return 1; }',                    // 1
      'const two = () => 2;',                                    // 2
      'const three = function () { return 3; };',                // 3
      'export const four = async (x: number) => {',              // 4
      '  return [x].map((y) => y + 1);',                          // 5  anonymous callback: not listed
      '};',                                                      // 6
      'class Svc {',                                             // 7
      '  constructor() { this.n = 1; }',                          // 8
      '  run() { return 1; }',                                    // 9
      '  ask = () => 2;',                                         // 10
      '  get size() { return 3; }',                               // 11
      '}',                                                       // 12
      'export const api = { send() { return 1; }, post: () => 2 };', // 13
      'export default function () { return 0; }',                // 14
    ].join('\n'),
    'src/b.js': 'module.exports = async function handler(req) { return req; };\nexports.helper = (x) => x;\n',
  });
  const ids = r.functions.map((f) => f.id).sort();
  assert.deepEqual(ids, [
    'src/a.ts#Svc.ask', 'src/a.ts#Svc.constructor', 'src/a.ts#Svc.run', 'src/a.ts#Svc.size',
    'src/a.ts#default', 'src/a.ts#four', 'src/a.ts#one', 'src/a.ts#post', 'src/a.ts#send', 'src/a.ts#three', 'src/a.ts#two',
    'src/b.js#handler', 'src/b.js#helper',
  ]);
  const four = fn(r, 'src/a.ts#four');
  assert.deepEqual([four.file, four.name, four.qualname, four.line, four.endLine], ['src/a.ts', 'four', 'four', 4, 6]);
  // the anonymous callback's calls belong to the function around it
  assert.deepEqual(callees(four), [['(…).map', null]]);
});

test('calls are listed in source order, with line and column, nested functions keeping their own', async () => {
  const r = await scan({
    'src/run.ts': [
      'function a() { return 1; }',
      'function b(x: number) { return x; }',
      'export function run() {',
      '  const inner = () => a();',
      '  b(a());',
      '  return inner();',
      '}',
    ].join('\n'),
  });
  const run = fn(r, 'src/run.ts#run');
  assert.deepEqual(run.calls.map((c) => [c.calleeName, c.calleeId, c.line, c.column]), [
    ['b', 'src/run.ts#b', 5, 3],
    ['a', 'src/run.ts#a', 5, 5],
    ['inner', 'src/run.ts#run.inner', 6, 10],
  ]);
  assert.deepEqual(callees(fn(r, 'src/run.ts#run.inner')), [['a', 'src/run.ts#a']]);
});

test('callees resolve through imports, re-exports, module aliases, require and this.method()', async () => {
  const r = await scan({
    'src/steps/draft.ts': 'export async function draftReport(t: string) { return t; }\nexport default function (t: string) { return t; }\n',
    'src/steps/index.ts': "export { draftReport } from './draft';\nexport * from './publish';\nexport { default as reviewReport } from './draft';\n",
    'src/steps/publish.ts': 'export function publish(t: string) { return t; }\n',
    'src/legacy.js': 'function summarize(t) { return t; }\nmodule.exports = { summarize };\n',
    'src/flow.ts': [
      "import { draftReport, publish, reviewReport } from './steps';",
      "import * as steps from './steps/publish';",
      "const { summarize } = require('./legacy');",
      'export class Pipeline {',
      '  async run(t: string) {',
      '    const d = await draftReport(t);',
      '    const r = reviewReport(d);',
      '    this.log(r);',
      '    steps.publish(r);',
      '    summarize.call(null, r);',
      '    return publish(summarize(r));',
      '  }',
      '  log(x: string) { return x; }',
      '}',
    ].join('\n'),
  });
  assert.deepEqual(callees(fn(r, 'src/flow.ts#Pipeline.run')), [
    ['draftReport', 'src/steps/draft.ts#draftReport'],
    ['reviewReport', 'src/steps/draft.ts#default'],
    ['this.log', 'src/flow.ts#Pipeline.log'],
    ['steps.publish', 'src/steps/publish.ts#publish'],
    ['summarize.call', 'src/legacy.js#summarize'],
    ['publish', 'src/steps/publish.ts#publish'],
    ['summarize', 'src/legacy.js#summarize'],
  ]);
});

test('callees resolve through tsconfig paths and workspace packages', async () => {
  const r = await scan({
    'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
    'packages/llm/package.json': JSON.stringify({ name: '@acme/llm', main: 'src/index.ts' }),
    'packages/llm/src/index.ts': 'export function ask(q: string) { return q; }\n',
    'src/lib/text.ts': 'export const clean = (s: string) => s.trim();\n',
    'src/app.ts': "import { ask } from '@acme/llm';\nimport { clean } from '@/lib/text';\nexport function main(q: string) { return ask(clean(q)); }\n",
  });
  assert.deepEqual(callees(fn(r, 'src/app.ts#main')), [['ask', 'packages/llm/src/index.ts#ask'], ['clean', 'src/lib/text.ts#clean']]);
});

test('callees the code does not pin down stay unresolved', async () => {
  const r = await scan({
    'src/a.ts': [
      "import { generateText } from 'ai';",
      'export async function run(cb: () => void, items: string[]) {',
      '  cb();',
      '  items.forEach((x) => x.trim());',
      "  await generateText({ model: 'm' as any, prompt: 'Hi' });",
      '  const f = Math.random() > 0.5 ? run : null;',
      '  f?.(cb, items);',
      '}',
    ].join('\n'),
  });
  assert.deepEqual(callees(fn(r, 'src/a.ts#run')), [
    ['cb', null], ['items.forEach', null], ['x.trim', null], ['generateText', null], ['Math.random', null], ['f', null],
  ]);
});

test('branch arms: if / else, try / catch, switch and conditional expressions; finally is no arm', async () => {
  const src = [
    'function a() {} function b() {} function c() {} function d() {} function e() {}',
    'export function run(x: number) {',
    '  if (x) a(); else b();',
    '  try { c(); } catch { d(); } finally { e(); }',
    '  switch (x) { case 1: a(); break; default: b(); }',
    '  return x ? c() : d();',
    '}',
  ].join('\n');
  const r = await scan({ 'src/a.ts': src });
  const run = fn(r, 'src/a.ts#run');
  const at = (s) => String(src.indexOf(s));
  const ifAt = at('if (x)');
  const tryAt = at('try {');
  const swAt = at('switch (x)');
  const condAt = at('x ? c()');
  assert.deepEqual(run.calls.map((k) => [k.calleeName, k.branch || []]), [
    ['a', [`${ifAt}:0`]], ['b', [`${ifAt}:1`]],
    ['c', [`${tryAt}:0`]], ['d', [`${tryAt}:1`]], ['e', []],
    ['a', [`${swAt}:0`]], ['b', [`${swAt}:1`]],
    ['c', [`${condAt}:0`]], ['d', [`${condAt}:1`]],
  ]);
});

test('a function that uses a module-level prompt object by name refers to where it is made', async () => {
  const r = await scan({
    'src/prompts.ts': "import { ChatPromptTemplate } from '@langchain/core/prompts';\nexport const triage = ChatPromptTemplate.fromMessages([['system', 'Sort the ticket.']]);\n",
    'src/run.ts': "import { triage } from './prompts';\nexport async function sort(model: any, t: string) {\n  return triage.pipe(model).invoke({ t });\n}\n",
  });
  const sort = fn(r, 'src/run.ts#sort');
  assert.deepEqual(sort.promptRefs, [{ file: 'src/prompts.ts', line: 2, column: 23, refLine: 3, refColumn: 10 }]);
  const site = r.calls.find((c) => c.file === 'src/prompts.ts');
  assert.deepEqual([site.line, site.column], [2, 23]);
});

test("the step function's id matches the AI call's enclosing qualname", async () => {
  const r = await scan({
    'src/ai.ts': [
      "import Anthropic from '@anthropic-ai/sdk';",
      'const client = new Anthropic();',
      'export class Writer {',
      '  async draft(topic: string) {',
      "    return client.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 100, system: 'Write a draft.', messages: [{ role: 'user', content: topic }] });",
      '  }',
      '}',
    ].join('\n'),
  });
  const call = r.calls.find((c) => c.file === 'src/ai.ts');
  assert.ok(r.functions.some((f) => f.id === `${call.file}#${call.enclosing.qualname}`));
});

test('LangGraph: the nodes in the order they run from START, stopping at a condition', async () => {
  const head = [
    "import { StateGraph, START, END } from '@langchain/langgraph';",
    'async function plan(s: any) { return s; }',
    'async function write(s: any) { return s; }',
    'async function check(s: any) { return s; }',
  ];
  const r = await scan({
    'src/graph.ts': [...head,
      'export function build(State: any) {',
      '  return new StateGraph(State)',
      "    .addNode('plan', plan)",
      "    .addNode('write', write)",
      "    .addNode('check', check)",
      "    .addEdge(START, 'plan')",
      "    .addEdge('plan', 'write')",
      "    .addEdge('write', 'check')",
      "    .addEdge('check', END)",
      '    .compile();',
      '}',
    ].join('\n'),
    'src/branchy.ts': [...head,
      'export function build(State: any, pick: any) {',
      '  const g = new StateGraph(State);',
      "  g.addNode('plan', plan);",
      "  g.addNode('write', write);",
      "  g.addNode('check', check);",
      "  g.addEdge(START, 'plan');",
      "  g.addConditionalEdges('plan', pick);",
      "  g.addEdge('write', 'check');",
      '  return g.compile();',
      '}',
    ].join('\n'),
    'src/seq.ts': [...head,
      'export function build(State: any) {',
      '  return new StateGraph(State).addSequence([plan, write]).addEdge(START, \'plan\').compile();',
      '}',
    ].join('\n'),
  });
  assert.deepEqual(fn(r, 'src/graph.ts#build').frameworkOrder, [{ kind: 'langgraph', steps: [
    { calleeId: 'src/graph.ts#plan', name: 'plan', line: 7 },
    { calleeId: 'src/graph.ts#write', name: 'write', line: 8 },
    { calleeId: 'src/graph.ts#check', name: 'check', line: 9 },
  ] }]);
  assert.deepEqual(fn(r, 'src/branchy.ts#build').frameworkOrder, [{ kind: 'langgraph', steps: [
    { calleeId: 'src/branchy.ts#plan', name: 'plan', line: 7 },
  ] }]);
  assert.deepEqual(fn(r, 'src/seq.ts#build').frameworkOrder, [{ kind: 'langgraph', steps: [
    { calleeId: 'src/seq.ts#plan', name: 'plan', line: 6 },
    { calleeId: 'src/seq.ts#write', name: 'write', line: 6 },
  ] }]);
  assert.equal(fn(r, 'src/graph.ts#plan').frameworkOrder, undefined);
});

test('end to end: core/flows.js finds the workflow these lists describe', async () => {
  const { buildFlows } = require('../../src/core/flows');
  const ai = [
    "import Anthropic from '@anthropic-ai/sdk';",
    'const client = new Anthropic();',
    'export async function draftReport(t: string) {',
    "  return client.messages.create({ model: 'm', max_tokens: 9, system: 'Draft it.', messages: [{ role: 'user', content: t }] });",
    '}',
    'export async function reviewReport(t: string) {',
    "  return client.messages.create({ model: 'm', max_tokens: 9, system: 'Review it.', messages: [{ role: 'user', content: t }] });",
    '}',
  ].join('\n');
  const r = await scan({
    'src/steps.ts': ai,
    'src/run.ts': "import { draftReport, reviewReport } from './steps';\nexport async function runReport(t: string) {\n  const d = await draftReport(t);\n  return reviewReport(String(d));\n}\n",
  });
  const calls = r.calls.map((c, i) => ({ ...c, id: `c${i}` }));
  const out = buildFlows({ calls }, r.functions);
  assert.equal(out.flows.length, 1);
  const flow = out.flows[0];
  assert.deepEqual([flow.name, flow.entry.function, flow.source], ['Run report', 'runReport', 'calls']);
  assert.deepEqual(flow.steps.map((s) => [s.name, s.function, `${s.file}:${s.line}`]), [
    // the prompts use a parameter, so the AI calls are the wrapper calls in runReport (SPEC 5)
    ['Draft report', 'draftReport', 'src/run.ts:3'],
    ['Review report', 'reviewReport', 'src/run.ts:4'],
  ]);
  assert.deepEqual(out.standalone, []);
});
