'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles, withProject } = require('../helpers/scan-temp');

test('JS and TS prompt definitions are available when runtime messages cannot be assembled', async () => {
  const out = await scanFiles({
    'prompts.mjs': 'export const BASE_PROMPT = "You are a synthetic kite designer.";\nexport const userTemplate = `Design: ${topic}`;\n',
    'app.ts': 'export const DEFAULT_SYSTEM_INSTRUCTIONS: string = "Use synthetic materials.";\n',
  });
  assert.equal(out.inv.calls.length, 0);
  assert.deepEqual(out.inv.templates.map((t) => t.symbol), ['DEFAULT_SYSTEM_INSTRUCTIONS', 'BASE_PROMPT', 'userTemplate']);
  assert.ok(out.inv.templates.every((t) => t.sourceOnly));
  assert.equal(out.inv.templates[1].prompt.parts[0].segments[0].value, 'You are a synthetic kite designer.');
});

test('source definitions exclude ordinary templates, conditional values, and text already read in a call', async () => {
  const out = await scanFiles({ 'app.mjs': [
    'const SYSTEM_PROMPT = "Be a synthetic designer.";',
    'const HTML_TEMPLATE = "<h1>Synthetic</h1>";',
    'const MAYBE_PROMPT = unknownFlag ? "One" : "Two";',
    'fetch("http://localhost:11434/api/chat", { body: JSON.stringify({ messages: [{ role: "system", content: SYSTEM_PROMPT }] }) });',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 1);
  assert.deepEqual(out.inv.templates, []);
});

test('JS source prompt editing changes only the original literal and keeps its identity', async () => {
  await withProject({ 'prompts.mjs': 'export const SYSTEM_PROMPT = "Use synthetic kites.";\n' }, async (_root, tools) => {
    const before = (await tools.scan()).inv.templates[0];
    const source = before.prompt.parts[0].segments[0].source;
    const saved = await tools.save('prompts.mjs', [{ source, newValue: 'Use synthetic boats.' }]);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const after = (await tools.scan()).inv.templates[0];
    assert.equal(after.id, before.id);
    assert.equal(after.prompt.parts[0].segments[0].value, 'Use synthetic boats.');
    assert.equal(tools.read('prompts.mjs'), 'export const SYSTEM_PROMPT = "Use synthetic boats.";\n');
  });
});
