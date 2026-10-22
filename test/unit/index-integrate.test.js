'use strict';

// core/index.js end to end with the real analyzers and catalog, on temp folders (never the
// corpus): the merge rules added during integration.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const core = require('../../src/core/index.js');

/**
 * A temp project folder with the given files, removed after the test.
 * @param {object} t
 * @param {Record<string, string>} tree
 * @returns {string}
 */
function project(t, tree) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-index-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test('sharedBy links every reading of one literal, whole or in parts (SPEC 2: same file + byte range)', async (t) => {
  const root = project(t, {
    'a.py': [
      'from anthropic import Anthropic',
      'client = Anthropic()',
      'SYS = "Hi {name}, welcome."',
      'def whole():',
      '    return client.messages.create(model="m", max_tokens=9, system=SYS, messages=[])',
      'def parts(n):',
      '    return client.messages.create(model="m", max_tokens=9, system=SYS.format(name=n), messages=[])',
      '',
    ].join('\n'),
    'b.ts': [
      "import OpenAI from 'openai';",
      'const client = new OpenAI();',
      "const NOTE = '  Be brief.  ';",
      "export const plain = () => client.responses.create({ model: 'm', instructions: NOTE });",
      "export const trimmed = () => client.responses.create({ model: 'm', instructions: NOTE.trim() });",
      '',
    ].join('\n'),
  });
  const inv = await core.scanProject(root);
  const byLine = (file, line) => inv.calls.find((c) => c.file === file && c.line === line);
  const texts = (call) => call.prompt.parts.flatMap((p) => p.segments).filter((s) => s.type === 'text');
  const [whole, parts] = [byLine('a.py', 5), byLine('a.py', 7)];
  assert.deepEqual(texts(whole).map((s) => s.value), ['Hi {name}, welcome.']);
  assert.deepEqual(texts(parts).map((s) => s.value), ['Hi ', ', welcome.']);
  assert.deepEqual(texts(whole)[0].sharedBy, [parts.id]);
  for (const s of texts(parts)) assert.deepEqual(s.sharedBy, [whole.id]);
  const [plain, trimmed] = [byLine('b.ts', 4), byLine('b.ts', 5)];
  assert.deepEqual(texts(plain)[0].sharedBy, [trimmed.id]);
  assert.deepEqual(texts(trimmed)[0].sharedBy, [plain.id]);
});

test('a call that passes none of its prompt arguments is listed with no parts and no read-failure issue', async (t) => {
  // fix-core: it was read completely and sends no prompt (a transcription with no prompt)
  const root = project(t, {
    'hear.py': 'from openai import OpenAI\nclient = OpenAI()\ndef hear(f):\n    return client.audio.transcriptions.create(file=f, model="whisper-1")\n'
      + 'def hear2(f):\n    return client.audio.transcriptions.create(file=f, model="whisper-1", prompt=None)\n',
    'hear.js': "import OpenAI from 'openai';\nconst client = new OpenAI();\nexport const hear = (f) => client.audio.transcriptions.create({ file: f, model: 'whisper-1' });\n"
      + "export const hear2 = (f) => client.audio.transcriptions.create({ file: f, model: 'whisper-1', prompt: undefined });\n",
  });
  const inv = await core.scanProject(root);
  assert.equal(inv.calls.length, 4);
  for (const call of inv.calls) assert.deepEqual(call.prompt.parts, []);
  assert.deepEqual(inv.issues, []);
});

test('arguments that may carry a prompt (*args, **kwargs, a spread) make a dynamic part, never an empty prompt', async (t) => {
  const root = project(t, {
    'hear.py': 'from openai import OpenAI\nclient = OpenAI()\ndef hear(*args):\n    return client.audio.transcriptions.create(*args)\n'
      + 'def hear2(f, **kw):\n    return client.audio.transcriptions.create(file=f, model="w", **kw)\n',
    'hear.js': "import OpenAI from 'openai';\nconst client = new OpenAI();\nexport const hear = (f, extra) => client.audio.transcriptions.create({ file: f, model: 'w', ...extra });\n",
  });
  const inv = await core.scanProject(root);
  assert.equal(inv.calls.length, 3);
  for (const call of inv.calls) {
    assert.equal(call.prompt.parts.length, 1, call.file + ':' + call.line);
    assert.equal(call.prompt.parts[0].segments[0].type, 'dynamic');
  }
  assert.match(inv.calls.find((c) => c.file === 'hear.py' && c.line === 4).prompt.parts[0].segments[0].reason, /may be passed through \*args/);
});

test('names: a route handler is named after its route, an unnamed callback after the wrapper it calls', async (t) => {
  const root = project(t, {
    'src/app/api/meal-plan/(chat)/chat/route.ts': [
      'import Anthropic from \'@anthropic-ai/sdk\';',
      'const client = new Anthropic();',
      'export async function POST(req: Request) {',
      '  return client.messages.create({ model: \'m\', max_tokens: 9, messages: [{ role: \'user\', content: \'Plan my week.\' }] });',
      '}',
      '',
    ].join('\n'),
    'src/ai.ts': [
      'import Anthropic from \'@anthropic-ai/sdk\';',
      'const client = new Anthropic();',
      'export async function rewriteSelection(text: string) {',
      '  return client.messages.create({ model: \'m\', max_tokens: 9, messages: [{ role: \'user\', content: text }] });',
      '}',
      '',
    ].join('\n'),
    'src/server.ts': [
      'import { rewriteSelection } from \'./ai\';',
      'declare const router: { post(path: string, f: (req: any) => unknown): void };',
      'router.post(\'/rewrite\', async (req) => rewriteSelection(req.body.text));',
      '',
    ].join('\n'),
  });
  const inv = await core.scanProject(root);
  const at = (file) => inv.calls.filter((c) => c.file === file).map((c) => c.name);
  assert.deepEqual(at('src/app/api/meal-plan/(chat)/chat/route.ts'), ['Meal plan chat']);
  assert.deepEqual(at('src/server.ts'), ['Rewrite selection']);
});
