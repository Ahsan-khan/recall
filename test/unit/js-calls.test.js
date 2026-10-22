'use strict';

/**
 * analyzeJs end to end, part 2: call detection (every matcher kind, aliases), slot shapes, issues,
 * names across files, text files the code reads, wrappers and simple helpers. Same local catalog and
 * in-memory project as js-analyze.test.js.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzeJs } = require('../../src/core/js');
const { renderPrompt } = require('../../src/core/model');

// ---------------------------------------------------------------------------------------------
// A local catalog (SPEC 3 shape) and an in-memory project (SPEC 4.4 shape)

const CATALOG = {
  version: 1,
  python: [],
  javascript: [
    {
      id: 't.messages', provider: 'anthropic', kind: 'sdk', label: 'Test message', packages: ['@anthropic-ai/sdk'],
      match: { methodChain: ['messages', 'create'] }, alsoMatch: [{ methodChain: ['messages', 'stream'] }],
      slots: [{ arg: 'system', role: 'system', shape: 'text-or-blocks' }, { arg: 'messages', role: '*', shape: 'messages' }],
      modelArg: 'model',
    },
    {
      id: 't.responses', provider: 'openai', kind: 'sdk', label: 'Test response', packages: ['openai'],
      match: { methodChain: ['responses', 'create'] }, alsoMatch: [{ methodChain: ['responses', 'update'], objectArg: 1 }],
      slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }, { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' }],
      modelArg: 'model',
    },
    {
      id: 't.generate', provider: 'vercel-ai', kind: 'framework', label: 'Test generate', packages: ['ai'],
      match: { callee: 'generateText' },
      slots: [{ arg: 'system', role: 'system', shape: 'text-or-blocks' }, { arg: 'prompt', role: '*', shape: 'text-or-messages', textRole: 'user' }],
    },
    {
      id: 't.agent', provider: 'mastra', kind: 'framework', label: 'Test agent', packages: ['@mastra/core'],
      match: { construct: 'Agent' }, slots: [{ arg: 'instructions', role: 'instructions', shape: 'text-or-list' }],
    },
    {
      id: 't.template', provider: 'langchain', kind: 'framework', label: 'Test template', packages: ['@langchain/core'],
      match: { callee: 'PromptTemplate.fromTemplate' },
      slots: [{ arg: 0, role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: '1.templateFormat' }],
    },
    {
      id: 't.human', provider: 'langchain', kind: 'framework', label: 'Test human message', packages: ['@langchain/core'],
      match: { construct: 'HumanMessage' }, nestable: true,
      slots: [{ arg: 0, role: 'user', shape: 'text-or-blocks' }, { arg: 'content', role: 'user', shape: 'text-or-blocks' }],
    },
    {
      id: 't.invoke', provider: 'langchain', kind: 'framework', label: 'Test model call', packages: ['@langchain/*'],
      match: { methodChain: ['invoke'] }, receiverFrom: ['ChatOpenAI'], requiresPackage: true,
      slots: [{ arg: 0, role: '*', shape: 'text-or-messages', textRole: 'user' }],
    },
    {
      id: 't.gemini', provider: 'google', kind: 'sdk', label: 'Test Gemini', packages: ['@google/genai'],
      match: { methodChain: ['models', 'generateContent'] },
      slots: [
        { arg: 'config.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
        { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
      ],
    },
    {
      id: 't.session', provider: 'openai', kind: 'event', label: 'Test session update', packages: ['openai'],
      match: { eventObject: { key: 'type', value: 'session.update' } }, slots: [{ arg: 'session.instructions', role: 'instructions', shape: 'text' }],
    },
    {
      id: 't.http', provider: 'anthropic', kind: 'http', label: 'Test HTTP', packages: [],
      match: { httpHosts: ['api.anthropic.com'] },
      slots: [{ arg: 'body.system', role: 'system', shape: 'text-or-blocks' }, { arg: 'body.messages', role: '*', shape: 'messages' }],
      modelArg: 'body.model',
    },
  ],
  http: {
    python: [],
    javascript: [
      { callee: 'fetch', global: true, packages: ['node-fetch'], url: 0, body: [{ arg: '1.body', encoding: 'json-string' }] },
      { callee: 'axios.post', packages: ['axios'], url: 0, body: [{ arg: 1, encoding: 'object' }] },
    ],
  },
  remoteSources: { python: [], javascript: [{ callee: 'pull', packages: ['langchain'], reason: 'fetched from the LangSmith prompt hub' }] },
  blockTypes: { text: ['text'], image: ['image'], file: ['document'], toolResult: ['tool_result'] },
  roleAliases: { human: 'user', ai: 'assistant' },
};

const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;

/**
 * An in-memory project: read() gives { bytes, text (no BOM), bom, newline, sha256 } like files.js.
 * @param {Record<string, string|Buffer>} files
 * @returns {object}
 */
function makeProject(files) {
  const bytesOf = new Map(Object.entries(files).map(([rel, c]) => [rel, Buffer.isBuffer(c) ? c : Buffer.from(c, 'utf8')]));
  const decode = (b) => {
    const bom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
    const text = b.subarray(bom ? 3 : 0).toString('utf8');
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    return { bom, text, newline: crlf > lf ? '\r\n' : '\n' };
  };
  const list = [...bytesOf.keys()].filter((r) => SOURCE.test(r)).sort();
  return {
    root: '/project',
    files: list.map((p) => ({ path: p })),
    list: () => list.slice(),
    language: (rel) => (/\.(ts|tsx|mts|cts)$/.test(rel) ? 'typescript' : 'javascript'),
    isCandidate: () => true,
    exists: (rel) => bytesOf.has(rel),
    read(rel) {
      if (!bytesOf.has(rel)) throw Object.assign(new Error(`${rel} is missing`), { code: 'NOT_FOUND' });
      const b = bytesOf.get(rel);
      const d = decode(b);
      return { path: rel, bytes: b, text: d.text, bom: d.bom, newline: d.newline, size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') };
    },
    grep(re) {
      const r = new RegExp(re.source || re, String(re.flags || '').replace('g', ''));
      return list.filter((rel) => r.test(decode(bytesOf.get(rel)).text));
    },
  };
}

/**
 * Analyzes an in-memory project with the local catalog.
 * @param {Record<string, string|Buffer>} files
 * @param {object} [catalog]
 * @returns {Promise<{calls: object[], issues: object[], filesAnalyzed: number, project: object}>}
 */
async function scan(files, catalog = CATALOG) {
  const project = makeProject(files);
  const out = await analyzeJs(project, structuredClone(catalog), {});
  out.calls.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));
  return { ...out, project };
}

/**
 * The one call a scan found (fails otherwise).
 * @param {{calls: object[]}} r
 * @returns {object}
 */
function only(r) {
  assert.equal(r.calls.length, 1, `expected one call, got ${r.calls.length}: ${r.calls.map((c) => c.api.id + '@' + c.line).join(', ')}`);
  return r.calls[0];
}

/** Every text segment of a call. @param {object} call @returns {object[]} */
const texts = (call) => call.prompt.parts.flatMap((p) => p.segments.filter((s) => s.type === 'text'));

const HEAD = "import Anthropic from '@anthropic-ai/sdk';\nconst client = new Anthropic();\n";
/** A messages.create call with this system expression, after `pre` lines. */
const sys = (expr, pre = '') => `${HEAD}${pre}\nclient.messages.create({ model: 'm', system: ${expr}, messages: [] });\n`;

const OPENAI = "import OpenAI from 'openai';\nconst client = new OpenAI();\n";
const LC = "import { ChatOpenAI } from '@langchain/openai';\nimport { HumanMessage, PromptTemplate } from '@langchain/core/prompts';\nconst llm = new ChatOpenAI();\n";

/** The rendered prompt of the one call, with every dynamic reason replaced by '*'. */
const renderOnly = (r) => renderPrompt(only(r).prompt).replace(/⟦[^⟧]*?: /g, '⟦*: ');

// ---------------------------------------------------------------------------------------------
// Shapes

test('messages: one part per item with its role; text blocks are text, other blocks placeholders', async () => {
  const src = `${HEAD}declare const img: any;\nclient.messages.create({ system: [{ type: 'text', text: 'Be brief.' }, { type: 'image', source: img }], messages: [\n`
    + "  { role: 'user', content: 'Hi' },\n  { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] },\n] });\n";
  const call = only(await scan({ 'a.ts': src }));
  assert.equal(renderPrompt(call.prompt), "[system|system]\nBe brief.{{{ type: 'image', source: img }}}\n---\n[user|messages[0].content]\nHi\n---\n[assistant|messages[1].content]\nHello");
  const image = call.prompt.parts[0].segments[1];
  assert.equal(image.type, 'placeholder');
  assert.equal(image.label, 'image');
});

test('messages built by push in straight-line code before the call, in order', async () => {
  const src = `${HEAD}export function f(q: string) {\n  const messages = [{ role: 'system', content: 'Rules.' }];\n  messages.push({ role: 'user', content: q });\n  return client.messages.create({ messages });\n}\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': src })), '[system|messages[0].content]\nRules.\n---\n[user|messages[1].content]\n{{q}}');
});

test('messages: a push under a condition, or a change that may run before a later call, is one dynamic part', async () => {
  const cond = `${HEAD}export function f(q: string, x: boolean) {\n  const messages = [{ role: 'system', content: 'Rules.' }];\n  if (x) messages.push({ role: 'user', content: q });\n  return client.messages.create({ messages });\n}\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': cond })), '[*|messages]\n⟦*: messages⟧');
  const later = `${HEAD}const history = [{ role: 'user', content: 'Hi' }];\nexport const run = () => client.messages.create({ messages: history });\nhistory.push({ role: 'assistant', content: 'Later' });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': later })), '[*|messages]\n⟦*: history⟧');
  const after = `${HEAD}const msgs = [{ role: 'user', content: 'Hi' }];\nclient.messages.create({ messages: msgs });\nmsgs.push({ role: 'assistant', content: 'After' });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': after })), '[user|messages[0].content]\nHi', 'a push after the call cannot reach it');
});

test('messages: handing the list to another AI call keeps it readable; to an unknown function, not', async () => {
  const twice = `${LC}const msgs = [new HumanMessage('Hi')];\nllm.invoke(msgs);\nllm.invoke(msgs);\n`;
  const r = await scan({ 'a.ts': twice });
  assert.equal(r.calls.length, 2);
  for (const c of r.calls) assert.equal(renderPrompt(c.prompt), '[user|arg0[0].content]\nHi');
  const mutate = `${LC}declare function mutate(x: any): void;\nconst msgs = [new HumanMessage('Hi')];\nmutate(msgs);\nllm.invoke(msgs);\n`;
  const m = await scan({ 'a.ts': mutate });
  const invoke = m.calls.find((c) => c.api.id === 't.invoke');
  assert.equal(renderPrompt(invoke.prompt).replace(/⟦[^⟧]*?: /g, '⟦*: '), '[*|arg0]\n⟦*: msgs⟧');
  assert.equal(invoke.prompt.parts[0].segments[0].reason, 'may be changed by mutate()');
  // the message object the list holds is then not read by the call, so it is listed on its own
  assert.deepEqual(m.calls.map((c) => c.api.id), ['t.human', 't.invoke']);
});

test('text-or-messages: a string is one part with the slot textRole; a list is messages', async () => {
  const s = `${OPENAI}client.responses.create({ instructions: 'Be kind.', input: 'Hello' });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': s })), '[instructions|instructions]\nBe kind.\n---\n[user|input]\nHello');
  const l = `${OPENAI}client.responses.create({ input: [{ role: 'developer', content: 'D' }, { role: 'user', content: 'U' }] });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': l })), '[developer|input[0].content]\nD\n---\n[user|input[1].content]\nU');
});

test('text-or-list: a string is one part; a list literal gives one part per item', async () => {
  const one = "import { Agent } from '@mastra/core/agent';\nnew Agent({ instructions: 'Solo.' });\n";
  assert.equal(renderOnly(await scan({ 'a.ts': one })), '[instructions|instructions]\nSolo.');
  const list = "import { Agent } from '@mastra/core/agent';\nnew Agent({ instructions: ['One.', 'Two.'] });\n";
  assert.equal(renderOnly(await scan({ 'a.ts': list })), '[instructions|instructions[0]]\nOne.\n---\n[instructions|instructions[1]]\nTwo.');
});

test('text-or-parts: Gemini contents as a string or Content list, systemInstruction with textRole system', async () => {
  const pre = "import { GoogleGenAI } from '@google/genai';\nconst ai = new GoogleGenAI({});\ndeclare const d: any;\n";
  const list = `${pre}ai.models.generateContent({ contents: [{ role: 'user', parts: [{ text: 'Hi' }, { inlineData: d }] }], config: { systemInstruction: 'Sys' } });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': list })), '[system|config.systemInstruction]\nSys\n---\n[user|contents[0].parts]\nHi{{{ inlineData: d }}}');
  const text = `${pre}ai.models.generateContent({ contents: 'Just text' });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': text })), '[user|contents]\nJust text');
});

// ---------------------------------------------------------------------------------------------
// Options objects

test('a spread whose branches cannot hold the key leaves it readable; one that can makes it conditional', async () => {
  const pre = `${OPENAI}declare const c: boolean, p: string;\n`;
  const safe = `${pre}client.responses.create({ instructions: 'Kept.', ...(c ? {} : { store: true }), ...(c && { tools: [] }) });\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': safe })), '[instructions|instructions]\nKept.');
  const maybe = `${pre}client.responses.create({ input: 'x', ...(c ? { instructions: p } : {}) });\n`;
  const r = only(await scan({ 'a.ts': maybe }));
  const seg = r.prompt.parts[0].segments[0];
  assert.equal(seg.reason, 'depends on a condition');
  assert.equal(seg.expr, '...(c ? { instructions: p } : {})', 'the expression where reading stopped');
});

test('changes to other members of an options object do not hide the ones read', async () => {
  const ok = `${OPENAI}const req: any = { instructions: 'Stays.' };\nreq.tools = [];\nreq.meta = { a: 1 };\nclient.responses.create(req);\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': ok })), '[instructions|instructions]\nStays.');
  const changed = `${OPENAI}const req: any = { instructions: 'Old.' };\nreq.instructions += ' More.';\nclient.responses.create(req);\n`;
  assert.equal(only(await scan({ 'a.ts': changed })).prompt.parts[0].segments[0].reason, 'changed after it was created');
  const method = `${OPENAI}const req: any = { instructions: 'x', set() { this.instructions = 'y'; } };\nreq.set();\nclient.responses.create(req);\n`;
  assert.equal(only(await scan({ 'a.ts': method })).prompt.parts[0].segments[0].type, 'dynamic', 'a method can change it through this');
});

test('an options object from a parameter, or built at runtime, is one part, not one per slot', async () => {
  const param = `${OPENAI}export function f(params: any) {\n  return client.responses.create(params);\n}\n`;
  const p = only(await scan({ 'a.ts': param }));
  // not a placeholder: the object is not text, and its prompt parts are unknown here (fix-core)
  assert.equal(renderPrompt(p.prompt), '[*|arg0]\n⟦passed in whole, so its prompt parts are known only where the caller builds it: params⟧');
  assert.equal(p.prompt.parts[0].segments[0].type, 'dynamic');
  assert.equal(p.prompt.status, 'unresolved');
  const built = `${OPENAI}declare function buildParams(): any;\nclient.responses.create(buildParams());\n`;
  assert.equal(renderOnly(await scan({ 'a.ts': built })), '[*|arg0]\n⟦*: buildParams()⟧');
  const sub = "import OpenAI from 'openai';\ndeclare function build(): any;\nexport const e = { type: 'session.update', session: build() };\n";
  assert.equal(renderOnly(await scan({ 'a.ts': sub })), '[instructions|session]\n⟦*: build()⟧');
});

test('p || undefined and p ?? null on a parameter are that parameter, or nothing', async () => {
  const src = `${OPENAI}export function f(style?: string) {\n  return client.responses.create({ instructions: style || undefined, input: style ?? null });\n}\n`;
  const segs = only(await scan({ 'a.ts': src })).prompt.parts.map((x) => x.segments[0]);
  assert.deepEqual(segs.map((s) => [s.type, s.expr, s.origin]), [['placeholder', 'style || undefined', 'param'], ['placeholder', 'style ?? null', 'param']]);
});

test('an options object handed to an AI SDK method is still readable afterwards', async () => {
  const src = `${OPENAI}class Bot {\n  client: any;\n  constructor() { this.client = new OpenAI(); }\n  ask() {\n    const params = { instructions: 'Be brief.' };\n    this.client.responses.create(params);\n    return this.client.responses.create(params);\n  }\n}\n`;
  const r = await scan({ 'a.ts': src });
  assert.deepEqual(r.calls.map((c) => renderPrompt(c.prompt)), ['[instructions|instructions]\nBe brief.', '[instructions|instructions]\nBe brief.']);
});

// ---------------------------------------------------------------------------------------------
// Matchers

test('an event object literal: the call line is where the object starts; kind event', async () => {
  const src = "import OpenAI from 'openai';\nconst ev = {\n  type: 'session.update',\n  session: { instructions: 'Calm voice.' },\n};\n";
  const call = only(await scan({ 'a.ts': src }));
  assert.equal(call.line, 2);
  assert.equal(call.api.kind, 'event');
  assert.equal(renderPrompt(call.prompt), '[instructions|session.instructions]\nCalm voice.');
});

test('raw HTTP: fetch with a JSON.stringify body (inline or in a const) and axios.post', async () => {
  const held = "const body = { model: 'm', system: 'Sys', messages: [{ role: 'user', content: 'Hi' }] };\n"
    + "export const f = () => fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: JSON.stringify(body) });\n";
  const call = only(await scan({ 'a.ts': held }));
  assert.equal(call.api.kind, 'http');
  assert.equal(call.model.value, 'm');
  assert.equal(renderPrompt(call.prompt), '[system|body.system]\nSys\n---\n[user|body.messages[0].content]\nHi');
  const inline = "const URL = 'https://api.anthropic.com/v1/messages';\nfetch(URL, { body: JSON.stringify({ system: 'S', messages: [] }) });\n";
  assert.equal(renderOnly(await scan({ 'a.ts': inline })), '[system|body.system]\nS');
  const ax = "import axios from 'axios';\naxios.post('https://api.anthropic.com/v1/messages', { system: 'A', messages: [] });\n";
  assert.equal(renderOnly(await scan({ 'a.ts': ax })), '[system|body.system]\nA');
  const other = "fetch('https://example.com/api', { body: JSON.stringify({ system: 'x' }) });\n";
  assert.equal((await scan({ 'a.ts': other })).calls.length, 0);
  const unread = "declare function makeBody(): string;\nfetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: makeBody() });\n";
  assert.equal(renderOnly(await scan({ 'a.ts': unread })), '[*|body]\n⟦*: makeBody()⟧');
});

test('AI hosts: an SDK base URL is not a warning; an unread request to the host is a possible-call', async () => {
  const sdk = "import Anthropic from '@anthropic-ai/sdk';\nexport const c = new Anthropic({ baseURL: 'https://api.anthropic.com/v1' });\n";
  assert.deepEqual((await scan({ 'a.ts': sdk })).issues, []);
  const custom = "declare function post(u: string, b: any): any;\nconst payload = {};\npost('https://api.anthropic.com/v1/messages', payload);\n";
  const r = await scan({ 'a.ts': custom });
  assert.deepEqual(r.issues.map((i) => [i.kind, i.line]), [['possible-call', 3]]);
  assert.match(r.issues[0].message, /api\.anthropic\.com/);
  const socket = "export const ws = new WebSocket('wss://api.anthropic.com/v1/live');\n";
  const s = await scan({ 'a.ts': socket });
  assert.equal(s.issues.length, 1);
  assert.match(s.issues[0].message, /WebSocket/);
});

test('constructs and callees resolve through aliases, namespace imports and require', async () => {
  const forms = [
    "import { Agent } from '@mastra/core/agent';\nnew Agent({ instructions: 'I' });\n",
    "import { Agent as A } from '@mastra/core/agent';\nnew A({ instructions: 'I' });\n",
    "import * as M from '@mastra/core';\nnew M.Agent({ instructions: 'I' });\n",
    "const { Agent } = require('@mastra/core');\nnew Agent({ instructions: 'I' });\n",
  ];
  for (const src of forms) {
    const call = only(await scan({ 'a.ts': src }));
    assert.equal(call.api.id, 't.agent', src);
    assert.equal(renderPrompt(call.prompt), '[instructions|instructions]\nI');
  }
  assert.equal((await scan({ 'a.ts': "class Agent { constructor(o: any) {} }\nnew Agent({ instructions: 'x' });\n" })).calls.length, 0, 'a local class');
  const gen = "import { generateText as gen } from 'ai';\ngen({ system: 'S', prompt: 'P' });\n";
  assert.equal(renderOnly(await scan({ 'a.ts': gen })), '[system|system]\nS\n---\n[user|prompt]\nP');
});

test('a matcher-level objectArg reads the options from that argument', async () => {
  const src = `${OPENAI}client.responses.update('resp_1', { instructions: 'New.' });\n`;
  const call = only(await scan({ 'a.ts': src }));
  assert.equal(call.api.id, 't.responses');
  assert.equal(renderPrompt(call.prompt), '[instructions|instructions]\nNew.');
});

test('receiverFrom: .invoke matches only on a model built from the named class', async () => {
  assert.equal(renderOnly(await scan({ 'a.ts': `${LC}llm.invoke('Hi');\n` })), '[user|arg0]\nHi');
  assert.equal((await scan({ 'a.ts': `${LC}declare const other: any;\nother.invoke('x');\n` })).calls.length, 0);
});

test('LangChain templates: {var} are template variables, {{ }} literal braces; the format argument is honoured', async () => {
  const f = only(await scan({ 'a.ts': `${LC}PromptTemplate.fromTemplate('Hi {name}, use {{braces}}.');\n` }));
  assert.equal(renderPrompt(f.prompt), '[template|arg0]\nHi {{name}}, use {braces}.');
  const segs = f.prompt.parts[0].segments;
  assert.deepEqual(segs.map((s) => s.type), ['text', 'placeholder', 'text']);
  assert.equal(segs[1].origin, 'template-var');
  assert.equal(segs[0].editable, true);
  assert.deepEqual(segs[2].source.literal.transforms, ['template-vars']);
  const m = await scan({ 'a.ts': `${LC}PromptTemplate.fromTemplate('Hi {{name}}!', { templateFormat: 'mustache' });\n` });
  assert.equal(renderOnly(m), '[template|arg0]\nHi {{name}}!');
  assert.equal(only(m).prompt.parts[0].segments[1].origin, 'template-var');
  const dyn = await scan({ 'a.ts': `${LC}declare const fmt: any;\nPromptTemplate.fromTemplate('Hi {name}', { templateFormat: fmt });\n` });
  assert.equal(only(dyn).prompt.parts[0].segments[0].type, 'dynamic');
  const lone = await scan({ 'a.ts': `${LC}PromptTemplate.fromTemplate('a { b');\n` });
  assert.equal(only(lone).prompt.parts[0].segments[0].type, 'dynamic');
});

test('a message object inside another call is part of it; on its own it is a call site', async () => {
  const inside = await scan({ 'a.ts': `${LC}llm.invoke([new HumanMessage('Hi')]);\n` });
  assert.deepEqual(inside.calls.map((c) => c.api.id), ['t.invoke']);
  assert.equal(renderPrompt(inside.calls[0].prompt), '[user|arg0[0].content]\nHi');
  const alone = await scan({ 'a.ts': `${LC}export const m = new HumanMessage('Alone');\n` });
  assert.equal(renderOnly(alone), '[user|arg0]\nAlone');
});

test('a prompt fetched from a registry is dynamic with that reason', async () => {
  const src = "import { pull } from 'langchain/hub';\nimport { generateText } from 'ai';\nconst p = await pull('me/prompt');\ngenerateText({ system: p });\n";
  const seg = only(await scan({ 'a.ts': src })).prompt.parts[0].segments[0];
  assert.equal(seg.type, 'dynamic');
  assert.equal(seg.reason, 'fetched from the LangSmith prompt hub');
  assert.equal(seg.expr, "await pull('me/prompt')");
});

test('a file with a syntax error: a parse-error issue, and its text cannot be edited', async () => {
  const r = await scan({ 'a.ts': `${HEAD}client.messages.create({ system: 'x', messages: [ });\n` });
  assert.equal(r.issues.filter((i) => i.kind === 'parse-error').length, 1);
  const seg = texts(only(r))[0];
  assert.equal(seg.value, 'x');
  assert.equal(seg.editable, false);
  assert.match(seg.readonlyReason, /syntax error/);
});

test('the same project gives the same output; abort stops the analysis; progress is reported', async () => {
  const files = { 'a.ts': sys("'A'"), 'b.ts': sys("'B'") };
  const strip = (r) => JSON.stringify({ calls: r.calls, issues: r.issues });
  assert.equal(strip(await scan(files)), strip(await scan(files)));
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(analyzeJs(makeProject(files), structuredClone(CATALOG), { signal: ac.signal }), (err) => err.name === 'AbortError');
  const events = [];
  const out = await analyzeJs(makeProject(files), structuredClone(CATALOG), { onProgress: (e) => events.push(e) });
  assert.equal(out.filesAnalyzed, 2);
  assert.ok(events.every((e) => e.phase === 'analyzing'));
  assert.deepEqual(events[events.length - 1], { phase: 'analyzing', done: 2, total: 2 });
  assert.ok(events.some((e) => e.file === 'a.ts'));
});

// ---------------------------------------------------------------------------------------------
// Names across files (SPEC 5 imports)

const use = (spec, expr, kind = 'named') => {
  const imp = kind === 'named' ? `import { ${expr.split('.')[0]} } from '${spec}';` : kind;
  return `${imp}\n${sys(expr)}`;
};

test('imports: relative paths, index files, extensions, a .js specifier for a .ts file', async () => {
  const lib = "export const S = 'From lib.';\n";
  for (const [files, spec] of [
    [{ 'p.ts': lib }, './p'], [{ 'lib/index.ts': lib }, './lib'], [{ 'p.ts': lib }, './p.js'], [{ 'p.mjs': lib }, './p.mjs'],
  ]) {
    const r = await scan({ 'a.ts': use(spec, 'S'), ...files });
    const seg = texts(only(r))[0];
    assert.equal(seg.value, 'From lib.', spec);
    assert.equal(seg.source.file, Object.keys(files)[0]);
    assert.equal(seg.editable, true);
  }
  const missing = await scan({ 'a.ts': use('./nope', 'S') });
  assert.equal(only(missing).prompt.parts[0].segments[0].reason, "imported from a file Recall can't find");
});

test('imports: tsconfig paths and baseUrl, with extends', async () => {
  const prompts = { 'src/prompts.ts': "export const S = 'Aliased.';\n" };
  const paths = { 'tsconfig.json': '{ // comments are allowed\n "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } }, }\n' };
  assert.equal(texts(only(await scan({ 'a.ts': use('@/prompts', 'S'), ...prompts, ...paths })))[0].value, 'Aliased.');
  const base = { 'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: 'src' } }) };
  assert.equal(texts(only(await scan({ 'a.ts': use('prompts', 'S'), ...prompts, ...base })))[0].value, 'Aliased.');
  const ext = {
    'tsconfig.base.json': JSON.stringify({ compilerOptions: { paths: { '~/*': ['./src/*'] } } }),
    'tsconfig.json': JSON.stringify({ extends: './tsconfig.base.json' }),
  };
  assert.equal(texts(only(await scan({ 'a.ts': use('~/prompts', 'S'), ...prompts, ...ext })))[0].value, 'Aliased.');
});

test('imports: re-exports, export *, export * as, export default', async () => {
  const files = {
    'a.ts': `import { S, T, ns } from './barrel';\nimport D from './d';\n${sys('S + T + ns.U + D')}`,
    'barrel.ts': "export { S } from './s';\nexport * from './t';\nexport * as ns from './u';\n",
    's.ts': "export const S = 's';\n", 't.ts': "export const T = 't';\n", 'u.ts': "export const U = 'u';\n",
    'd.ts': "export default 'd';\n",
  };
  assert.equal(renderOnly(await scan(files)), '[system|system]\nstud');
});

test('imports: CommonJS module.exports, exports.X, and writes that cannot be followed', async () => {
  const files = {
    'a.js': `const { A, B, C } = require('./m');\nconst { D } = require('./cond');\nconst { E } = require('./assign');\n${sys('A + B + C')}\n${sys('D')}\n${sys('E')}`,
    'm.js': "module.exports = { A: 'a' };\nmodule.exports.B = 'b';\nexports.C = 'lost';\n",
    'cond.js': "module.exports.D = 'd';\nif (process.env.X) module.exports.D = 'other';\n",
    'assign.js': "Object.assign(module.exports, { E: 'e' });\n",
  };
  const r = await scan(files);
  assert.equal(r.calls.length, 3);
  assert.equal(renderPrompt(r.calls[0].prompt), '[system|system]\nabundefined', 'exports.C after module.exports = ... is not exported, as in Node');
  assert.equal(r.calls[1].prompt.parts[0].segments[0].type, 'dynamic');
  assert.equal(r.calls[2].prompt.parts[0].segments[0].type, 'dynamic');
});

test('imports: a JSON file gives exact but read-only text', async () => {
  const r = await scan({ 'a.ts': `import data from './p.json';\n${sys('data.system')}`, 'p.json': '{ "system": "From JSON." }' });
  const seg = texts(only(r))[0];
  assert.equal(seg.value, 'From JSON.');
  assert.equal(seg.editable, false);
});

// ---------------------------------------------------------------------------------------------
// Text files the code reads

test('text files: readFileSync with path.join(__dirname, ...), ?raw imports and new URL(..., import.meta.url)', async () => {
  const md = 'You review code.\nBe kind.\n';
  const forms = [
    `import fs from 'fs';\nimport path from 'path';\n${sys("fs.readFileSync(path.join(__dirname, 'prompts', 'r.md'), 'utf8')")}`,
    `import p from './prompts/r.md?raw';\n${sys('p')}`,
    `import { readFileSync } from 'node:fs';\n${sys("readFileSync(new URL('./prompts/r.md', import.meta.url), 'utf-8')")}`,
  ];
  for (const src of forms) {
    const seg = texts(only(await scan({ 'a.ts': src, 'prompts/r.md': md })))[0];
    assert.equal(seg.value, md);
    assert.equal(seg.editable, true);
    assert.equal(seg.source.file, 'prompts/r.md');
    assert.equal(seg.source.start, 0);
    assert.equal(seg.source.end, Buffer.byteLength(md));
    assert.equal(seg.source.literal.kind, 'file');
  }
});

test('text files: a path relative to the folder the app runs in is the scanned folder or the file\'s own; both existing is dynamic', async () => {
  const read = (expr) => `import fs from 'fs';\nimport path from 'path';\n${sys(`fs.readFileSync(${expr}, 'utf8')`)}`;
  const rootOnly = await scan({ 'src/a.ts': read("'prompts/p.md'"), 'prompts/p.md': 'root' });
  assert.equal(texts(only(rootOnly))[0].value, 'root');
  const fileOnly = await scan({ 'src/a.ts': read("'prompts/p.md'"), 'src/prompts/p.md': 'beside' });
  assert.equal(texts(only(fileOnly))[0].value, 'beside');
  const both = await scan({ 'src/a.ts': read("'prompts/p.md'"), 'prompts/p.md': 'root', 'src/prompts/p.md': 'beside' });
  assert.match(only(both).prompt.parts[0].segments[0].reason, /one of several \(prompts\/p\.md, src\/prompts\/p\.md\), depending on the folder the app runs in/);
  const cwd = await scan({ 'src/a.ts': read("path.join(process.cwd(), 'prompts', 'p.md')"), 'prompts/p.md': 'root', 'src/prompts/p.md': 'beside' });
  assert.equal(only(cwd).prompt.parts[0].segments[0].type, 'dynamic', 'process.cwd() is the folder the app runs in too');
  const anchored = await scan({ 'src/a.ts': read("path.join(__dirname, 'prompts', 'p.md')"), 'prompts/p.md': 'root', 'src/prompts/p.md': 'beside' });
  assert.equal(texts(only(anchored))[0].value, 'beside', '__dirname is exact');
  const glued = await scan({ 'src/a.ts': read('`${__dirname}prompts/p.md`'), 'src/prompts/p.md': 'beside' });
  assert.equal(only(glued).prompt.parts[0].segments[0].type, 'dynamic', 'no separator after the folder name');
});

test('text files: missing, read as bytes, a BOM, and fs.promises (awaited or not)', async () => {
  const pre = "import fs from 'fs';\n";
  const missing = await scan({ 'a.ts': pre + sys("fs.readFileSync('nope.md', 'utf8')") });
  assert.equal(only(missing).prompt.parts[0].segments[0].reason, "read from a file Recall can't locate");
  const bytes = await scan({ 'a.ts': pre + sys("fs.readFileSync('p.md')"), 'p.md': 'x' });
  assert.match(only(bytes).prompt.parts[0].segments[0].reason, /bytes/);
  const str = await scan({ 'a.ts': pre + sys("fs.readFileSync('p.md').toString()"), 'p.md': 'x' });
  assert.equal(texts(only(str))[0].value, 'x');
  const bom = await scan({ 'a.ts': pre + sys("fs.readFileSync('p.md', 'utf8')"), 'p.md': Buffer.from([0xef, 0xbb, 0xbf, 0x41]) });
  const bomSeg = texts(only(bom))[0];
  assert.equal(bomSeg.value, String.fromCharCode(0xfeff) + 'A', 'Node keeps the BOM in the string');
  assert.equal(bomSeg.editable, false);
  const awaited = await scan({ 'a.ts': pre + sys("await fs.promises.readFile('p.md', 'utf8')"), 'p.md': 'x' });
  assert.equal(texts(only(awaited))[0].value, 'x');
  const pending = await scan({ 'a.ts': pre + sys("fs.promises.readFile('p.md', 'utf8')"), 'p.md': 'x' });
  assert.match(only(pending).prompt.parts[0].segments[0].reason, /Promise/);
});

// ---------------------------------------------------------------------------------------------
// Wrappers and helpers

const ASK = `${HEAD}export async function ask(question: string) {\n  return client.messages.create({ system: 'Sys', messages: [{ role: 'user', content: question }] });\n}\n`;

test('wrappers: each call of a wrapper is its own call site with the argument in place; the wrapper itself is dropped', async () => {
  const r = await scan({ 'ai.ts': ASK, 'a.ts': "import { ask } from './ai';\nask('First?');\nask('Second?');\n" });
  assert.deepEqual(r.calls.map((c) => [c.file, c.line, c.api.kind]), [['a.ts', 2, 'wrapper'], ['a.ts', 3, 'wrapper']]);
  assert.equal(renderPrompt(r.calls[0].prompt), '[system|system]\nSys\n---\n[user|messages[0].content]\nFirst?');
  assert.deepEqual(r.calls[0].via, [{ file: 'ai.ts', line: 4, function: 'ask' }]);
  const seg = texts(r.calls[0])[1];
  assert.equal(seg.source.file, 'a.ts', 'the text comes from the caller');
  assert.equal(seg.editable, true);
});

test('wrappers: two levels across files', async () => {
  const r = await scan({
    'ai.ts': ASK,
    'greet.ts': "import { ask } from './ai';\nexport const greet = (name: string) => ask(`Hi ${name}`);\n",
    'a.ts': "import { greet } from './greet';\ngreet('Bob');\n",
  });
  const call = only(r);
  assert.equal(call.file, 'a.ts');
  assert.equal(renderPrompt(call.prompt), '[system|system]\nSys\n---\n[user|messages[0].content]\nHi Bob');
  assert.deepEqual(call.via, [{ file: 'greet.ts', line: 2, function: 'greet' }, { file: 'ai.ts', line: 4, function: 'ask' }]);
});

test('wrappers: never called, called with spread arguments, or passed as a value keep the wrapper call site', async () => {
  const never = await scan({ 'ai.ts': ASK });
  assert.equal(renderOnly(never), '[system|system]\nSys\n---\n[user|messages[0].content]\n{{question}}');
  const spread = await scan({ 'ai.ts': ASK, 'a.ts': "import { ask } from './ai';\ndeclare const args: [string];\nask(...args);\n" });
  assert.deepEqual(spread.calls.map((c) => c.file), ['ai.ts']);
  const value = await scan({ 'ai.ts': ASK, 'a.ts': "import { ask } from './ai';\n['x'].forEach(ask);\nask('Direct?');\n" });
  assert.deepEqual(value.calls.map((c) => c.file + ':' + c.line).sort(), ['a.ts:3', 'ai.ts:4']);
});

test('wrappers: more than 4 levels stop with an unresolved-call issue', async () => {
  const lines = [HEAD, 'function f1(p: string) { return client.messages.create({ system: p, messages: [] }); }'];
  for (let i = 2; i <= 6; i++) lines.push(`function f${i}(p: string) { return f${i - 1}(p); }`);
  lines.push("f6('deep');");
  const r = await scan({ 'a.ts': lines.join('\n') + '\n' });
  const call = only(r);
  assert.equal(call.via.length, 4);
  assert.equal(renderPrompt(call.prompt), '[system|system]\n{{p}}');
  assert.deepEqual(r.issues.map((i) => i.kind), ['unresolved-call']);
});

test('simple helpers are evaluated with the call arguments; helpers with branches are dynamic', async () => {
  const arrow = await scan({ 'a.ts': sys("build('the report')", 'const build = (t: string) => `Summarize: ${t}`;') });
  const call = only(arrow);
  assert.equal(renderPrompt(call.prompt), '[system|system]\nSummarize: the report');
  assert.ok(texts(call).every((s) => s.editable));
  const local = await scan({ 'a.ts': sys("b2('x')", "function b2(x: string) { const pre = 'Pre: '; return pre + x; }") });
  assert.equal(renderOnly(local), '[system|system]\nPre: x');
  const branch = await scan({ 'a.ts': sys('b3(true)', "function b3(x: boolean) { if (x) return 'a'; return 'b'; }") });
  assert.equal(only(branch).prompt.parts[0].segments[0].reason, 'built by a function call');
});

test('async helpers: awaited, the returned text; not awaited, a Promise (dynamic)', async () => {
  const pre = "async function load() { return 'Async text.'; }";
  assert.equal(renderOnly(await scan({ 'a.ts': sys('await load()', pre) })), '[system|system]\nAsync text.');
  assert.match(only(await scan({ 'a.ts': sys('load()', pre) })).prompt.parts[0].segments[0].reason, /Promise/);
});
