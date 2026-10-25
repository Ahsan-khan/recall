'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles, withProject } = require('../helpers/scan-temp');
const { renderPrompt } = require('../../src/core/model');
const { _test: main } = require('../../src/main/main');

test('default prompt definitions remain visible without claiming they are the runtime prompt', async () => {
  const out = await scanFiles({ 'app.py': 'import anthropic\nDEFAULT_SYSTEM_PROMPT = "Be helpful."\n'
    + 'DEFAULT_USER_TEMPLATE = "Goal: {goal}"\nclass Planner:\n'
    + '    def __init__(self, override):\n        self.prompt = override or DEFAULT_SYSTEM_PROMPT\n'
    + '    def ask(self):\n        return anthropic.Anthropic().messages.create(system=self.prompt)\n' });
  assert.equal(out.inv.calls.length, 1);
  assert.equal(out.inv.calls[0].prompt.status, 'unresolved');
  assert.equal(out.inv.stats.calls, 1);
  assert.deepEqual(out.inv.templates.map((t) => t.symbol), ['DEFAULT_SYSTEM_PROMPT', 'DEFAULT_USER_TEMPLATE']);
  assert.equal(renderPrompt(out.inv.templates[0].prompt), '[template|DEFAULT_SYSTEM_PROMPT]\nBe helpful.');
  assert.ok(out.inv.templates.every((t) => t.sourceOnly && t.verification.state === 'unchecked'));
});

test('source templates do not repeat text already read in an AI call', async () => {
  const out = await scanFiles({ 'app.py': 'import anthropic\nSYSTEM_PROMPT = "Be helpful."\n'
    + 'anthropic.Anthropic().messages.create(system=SYSTEM_PROMPT)\n' });
  assert.deepEqual(out.inv.templates, []);
});

test('two template names for one definition carry the shared-edit warning', async () => {
  const out = await scanFiles({ 'prompts.py': 'SYSTEM_PROMPT = "Shared."\nUSER_TEMPLATE = SYSTEM_PROMPT\n' });
  assert.equal(out.inv.templates.length, 2);
  for (const template of out.inv.templates) {
    const seg = template.prompt.parts[0].segments.find((s) => s.type === 'text');
    assert.deepEqual(seg.sharedBy, out.inv.templates.filter((t) => t.id !== template.id).map((t) => t.id));
  }
});

test('prompt definitions are found in Python files without an SDK import', async () => {
  const out = await scanFiles({ 'prompts.py': 'DEFAULT_USER_TEMPLATE = "Question: {question}"\n' });
  assert.equal(out.inv.calls.length, 0);
  assert.equal(out.inv.templates.length, 1);
  assert.equal(out.inv.templates[0].symbol, 'DEFAULT_USER_TEMPLATE');
});

test('ordinary HTML and SQL templates are not listed as LLM prompt definitions', async () => {
  const out = await scanFiles({ 'templates.py': 'HTML_TEMPLATE = "<h1>Hello</h1>"\nSQL_TEMPLATE = "select * from tickets"\n' });
  assert.deepEqual(out.inv.templates, []);
  assert.deepEqual(out.inv.calls, []);
});

test('conditional and reassigned definitions are not presented as known template text', async () => {
  const out = await scanFiles({ 'prompts.py': 'if flag:\n    SYSTEM_PROMPT = "Maybe."\n'
    + 'USER_TEMPLATE = "Old."\nUSER_TEMPLATE = build_prompt()\n' });
  assert.deepEqual(out.inv.templates, []);
});

test('a source template can be saved through the same source checks and roundtrip validation', async () => {
  await withProject({ 'prompts.py': 'DEFAULT_USER_TEMPLATE = "Question: {question}"\n' }, async (_dir, tools) => {
    const before = (await tools.scan()).inv;
    const template = before.templates[0];
    const seg = template.prompt.parts[0].segments[0];
    assert.equal(main.buildSourceIndex(before).get(main.sourceKeyOf(seg.source)).editable, true);
    const result = await tools.save('prompts.py', [{ source: seg.source, newValue: 'Answer carefully: {question}' }]);
    assert.equal(result.ok, true, JSON.stringify(result));
    const after = (await tools.scan()).inv;
    assert.equal(after.templates[0].id, template.id);
    assert.equal(after.templates[0].prompt.parts[0].segments[0].value, 'Answer carefully: {question}');
    assert.equal(after.calls.length, 0);
  });
});
