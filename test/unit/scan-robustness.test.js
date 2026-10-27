'use strict';

// Fixes found by scanning 30 synthetic codebases and the owner's own projects (2026-10-26):
// each case below used to show no prompt, the wrong text, or stop the reader.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanProject } = require('../../src/core/index');
const { renderPrompt } = require('../../src/core/model');

/** Scans a throwaway project made of `files` (path → text) and returns the inventory. */
async function scanFiles(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-robust-'));
  try {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    }
    return await scanProject(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const where = (inv) => inv.calls.map((c) => `${c.file}:${c.line} ${c.api.id}`);

test('a file that only runs an agent imported from another file is read (Python and JS)', async () => {
  const inv = await scanFiles({
    'pkg/__init__.py': '',
    'pkg/agents.py': 'from pydantic_ai import Agent\n\ndigest = Agent("openai:gpt-5", system_prompt="You write the weekly digest.")\n',
    'pkg/jobs.py': 'from pkg.agents import digest\n\n\ndef weekly():\n    return digest.run_sync("Write it.")\n',
    'web/agents.ts': "import { Agent } from '@mastra/core/agent';\nexport const scout = new Agent({ name: 'scout', instructions: 'Find locations.', model: 'openai/gpt-5' });\n",
    'web/server.ts': "import { scout } from './agents';\nexport async function go() {\n  return scout.generate('Find a beach.');\n}\n",
  });
  assert.deepEqual(where(inv), [
    'pkg/agents.py:3 pydantic_ai.Agent',
    'pkg/jobs.py:5 pydantic_ai.Agent.run',
    'web/agents.ts:2 mastra.Agent',
    'web/server.ts:3 mastra.Agent.generate',
  ]);
});

test('a file with a one-word method call but no import from AI code is still not read', async () => {
  const inv = await scanFiles({
    'app/ai.py': 'from anthropic import Anthropic\nclient = Anthropic()\n',
    'app/db.py': 'import sqlite3\n\n\ndef run(q):\n    return sqlite3.connect("x").execute(q).run()\n',
  });
  assert.deepEqual(where(inv), []);
  assert.equal(inv.files.find((f) => f.path === 'app/db.py').ai, false);
});

test('a generic class with its type argument, Agent[Guest](...), is an agent', async () => {
  const inv = await scanFiles({
    'bot.py': 'from agents import Agent\n\nspa = Agent[dict](name="Spa", instructions="Book spa treatments for guests.")\n',
  });
  assert.deepEqual(where(inv), ['bot.py:3 openai.agents.Agent']);
  assert.match(renderPrompt(inv.calls[0].prompt), /Book spa treatments for guests\./);
});

test('a sibling workspace package (libs/<member>/pyproject.toml) is read; an SDK name never is', async () => {
  const inv = await scanFiles({
    'libs/prompts/pyproject.toml': '[project]\nname = "shared-prompts"\n',
    'libs/prompts/shared_prompts/__init__.py': 'VOICE = "Write like a calm, competent person."\n',
    'services/support/pyproject.toml': '[project]\nname = "support"\n',
    'services/support/support/__init__.py': '',
    'services/support/support/api.py': 'from anthropic import Anthropic\nfrom shared_prompts import VOICE\n\nclient = Anthropic()\nclient.messages.create(model="m", max_tokens=5, system=VOICE, messages=[{"role": "user", "content": "Hi"}])\n',
  });
  assert.equal(inv.calls.length, 1);
  assert.equal(inv.calls[0].prompt.status, 'complete');
  assert.match(renderPrompt(inv.calls[0].prompt), /Write like a calm, competent person\./);
});

test('Bedrock invoke_model and InvokeModelCommand bodies built with json.dumps / JSON.stringify are read', async () => {
  const inv = await scanFiles({
    'a.py': 'import json\nimport boto3\n\nbr = boto3.client("bedrock-runtime")\nbr.invoke_model(modelId="m", body=json.dumps({"system": "Be brief.", "messages": [{"role": "user", "content": "Hi"}]}))\n',
    'b.js': "const { InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');\nmodule.exports = new InvokeModelCommand({ modelId: 'm', body: JSON.stringify({ prompt: 'Write a haiku.' }) });\n",
  });
  assert.deepEqual(inv.calls.map((c) => renderPrompt(c.prompt)), [
    '[system|body.system]\nBe brief.\n---\n[user|body.messages[0].content]\nHi',
    '[user|body.prompt]\nWrite a haiku.',
  ]);
});

test('a request body the scanner cannot open is shown once, not once per field the API reads', async () => {
  const inv = await scanFiles({
    'a.py': 'import requests\n\n\ndef send(body):\n    return requests.post("https://api.openai.com/v1/responses", data=body)\n',
  });
  assert.equal(inv.calls.length, 1);
  assert.deepEqual(inv.calls[0].prompt.parts.map((p) => p.slot), ['body']);
});

test('a wrapper reading a member of a parameter passed on from another file shows that member, from the right file', async () => {
  const inv = await scanFiles({
    'src/h/ask.ts': "import Anthropic from '@anthropic-ai/sdk';\nexport async function handleAsk(env: { NAME: string }, q: string) {\n  const client = new Anthropic();\n  return client.messages.create({ model: 'm', max_tokens: 10, system: `Help for ${env.NAME}.`, messages: [{ role: 'user', content: q }] });\n}\n",
    'src/index.ts': "import { handleAsk } from './h/ask';\nexport default {\n  async fetch(request: Request, env: { NAME: string }) {\n    return handleAsk(env, 'hi');\n  },\n};\n",
  });
  assert.deepEqual(inv.issues, []);
  assert.deepEqual(inv.calls.map((c) => renderPrompt(c.prompt)), ['[system|system]\nHelp for {{env.NAME}}.\n---\n[user|messages[0].content]\nhi']);
});

test('a string systemPrompt for the Claude Agent SDK is one part, with no runtime part beside it', async () => {
  const inv = await scanFiles({
    'g.ts': "import { query } from '@anthropic-ai/claude-agent-sdk';\nconst SYSTEM = 'You plan trips.';\nexport function go() {\n  return query({ prompt: 'Plan Lisbon.', options: { systemPrompt: SYSTEM } });\n}\n",
  });
  assert.equal(inv.calls.length, 1);
  assert.equal(inv.calls[0].prompt.status, 'complete');
});

test('a mutable default argument read through a call back into the same method does not stop the reader', async () => {
  const inv = await scanFiles({
    'bot.py': [
      'from anthropic import Anthropic',
      'client = Anthropic()',
      '',
      '',
      'class Bot:',
      '    def ask(self, history=[]):',
      '        if len(history) > 3:',
      '            return self.ask(history[1:])',
      '        history.append("x")',
      '        return client.messages.create(model="m", max_tokens=5, messages=[{"role": "user", "content": "Hi"}])',
      '',
    ].join('\n'),
  });
  assert.deepEqual(inv.issues.filter((i) => i.kind === 'parse-error' || i.kind === 'read-error'), []);
  assert.equal(inv.calls.length, 1);
});
