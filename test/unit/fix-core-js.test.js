'use strict';

/**
 * JS/TS rules added by the fix-core task (notes/fix-core.md): each test is one review finding.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { scanFiles, callAt } = require('../helpers/scan-temp');

const SVC = `const OpenAI = require('openai');
class Svc {
  constructor() { this.client = new OpenAI(); }
  async searchWeb(query) {
    return this.client.responses.create({ model: 'gpt-5.4-mini', instructions: 'Answer briefly.', input: query });
  }
}
module.exports = { Svc };
`;

test('a method wrapper is followed through a helper that sets another member of the object', async () => {
  const out = await scanFiles({
    'src/svc.js': SVC,
    'test/svc.test.js': `const OpenAI = require('openai');
const { Svc } = require('../src/svc');
function services() { const svc = new Svc(); svc.client = new OpenAI(); return { svc, logs: [] }; }
async function run() { const { svc } = services(); await svc.searchWeb('leafs score last night'); }
`,
  });
  const site = callAt(out, 'test/svc.test.js:4');
  assert.equal(site.kind, 'wrapper');
  assert.equal(site.render, '[instructions|instructions]\nAnswer briefly.\n---\n[user|input]\nleafs score last night');
  assert.deepEqual(out.calls.map((c) => c.at), ['test/svc.test.js:4']);
});

test('a member set on the object is not read from the class', async () => {
  const out = await scanFiles({
    'src/svc.js': SVC,
    'test/svc.test.js': `const { Svc } = require('../src/svc');
function services() { const svc = new Svc(); svc.searchWeb = async () => null; return { svc }; }
async function run() { const { svc } = services(); await svc.searchWeb('hello'); }
`,
  });
  // the replaced method is not Svc.searchWeb: its own site stays, with the placeholder
  assert.deepEqual(out.calls.map((c) => c.at), ['src/svc.js:5']);
  assert.match(callAt(out, 'src/svc.js:5').render, /\{\{query\}\}/);
});

test('a method called once as this.F() and once on an untraceable receiver keeps its own site, with an issue', async () => {
  const out = await scanFiles({
    'svc.js': `const OpenAI = require('openai');
class Svc {
  constructor() { this.client = new OpenAI(); }
  ask(prompt) { return this.client.responses.create({ model: 'gpt-5.4-mini', input: prompt }); }
  hello() { return this.ask('Say hello.'); }
}
function use(svc) { return svc.ask('Summarise this.'); }
module.exports = { Svc, use };
`,
  });
  assert.deepEqual(out.calls.map((c) => c.at), ['svc.js:4', 'svc.js:5']);
  assert.equal(callAt(out, 'svc.js:4').render, '[user|input]\n{{prompt}}');
  assert.equal(callAt(out, 'svc.js:5').render, '[user|input]\nSay hello.');
  const issue = out.issues.find((i) => i.at === 'svc.js:7');
  assert.ok(issue, JSON.stringify(out.issues));
  assert.equal(issue.kind, 'possible-call');
  assert.match(issue.message, /Svc\.ask/);
});

/**
 * The instructions render of a one-call file whose body is `code`.
 * @param {string} code  statements that end by calling send()
 * @returns {Promise<string>}
 */
async function instructionsAfter(code) {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
const client = new OpenAI();
${code}
`,
  });
  assert.equal(out.calls.length, 1, JSON.stringify(out.calls.map((c) => c.render)));
  return out.calls[0].render.split('\n---\n')[0];
}

test('var declared inside a block is read only after it in that block', async () => {
  const send = "client.responses.create({ model: 'm', instructions: greeting, input: 'x' });";
  assert.equal(await instructionsAfter(`function f(french) {\n  if (french) { var greeting = 'Bonjour !'; }\n  return ${send}\n}`),
    '[instructions|instructions]\n⟦depends on a condition: greeting⟧');
  assert.equal(await instructionsAfter(`function f(french) {\n  if (french) { var greeting = 'Bonjour !'; return ${send} }\n}`),
    '[instructions|instructions]\nBonjour !');
  for (const block of ['while (go()) { var greeting = \'Hi\'; }', 'switch (k) { case 1: var greeting = \'Hi\'; }',
    'try { var greeting = \'Hi\'; } catch (e) {}', 'if (Math.random() > 2) { var greeting = \'never\'; }']) {
    assert.equal(await instructionsAfter(`${block}\n${send}`), '[instructions|instructions]\n⟦depends on a condition: greeting⟧', block);
  }
  assert.equal(await instructionsAfter(`for (var greeting of ['a', 'b']) {}\n${send}`), '[instructions|instructions]\n⟦built in a loop: greeting⟧');
  assert.equal(await instructionsAfter(`var greeting = 'Top level.';\n${send}`), '[instructions|instructions]\nTop level.');
});

test('number operators fold on two known numbers, not on BigInts or unknowns', async () => {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
const client = new OpenAI();
function f(n) {
  return client.responses.create({ model: 'm', instructions: 'x' + 2 ** 3 + ' ' + (7 - 2) + ' ' + 6 / 4 + ' ' + 7 % 4 + ' ' + 3 * 0.1, input: 'y' + n * 2 });
}
`,
  });
  assert.equal(out.calls[0].render, '[instructions|instructions]\nx8 5 1.5 3 0.30000000000000004\n---\n[user|input]\ny⟦only known when the app runs: n * 2⟧');
});

test('calling an arrow or a method without `this` on an object literal does not change it; a method using `this` may', async () => {
  const head = `const OpenAI = require('openai');
const client = new OpenAI();
`;
  const send = (expr) => `function go(doc) { return client.responses.create({ model: 'm', instructions: ${expr}, input: doc }); }\n`;
  let out = await scanFiles({ 'a.js': `${head}const B = { sum: (t) => 'Sum: ' + t, cls(l) { return 'Class ' + l; } };\n${send("B.cls('spam') + ' ' + B.sum('x')")}` });
  assert.equal(out.calls[0].render.split('\n---\n')[0], '[instructions|instructions]\nClass spam Sum: x');
  out = await scanFiles({ 'a.js': `${head}const B = { text: 'Old.', reset() { this.text = 'New.'; return ''; } };\nB.reset();\n${send('B.text')}` });
  assert.match(out.calls[0].render.split('\n---\n')[0], /^\[instructions\|instructions\]\n⟦.*: B\.text⟧$/);
});

test('a member of an exported object changed in another module is dynamic; untouched members stay text', async () => {
  const files = {
    'src/prompts.js': "exports.TONES = { warm: 'Be warm.', formal: 'Be formal.' };\n",
    'src/bot.js': `const OpenAI = require('openai');
const { TONES } = require('./prompts');
const client = new OpenAI();
function go(q) { return client.responses.create({ model: 'm', instructions: TONES.warm + ' ' + TONES.formal, input: q }); }
`,
  };
  let out = await scanFiles(files);
  assert.equal(out.calls[0].render.split('\n---\n')[0], '[instructions|instructions]\nBe warm. Be formal.');
  for (const writer of ["const { TONES } = require('./prompts');\nTONES.warm = 'Hot.';\n",
    "const P = require('./prompts');\nP.TONES.warm = 'Hot.';\n",
    "const { TONES } = require('./prompts');\nObject.assign(TONES, { warm: 'Hot.' });\n"]) {
    out = await scanFiles({ ...files, 'src/setup.js': writer });
    assert.match(out.calls[0].render.split('\n---\n')[0], /^\[instructions\|instructions\]\n⟦[^⟧]*: TONES\.warm⟧ /, writer);
  }
});

test('a static field written outside the class body, or through `this` in a static method, is dynamic', async () => {
  const head = "const OpenAI = require('openai');\nconst client = new OpenAI();\n";
  const send = (expr) => `function go(q) { return client.responses.create({ model: 'm', instructions: ${expr}, input: q }); }\n`;
  let out = await scanFiles({ 'a.js': `${head}class G { static R = 'One.'; }\nG.R = 'Two.';\n${send('G.R')}` });
  assert.match(out.calls[0].render, /⟦assigned in more than one place: G\.R⟧/);
  out = await scanFiles({ 'a.js': `${head}class G { static R = 'One.'; static set() { this.R = 'Two.'; } }\n${send('G.R')}` });
  assert.match(out.calls[0].render, /⟦[^⟧]*: G\.R⟧/);
  out = await scanFiles({ 'a.js': `${head}class G { static R = 'One.'; }\n${send('G.R')}` });
  assert.equal(out.calls[0].render.split('\n---\n')[0], '[instructions|instructions]\nOne.');
  out = await scanFiles({
    'g.js': "class G { static R = 'One.'; }\nmodule.exports = { G };\n",
    'w.js': "const { G } = require('./g');\nG.R = 'Two.';\n",
    'a.js': `${head}const { G } = require('./g');\n${send('G.R')}`,
  });
  assert.match(out.calls[0].render, /⟦[^⟧]*: G\.R⟧/);
});

test('an SDK method written as an element access with a literal key is matched', async () => {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
const client = new OpenAI();
client.chat.completions['create']({ model: 'm', messages: [{ role: 'user', content: 'One.' }] });
client.chat.completions[\`create\`]({ model: 'm', messages: [{ role: 'user', content: 'Two.' }] });
`,
  });
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [
    ['a.js:3', '[user|messages[0].content]\nOne.'], ['a.js:4', '[user|messages[0].content]\nTwo.']]);
});

test('HTTP URLs are read through templates, constants, new URL() and an axios instance baseURL', async () => {
  const body = (t) => `{ method: 'POST', body: JSON.stringify({ model: 'm', max_tokens: 5, messages: [{ role: 'user', content: '${t}' }] }) }`;
  const out = await scanFiles({
    'a.js': `const axios = require('axios');
const BASE = 'https://api.anthropic.com';
const api = axios.create({ baseURL: 'https://api.openai.com/v1/' });
function a() { return fetch(\`\${BASE}/v1/messages\`, ${body('Two.')}); }
function b() { const url = \`\${BASE}/v1/messages\`; return fetch(url, ${body('Three.')}); }
function c() { return fetch(new URL('/v1/messages', BASE), ${body('Four.')}); }
function d() { return api.post('/chat/completions', { model: 'm', messages: [{ role: 'user', content: 'Five.' }] }); }
`,
  });
  assert.deepEqual(out.calls.map((c) => [c.at, c.api, c.render]), [
    ['a.js:4', 'anthropic.http', '[user|body.messages[0].content]\nTwo.'],
    ['a.js:5', 'anthropic.http', '[user|body.messages[0].content]\nThree.'],
    ['a.js:6', 'anthropic.http', '[user|body.messages[0].content]\nFour.'],
    ['a.js:7', 'openai.http', '[user|body.messages[0].content]\nFive.'],
  ]);
  assert.deepEqual(out.issues, []);
});

test('a URL whose path is only known at runtime is not taken to be the base host', async () => {
  const out = await scanFiles({
    'a.js': `const BASE = 'https://api.anthropic.com';
function c(path) { return fetch(new URL(path, BASE), { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi.' }] }) }); }
`,
  });
  assert.deepEqual(out.calls, []);
  // never silent: the host literal nothing accounts for is reported
  assert.deepEqual(out.issues.map((i) => [i.at, i.kind]), [['a.js:1', 'possible-call']]);
});

test('objects exported without a variable are checked for changes too', async () => {
  const bot = (from, read) => `const OpenAI = require('openai');
${from}
const client = new OpenAI();
function go(q) { return client.responses.create({ model: 'm', instructions: ${read}, input: q }); }
`;
  const dyn = /^\[instructions\|instructions\]\n⟦[^⟧]*⟧ Be formal\.$/;
  let out = await scanFiles({
    'p.js': "exports.TONES = { warm: 'Be warm.', formal: 'Be formal.' };\nexports.TONES.warm = 'Hot.';\n",
    'bot.js': bot("const { TONES } = require('./p');", "TONES.warm + ' ' + TONES.formal"),
  });
  assert.match(out.calls[0].render.split('\n---\n')[0], dyn);
  out = await scanFiles({
    'p.js': "module.exports = { TONES: { warm: 'Be warm.', formal: 'Be formal.' } };\n",
    'w.js': "const p = require('./p');\np.TONES.warm = 'Hot.';\n",
    'bot.js': bot("const { TONES } = require('./p');", "TONES.warm + ' ' + TONES.formal"),
  });
  // only TONES.warm is changed: TONES.formal stays text
  assert.match(out.calls[0].render.split('\n---\n')[0], dyn);
  out = await scanFiles({
    'p.mjs': "export default { warm: 'Be warm.', formal: 'Be formal.' };\n",
    'w.mjs': "import T from './p.mjs';\nT.warm = 'Hot.';\n",
    'bot.mjs': "import OpenAI from 'openai';\nimport T from './p.mjs';\nconst client = new OpenAI();\n"
      + "export function go(q) { return client.responses.create({ model: 'm', instructions: T.warm + ' ' + T.formal, input: q }); }\n",
  });
  assert.match(out.calls[0].render.split('\n---\n')[0], dyn);
  out = await scanFiles({
    'p.mjs': "export default { warm: 'Be warm.', formal: 'Be formal.' };\n",
    'bot.mjs': "import OpenAI from 'openai';\nimport T from './p.mjs';\nconst client = new OpenAI();\n"
      + "export function go(q) { return client.responses.create({ model: 'm', instructions: T.warm + ' ' + T.formal, input: q }); }\n",
  });
  assert.equal(out.calls[0].render.split('\n---\n')[0], '[instructions|instructions]\nBe warm. Be formal.');
});

test('a whole request passed in is dynamic at the wrapper, and read part by part where a caller builds it', async () => {
  const out = await scanFiles({
    'ai.js': `const OpenAI = require('openai');
async function createNotes(client, request) { return client.responses.create(request); }
module.exports = { createNotes };
`,
    'notes.js': `const OpenAI = require('openai');
const { createNotes } = require('./ai');
const client = new OpenAI();
function writeNotes(create) { return create({ instructions: 'Write notes.', input: 'x' }); }
writeNotes((request) => createNotes(client, request));
createNotes(client, { model: 'm', instructions: 'Summarise.', input: 'Meeting text.' });
`,
  });
  // every call of createNotes is seen, so its own site goes; the arrow passed as a callback keeps the parameter
  assert.deepEqual(out.calls.map((c) => c.at), ['notes.js:5', 'notes.js:6']);
  const own = callAt(out, 'notes.js:5');
  assert.equal(own.status, 'unresolved');
  assert.equal(own.render, '[*|arg0]\n⟦passed in whole, so its prompt parts are known only where the caller builds it: request⟧');
  assert.equal(callAt(out, 'notes.js:6').render, '[instructions|instructions]\nSummarise.\n---\n[user|input]\nMeeting text.');
});

test('a parameter of an outer curried arrow is followed to the calls of the outer function', async () => {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
const client = new OpenAI();
const hear = (file, opts) => client.audio.transcriptions.create({ file, model: 'w', ...opts });
const clip = (fields) => async () => hear('a.wav', { ...fields });
clip({ prompt: 'A Zoom meeting.' });
clip({ prompt: 'A phone call.' });
`,
  });
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [
    ['a.js:5', '[prompt|prompt]\nA Zoom meeting.'], ['a.js:6', '[prompt|prompt]\nA phone call.']]);
});

test('a wrapper that changes the object or array it is given is not read from the caller literal', async () => {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
const client = new OpenAI();
function ask(msgs) { msgs.push({ role: 'user', content: 'Pushed.' }); return client.chat.completions.create({ model: 'm', messages: msgs }); }
ask([{ role: 'system', content: 'Sys.' }]);
function ask1(o) { o.prompt = 'Changed.'; return client.responses.create({ model: 'm', input: o.prompt }); }
ask1({ prompt: 'Original1.' });
function ask2(o) { Object.assign(o, { prompt: 'X' }); return client.responses.create({ model: 'm', input: o.prompt }); }
ask2({ prompt: 'Original2.' });
function ask3(o) { delete o.prompt; return client.responses.create({ model: 'm', input: o.prompt }); }
ask3({ prompt: 'Original3.' });
function ask4(o) { mutate(o); return client.responses.create({ model: 'm', input: o.prompt }); }
ask4({ prompt: 'Original4.' });
function ask5({ prompt }) { return client.responses.create({ model: 'm', input: prompt }); }
ask5({ prompt: 'Five.' });
`,
  });
  assert.equal(callAt(out, 'a.js:4').render, '[system|messages[0].content]\nSys.\n---\n[user|messages[1].content]\nPushed.');
  for (const at of ['a.js:6', 'a.js:8', 'a.js:10', 'a.js:12']) {
    assert.equal(callAt(out, at).status, 'unresolved', at);
    assert.doesNotMatch(callAt(out, at).render, /Original/, at);
  }
  assert.equal(callAt(out, 'a.js:14').render, '[user|input]\nFive.');
});

/**
 * A monorepo with packages/llm (a wrapper) used by name from packages/app.
 * @param {object} rootJson  the root package.json
 * @param {object} llmJson  packages/llm/package.json
 * @returns {Record<string, string>}
 */
function monorepo(rootJson, llmJson) {
  return {
    'package.json': JSON.stringify(rootJson),
    'packages/llm/package.json': JSON.stringify(llmJson),
    'packages/llm/src/index.ts': "import OpenAI from 'openai';\nconst client = new OpenAI();\nexport function ask(q: string) {\n  return client.responses.create({ model: 'm', input: q });\n}\n",
    'packages/app/src/main.ts': "import { ask } from '@acme/llm';\nask('From the app.');\n",
  };
}

test('a workspace package imported by name is followed when its entry is a source file in the project', async () => {
  let out = await scanFiles(monorepo({ workspaces: ['packages/*'] }, { name: '@acme/llm', main: 'src/index.ts' }));
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [['packages/app/src/main.ts:2', '[user|input]\nFrom the app.']]);
  out = await scanFiles(monorepo({ workspaces: { packages: ['packages/**'] } }, { name: '@acme/llm', exports: { '.': { import: './src/index.ts', types: './src/index.d.ts' } } }));
  assert.deepEqual(out.calls.map((c) => c.at), ['packages/app/src/main.ts:2']);
  // not followed (the wrapper's own call site stays): no workspaces, a built entry, entries that differ by condition
  for (const [root, llm] of [[{}, { name: '@acme/llm', main: 'src/index.ts' }],
    [{ workspaces: ['packages/*'] }, { name: '@acme/llm', main: 'dist/index.js' }],
    [{ workspaces: ['packages/*'] }, { name: '@acme/llm', exports: { import: './src/index.ts', require: './src/other.ts' } }]]) {
    out = await scanFiles(monorepo(root, llm));
    assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [['packages/llm/src/index.ts:4', '[user|input]\n{{q}}']], JSON.stringify(llm));
  }
});

test('an unnamed default-export wrapper is followed through its default import', async () => {
  const out = await scanFiles({
    'llm.ts': "import OpenAI from 'openai';\nconst client = new OpenAI();\nexport default function (prompt: string) {\n  return client.responses.create({ model: 'm', input: prompt });\n}\n",
    'use.ts': "import ask from './llm';\nask('Default export.');\n",
  });
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [['use.ts:2', '[user|input]\nDefault export.']]);
});

test('a destructuring function that may change one member leaves the other members readable', async () => {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
const client = new OpenAI();
function respond({ instructions, input, signal }) {
  keep(signal);
  return client.responses.create({ model: 'm', instructions, input });
}
const request = { instructions: 'Be brief.', input: 'hi' };
respond(request);
respond({ ...request, input: 'again' });
`,
  });
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [
    ['a.js:8', '[instructions|instructions]\nBe brief.\n---\n[user|input]\nhi'],
    ['a.js:9', '[instructions|instructions]\nBe brief.\n---\n[user|input]\nagain'],
  ]);
});

test('a method called on a member that holds a class instance does not change the holder; on an array it may', async () => {
  const out = await scanFiles({
    'a.js': `const OpenAI = require('openai');
class Svc {
  constructor() { this.client = new OpenAI(); }
  ask(q) { return this.client.responses.create({ model: 'm', input: q }); }
}
function services() { const svc = new Svc(); return { svc, list: ['A.'] }; }
const plain = services();
plain.svc.ask('Through a member.');
plain.list.push('B.');
function go() { return new OpenAI().responses.create({ model: 'm', instructions: plain.list.join(' '), input: 'x' }); }
`,
  });
  assert.equal(callAt(out, 'a.js:8').render, '[user|input]\nThrough a member.');
  assert.match(callAt(out, 'a.js:10').render, /^\[instructions\|instructions\]\n⟦[^⟧]*⟧/);
});

test('untraceable calls of a method name are grouped into one issue per file; platform globals are left out', async () => {
  const out = await scanFiles({
    'svc.js': `const OpenAI = require('openai');
class Svc {
  constructor() { this.client = new OpenAI(); }
  speak(text) { return this.client.audio.speech.create({ model: 'm', voice: 'v', input: text }); }
}
module.exports = { Svc };
`,
    'use.js': `function a(out) { out.speak('One.'); }
function b(out) { out.speak('Two.'); }
function c(u) { speechSynthesis.speak(u); }
`,
  });
  assert.deepEqual(out.calls.map((c) => c.at), ['svc.js:4']);
  assert.deepEqual(out.issues.map((i) => [i.at, i.kind]), [['use.js:1', 'possible-call']]);
  assert.match(out.issues[0].message, /^These 2 calls \(lines 1, 2\) may call Svc\.speak \(svc\.js:4\).*`out` is\. The prompt is listed at svc\.js:4/);
});
