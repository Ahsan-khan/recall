'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles } = require('../helpers/scan-temp');

test('AI server management and generated output are excluded while every real message role remains', async () => {
  const out = await scanFiles({
    'app.mjs': [
      'const BASE = `http://127.0.0.1:${Number(process.env.SYNTHETIC_PORT || 11434)}`;',
      'fetch(`${BASE}/api/ps`);',
      'fetch(`${BASE}/api/show`, { body: JSON.stringify({ model: "synthetic" }) });',
      'fetch(`${BASE}/api/chat`, { body: JSON.stringify({ messages: [',
      '  { role: "system", content: "Design a synthetic kite." },',
      '  { role: "user", content: "Use blue paper." },',
      '  { role: "assistant", content: "A blue kite." },',
      '  { role: "tool", content: "Synthetic wind speed: 5." }',
      '] }) });',
    ].join('\n'),
    'output/old-copy.mjs': 'fetch("http://localhost:11434/api/generate", { body: JSON.stringify({ prompt: "Old synthetic build." }) });',
    'health.py': 'import requests\nrequests.post("http://localhost:11434/api/show", json={"model":"synthetic"})\nrequests.post("https://api.openai.com/v1/models", json={})\n',
  });
  assert.equal(out.calls.length, 1, JSON.stringify(out.calls));
  assert.deepEqual(out.calls[0].call.prompt.parts.map((p) => p.role), ['system', 'user', 'assistant', 'tool']);
  assert.match(out.calls[0].render, /Synthetic wind speed: 5\./);
});
