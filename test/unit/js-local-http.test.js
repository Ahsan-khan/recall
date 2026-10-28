'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles } = require('../helpers/scan-temp');

// Synthetic local service: no real project files, environment values or network calls.
test('finds Ollama requests through a configurable numeric port and a base URL constant', async () => {
  const out = await scanFiles({ 'service.mjs': [
    'const PORT = Number(process.env.SYNTHETIC_PORT || 11434);',
    'const BASE = `http://127.0.0.1:${PORT}`;',
    'export async function describe() {',
    '  return fetch(`${BASE}/api/chat`, { method: "POST", body: JSON.stringify({',
    '    model: "synthetic-model", messages: [{ role: "system", content: "Describe a synthetic paper kite." }]',
    '  }) });',
    '}',
  ].join('\n') });
  assert.equal(out.calls.length, 1);
  assert.equal(out.calls[0].api, 'ollama.http');
  assert.match(out.calls[0].render, /Describe a synthetic paper kite\./);
});

test('finds an inline configurable Ollama port without treating other local services as AI', async () => {
  const out = await scanFiles({ 'service.mjs': [
    'fetch(`http://localhost:${Number(process.env.SYNTHETIC_PORT ?? 11434)}/api/generate`, {',
    '  body: JSON.stringify({ model: "synthetic", prompt: "Draw a synthetic kite." })',
    '});',
    'fetch(`http://localhost:${Number(process.env.SYNTHETIC_PORT || 9999)}/api/chat`, {',
    '  body: JSON.stringify({ model: "synthetic", prompt: "Ordinary service data." })',
    '});',
  ].join('\n') });
  assert.equal(out.calls.length, 1);
  assert.match(out.calls[0].render, /Draw a synthetic kite\./);
});

test('finds an environment URL with an AI default, without reading the environment', async () => {
  const out = await scanFiles({ 'service.mjs': [
    'const BASE = process.env.SYNTHETIC_HOST || "http://127.0.0.1:11434";',
    'fetch(BASE + "/api/generate", { body: JSON.stringify({ prompt: "Synthetic default host." }) });',
  ].join('\n') });
  assert.equal(out.calls.length, 1);
  assert.match(out.calls[0].render, /Synthetic default host\./);
});

test('does not use unreachable AI defaults or shadowed numeric conversions', async () => {
  const out = await scanFiles({ 'service.mjs': [
    'const A = "http://localhost:9999" || "http://localhost:11434";',
    'const B = false ? "http://localhost:11434" : "http://localhost:9999";',
    'fetch(A + "/api/chat", { body: JSON.stringify({ prompt: "Synthetic non-AI request." }) });',
    'fetch(B + "/api/chat", { body: JSON.stringify({ prompt: "Synthetic non-AI request." }) });',
    'function send(Number) {',
    '  fetch(`http://localhost:${Number(process.env.SYNTHETIC_PORT || 11434)}/api/chat`, {',
    '    body: JSON.stringify({ prompt: "Synthetic shadowed conversion." })',
    '  });',
    '}',
  ].join('\n') });
  assert.equal(out.calls.length, 0);
});
