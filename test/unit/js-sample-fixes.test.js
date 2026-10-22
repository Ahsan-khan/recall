'use strict';

/**
 * The JS analyzer fixes found by the sample repos (recipe-studio, sales-copilot, voice-concierge):
 * values passed into wrappers and helpers, helpers with branches, members of a helper's result,
 * clients made by packages that are not AI SDKs, and Realtime addresses opened through a helper.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzeJs } = require('../../src/core/js');
const { renderPrompt } = require('../../src/core/model');
const catalog = require('../../src/core/catalog');

const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;

/**
 * Runs analyzeJs with the real catalog on an in-memory project.
 * @param {Record<string, string>} files
 * @returns {Promise<object>}
 */
async function scan(files) {
  const all = new Map(Object.entries(files).map(([rel, c]) => [rel, Buffer.from(c, 'utf8')]));
  const list = [...all.keys()].sort();
  const project = {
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
  const out = await analyzeJs(project, catalog.cloneCatalog(), {});
  out.calls.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return out;
}

const ASK = [
  "import OpenAI from 'openai';",
  'const client = new OpenAI();',
  'export async function ask(text: string) {',
  "  return client.responses.create({ model: 'gpt-5-mini', instructions: 'Sort it.', input: `Reply:\\n${text}` });",
  '}',
].join('\n');

test('a wrapper argument: a property path stays a placeholder, a call result is dynamic (SPEC 5)', async () => {
  const r = await scan({
    'src/ai.ts': ASK,
    'src/jobs.ts': [
      "import { ask } from './ai';",
      'declare function strip(s: string): string;',
      'export async function a(reply: { body: string }) { return ask(reply.body); }',
      'export async function b(reply: { body: string }) { const t = strip(reply.body); return ask(t); }',
      'export async function c(reply: { body: string }) { return ask(strip(reply.body)); }',
      'export async function d(x: boolean, s: string) { return ask(x ? s : "none"); }',
    ].join('\n'),
  });
  const input = (line) => renderPrompt(r.calls.find((k) => k.file === 'src/jobs.ts' && k.line === line).prompt).split('---\n')[1];
  assert.equal(input(3), '[user|input]\nReply:\n{{reply.body}}');
  assert.equal(input(4), '[user|input]\nReply:\n⟦built by a function call: strip(reply.body)⟧');
  assert.equal(input(5), '[user|input]\nReply:\n⟦built by a function call: strip(reply.body)⟧');
  assert.match(input(6), /^\[user\|input\]\nReply:\n⟦[^⟧]*: x \? s : "none"⟧$/);
});

test('a call written inside ${} is a placeholder; an expression the helper writes around a bound value too', async () => {
  const r = await scan({
    'src/ai.ts': ASK.replace('${text}', '${text.trim()} at ${new Date().toISOString()}'),
    'src/jobs.ts': "import { ask } from './ai';\nexport async function a(reply: { body: string }) { return ask(reply.body); }\n",
  });
  const call = r.calls.find((k) => k.file === 'src/jobs.ts');
  assert.equal(renderPrompt(call.prompt).split('---\n')[1], '[user|input]\nReply:\n{{text.trim()}} at {{new Date().toISOString()}}');
});

test('a destructured helper parameter needs an object the code can read; else the helper call is dynamic', async () => {
  const r = await scan({
    'src/ai.ts': [
      "import OpenAI from 'openai';",
      'const client = new OpenAI();',
      'declare function load(): { url: string; title: string };',
      'function build({ url, title }: { url: string; title: string }) { return `Page ${title} at ${url}`; }',
      'export async function one() {',
      '  const page = load();',
      "  return client.responses.create({ model: 'm', input: build(page) });",
      '}',
      'export async function two(cook: { units: string }) {',
      "  return client.responses.create({ model: 'm', input: build({ url: 'x.com', title: cook.units }) });",
      '}',
    ].join('\n'),
  });
  assert.equal(renderPrompt(r.calls[0].prompt), '[user|input]\n⟦built by a function call: build(page)⟧');
  assert.equal(renderPrompt(r.calls[1].prompt), '[user|input]\nPage {{cook.units}} at x.com');
});

test('a helper with a branch anywhere in its body is not evaluated', async () => {
  const r = await scan({
    'src/ai.ts': [
      "import OpenAI from 'openai';",
      'const client = new OpenAI();',
      'function describe(call: { title: string; people: string[] }) {',
      "  const names = () => call.people.join(', ') || 'nobody';",
      '  return `Call: ${call.title} with ${names()}`;',
      '}',
      'function plain(call: { title: string }) {',
      "  const label = 'Call';",
      '  return `${label}: ${call.title}`;',
      '}',
      'export async function run(call: { title: string; people: string[] }) {',
      "  await client.responses.create({ model: 'm', instructions: 'Sum up.', input: describe(call) });",
      "  return client.responses.create({ model: 'm', instructions: 'Sum up.', input: plain(call) });",
      '}',
    ].join('\n'),
  });
  assert.equal(renderPrompt(r.calls[0].prompt), '[instructions|instructions]\nSum up.\n---\n[user|input]\n⟦built by a function call: describe(call)⟧');
  assert.equal(renderPrompt(r.calls[1].prompt), '[instructions|instructions]\nSum up.\n---\n[user|input]\n{{label}}: {{call.title}}');
});

test("a member of a helper's result that it cannot read is shown as the caller writes it", async () => {
  const r = await scan({
    'src/repo.ts': [
      'declare const db: any;',
      'export async function getPlan(id: string) {',
      '  const row = await db.find(id);',
      '  return { id, people: Math.max(...row.days), units: row.units };',
      '}',
    ].join('\n'),
    'src/ai.ts': [
      "import OpenAI from 'openai';",
      "import { getPlan } from './repo';",
      'const client = new OpenAI();',
      'export async function run(planId: string) {',
      '  const plan = await getPlan(planId);',
      "  return client.responses.create({ model: 'm', input: `People: ${plan.people}, id ${plan.id}` });",
      '}',
    ].join('\n'),
  });
  assert.equal(renderPrompt(r.calls[0].prompt), '[user|input]\nPeople: {{plan.people}}, id {{plan.id}}');
});

test('a client made by a package that is not an AI SDK is no AI call, even through a lazy getter', async () => {
  const r = await scan({
    'src/sms.js': [
      "const twilio = require('twilio');",
      'let client = null;',
      'function rest() {',
      '  client ??= twilio(process.env.SID, process.env.TOKEN);',
      '  return client;',
      '}',
      'async function sendSms(to, body) {',
      "  await rest().messages.create({ to, from: '+1555', body });",
      '}',
      'module.exports = { sendSms };',
    ].join('\n'),
    'src/claude.js': [
      "const Anthropic = require('@anthropic-ai/sdk');",
      'let client;',
      'function getClient() {',
      '  if (!client) client = new Anthropic();',
      '  return client;',
      '}',
      'async function ask(q) {',
      "  return getClient().messages.create({ model: 'claude-sonnet-4-5', max_tokens: 99, system: 'Be brief.', messages: [] });",
      '}',
      'module.exports = { ask };',
    ].join('\n'),
  });
  assert.deepEqual(r.calls.map((c) => [c.file, c.api.id]), [['src/claude.js', 'anthropic.messages.create']]);
  assert.deepEqual(r.issues.filter((i) => i.file === 'src/sms.js'), []);
});

test('a Realtime address opened through a helper in the file whose events are read is no warning', async () => {
  const r = await scan({
    'src/config.js': "module.exports = { realtime: { url: 'wss://api.openai.com/v1/realtime', model: 'gpt-realtime' } };\n",
    'src/session.js': [
      "const WebSocket = require('ws');",
      "const config = require('./config');",
      'class Session {',
      '  constructor(open = (url) => new WebSocket(url)) { this.open = open; }',
      '  start() {',
      '    this.socket = this.open(`${config.realtime.url}?model=${config.realtime.model}`);',
      "    this.socket.send(JSON.stringify({ type: 'session.update', session: { instructions: 'Greet the caller.' } }));",
      '  }',
      '}',
      'module.exports = { Session };',
    ].join('\n'),
    'src/other.js': "const URL = 'wss://api.openai.com/v1/realtime';\nmodule.exports = { URL };\n",
  });
  assert.equal(r.calls.length, 1);
  assert.deepEqual(r.issues.filter((i) => i.kind === 'possible-call').map((i) => i.file), ['src/other.js']);
});
