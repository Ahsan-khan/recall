'use strict';

/**
 * Python rules added by the fix-core task (notes/fix-core.md). Most review findings also have an
 * adversarial corpus case (test/corpus/adversarial/python); these cover the rest and the edges.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { scanFiles, callAt } = require('../helpers/scan-temp');

const HEAD = 'import anthropic\nclient = anthropic.Anthropic()\n';
const BS = String.fromCharCode(92);

/**
 * The system render of a file `HEAD + body` with one call.
 * @param {string} body
 * @param {Record<string, string>} [more]
 * @returns {Promise<{system: string, out: object}>}
 */
async function systemOf(body, more = {}) {
  const out = await scanFiles({ 'app.py': HEAD + body, ...more });
  const call = out.calls.find((c) => c.at.startsWith('app.py'));
  assert.ok(call, JSON.stringify(out.calls.map((c) => c.at)));
  return { system: call.render.split('\n---\n')[0], out };
}

test('a line break inside a one-line string is a parse error; a backslash-newline is not', async () => {
  let out = await scanFiles({ 'bad.py': HEAD + 'client.messages.create(model="m", max_tokens=5, system="Apps: \n", messages=[])\n' });
  assert.deepEqual(out.issues.map((i) => [i.kind, i.at]), [['parse-error', 'bad.py:3']]);
  for (const s of out.calls[0].call.prompt.parts[0].segments) assert.ok(s.type !== 'text' || s.editable === false, JSON.stringify(s));
  out = await scanFiles({ 'bad.py': (HEAD + 'client.messages.create(model="m", max_tokens=5, system="A\nB", messages=[])\n').replace(/\n/g, '\r\n') });
  assert.deepEqual(out.issues.map((i) => i.kind), ['parse-error']);
  out = await scanFiles({ 'ok.py': HEAD + 'client.messages.create(model="m", max_tokens=5, system="A' + BS + '\nB", messages=[])\n' });
  assert.deepEqual(out.issues, []);
  assert.equal(out.calls[0].render, '[system|system]\nAB');
  out = await scanFiles({ 'ok.py': HEAD + 'x = 1\nclient.messages.create(model="m", max_tokens=5, system=f"A {x +\n 1} B", messages=[])\n' });
  assert.deepEqual(out.issues, [], 'a line break inside an f-string field is allowed (3.12)');
  out = await scanFiles({ 'ok.py': HEAD + 'client.messages.create(model="m", max_tokens=5, system="""A\nB""", messages=[])\n' });
  assert.deepEqual(out.issues, []);
});

test('a method call on a receiver the scanner cannot trace gets a possible-call issue', async () => {
  const out = await scanFiles({
    'voice/llm.py': 'import anthropic\nclass Interp:\n    def __init__(self):\n        self.client = anthropic.Anthropic()\n'
      + '    def pick_app(self, command):\n        return self.client.beta.messages.create(model="m", max_tokens=5, messages=[{"role": "user", "content": command}])\n',
    'voice/assistant.py': 'class Assistant:\n    def __init__(self, interpreter):\n        self.interpreter = interpreter\n'
      + '    def handle(self, command):\n        return self.interpreter.pick_app(command)\n',
  });
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [['voice/llm.py:6', '[user|messages[0].content]\n{{command}}']]);
  assert.deepEqual(out.issues.map((i) => [i.at, i.kind]), [['voice/assistant.py:5', 'possible-call']]);
  assert.match(out.issues[0].message, /Interp\.pick_app \(voice\/llm\.py:5\).*`self\.interpreter`.*voice\/llm\.py:6/);
});

test('module-level calls are named after the variable they are assigned to', async () => {
  const out = await scanFiles({
    'crew.py': 'from crewai import Agent, Task\nwriter = Agent(role="Writer", goal="Write.", backstory="You write.")\n'
      + 'docs_task = Task(description="Document it.", expected_output="A doc.", agent=writer)\nTask(description="Loose.", expected_output="x")\n',
  });
  assert.deepEqual(out.calls.map((c) => c.name), ['Writer', 'Docs task', 'Crew']);
});

test('a class whose base comes from a package may set attributes from the constructor', async () => {
  const { system } = await systemOf('from somelib import LibBase\nclass Cfg(LibBase):\n    system = "Default."\n'
    + 'client.messages.create(model="m", max_tokens=5, system=Cfg(system="Custom.").system, messages=[])\n');
  assert.match(system, /^\[system\|system\]\n⟦may be set when the object is created: /);
  const plain = await systemOf('class Cfg:\n    system = "Default."\nclient.messages.create(model="m", max_tokens=5, system=Cfg().system, messages=[])\n');
  assert.equal(plain.system, '[system|system]\nDefault.');
});

test('setattr(self, ...) in a method makes the attribute dynamic', async () => {
  for (const write of ['setattr(self, "system", s)', 'object.__setattr__(self, "system", s)', 'setattr(self, name, s)']) {
    const { system } = await systemOf(`class Cfg:\n    system = "Default."\n    def set(self, s, name="system"):\n        ${write}\n`
      + '    def go(self):\n        return client.messages.create(model="m", max_tokens=5, system=self.system, messages=[])\n');
    assert.match(system, /^\[system\|system\]\n⟦set on the object when the code runs: self\.system⟧$/, write);
  }
});

test('an SDK method kept under another name: its calls are read; another use of it gets an issue', async () => {
  let out = await scanFiles({ 'app.py': HEAD + 'create = client.messages.create\ncreate(model="m", max_tokens=5, system="Alias.", messages=[])\n' });
  assert.deepEqual(out.calls.map((c) => [c.at, c.render]), [['app.py:4', '[system|system]\nAlias.']]);
  assert.deepEqual(out.issues, []);
  out = await scanFiles({ 'app.py': HEAD + 'create = client.messages.create\nrun_later(create)\n' });
  assert.deepEqual(out.issues.map((i) => [i.at, i.kind]), [['app.py:3', 'unresolved-call']]);
  out = await scanFiles({ 'app.py': HEAD + 'import asyncio\nasync def f():\n    await asyncio.to_thread(\n        client.messages.create, model="m", max_tokens=5, system="T.", messages=[])\n' });
  assert.deepEqual(out.issues.map((i) => [i.at, i.kind]), [['app.py:5', 'unresolved-call']]);
  assert.match(out.issues[0].message, /to asyncio\.to_thread\(\)/);
});

test('a star import of a module outside the project after a binding may replace it', async () => {
  const { system } = await systemOf('SYSTEM = "Mine."\nfrom outside_overrides import *\nclient.messages.create(model="m", max_tokens=5, system=SYSTEM, messages=[])\n');
  assert.equal(system, '[system|system]\n⟦may be replaced by from outside_overrides import *: SYSTEM⟧');
  const before = await systemOf('from outside_overrides import *\nSYSTEM = "Mine."\nclient.messages.create(model="m", max_tokens=5, system=SYSTEM, messages=[])\n');
  assert.equal(before.system, '[system|system]\nMine.', 'a star import before the binding is overwritten by it');
});

test('a sub-project with pyproject.toml is resolved from a folder opened above it', async () => {
  const out = await scanFiles({
    'apps/bot/pyproject.toml': '[project]\nname = "bot"\n',
    'apps/bot/src/botpkg/__init__.py': '',
    'apps/bot/src/botpkg/prompts.py': 'SYSTEM = "From the sub-project."\n',
    'apps/bot/scripts/run.py': HEAD + 'from botpkg.prompts import SYSTEM\nclient.messages.create(model="m", max_tokens=5, system=SYSTEM, messages=[])\n',
  });
  assert.equal(callAt(out, 'apps/bot/scripts/run.py:4').render, '[system|system]\nFrom the sub-project.');
});

test('the folder above a package is an import root for files inside the package', async () => {
  const out = await scanFiles({
    'svc/llm/__init__.py': '', 'svc/llm/texts.py': 'SYSTEM = "Top package."\n',
    'svc/features/__init__.py': '',
    'svc/features/job.py': HEAD + 'from llm.texts import SYSTEM\nclient.messages.create(model="m", max_tokens=5, system=SYSTEM, messages=[])\n',
  });
  assert.equal(callAt(out, 'svc/features/job.py:4').render, '[system|system]\nTop package.');
});

test('str.join and str.format only read the list or dict they are given', async () => {
  const { system } = await systemOf('class P:\n    RULES = ["A.", "B."]\n'
    + 'client.messages.create(model="m", max_tokens=5, system=" ".join(P.RULES) + " " + "{}".format(len(P.RULES)), messages=[])\n');
  assert.match(system, /^\[system\|system\]\nA\. B\. /);
});

test('a classmethod reached through an instance gets the class as cls', async () => {
  const { system } = await systemOf('class P:\n    S = "Sys."\n    @classmethod\n    def text(cls):\n        return cls.S\n'
    + 'client.messages.create(model="m", max_tokens=5, system=P().text(), messages=[])\n');
  assert.equal(system, '[system|system]\nSys.');
});
