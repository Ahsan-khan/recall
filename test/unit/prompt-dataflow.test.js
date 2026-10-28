'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles } = require('../helpers/scan-temp');

test('model output dependencies follow functions, local aliases, and prompt-building helpers', async () => {
  const out = await scanFiles({ 'pipeline.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'async function draft() { return await client.responses.create({ model: "synthetic", input: "Draft a kite plan." }); }',
    'function reviewText(text) { return `Review this plan: ${text}`; }',
    'export async function run() {',
    '  const plan = await draft();',
    '  const alias = plan.output_text;',
    '  return await client.responses.create({ model: "synthetic", input: reviewText(alias) });',
    '}',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 2, JSON.stringify(out.issues));
  const edge = out.inv.connections[0];
  assert.equal(out.inv.connections.length, 1);
  assert.equal(out.inv.calls.find((c) => c.id === edge.from).line, 3);
  assert.equal(out.inv.calls.find((c) => c.id === edge.to).line, 8);
  assert.equal(edge.certainty, 'direct');
});

test('sequential calls with unrelated inputs have no model-output connection', async () => {
  const out = await scanFiles({ 'pipeline.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'export async function run() {',
    '  const plan = await client.responses.create({ input: "Draw a synthetic kite." });',
    '  return await client.responses.create({ input: "Describe a synthetic boat." });',
    '}',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 2);
  assert.deepEqual(out.inv.connections, []);
});

test('conditional use of model output is labelled possible, and mutation stops the trace', async () => {
  const out = await scanFiles({ 'pipeline.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'export async function run(flag) {',
    '  const plan = await client.responses.create({ input: "Plan a synthetic kite." });',
    '  await client.responses.create({ input: flag ? plan.output_text : "Fallback synthetic plan" });',
    '  let changed = plan.output_text;',
    '  changed = "Completely different synthetic text";',
    '  await client.responses.create({ input: changed });',
    '}',
  ].join('\n') });
  assert.equal(out.inv.connections.length, 1);
  assert.equal(out.inv.connections[0].certainty, 'possible');
});

test('a model result used by an image prompt connects the chat and image stages', async () => {
  const out = await scanFiles({ 'pipeline.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'export async function run() {',
    '  const description = await client.responses.create({ input: "Describe a synthetic paper village." });',
    '  return { class_type: "CLIPTextEncode", inputs: { text: description.output_text } };',
    '}',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 2);
  assert.equal(out.inv.connections.length, 1);
  assert.equal(out.inv.calls.find((c) => c.id === out.inv.connections[0].to).api.provider, 'comfyui');
});

test('a model result in one image variant does not leak into the other variant', async () => {
  const out = await scanFiles({ 'pipeline.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'export async function run(flag) {',
    '  const result = await client.responses.create({ input: "Describe a synthetic kite." });',
    '  return { class_type: "CLIPTextEncode", inputs: { text: flag ? result.output_text : "synthetic boat" } };',
    '}',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 3);
  assert.equal(out.inv.connections.length, 1);
  const target = out.inv.calls.find((c) => c.id === out.inv.connections[0].to);
  assert.equal(target.analysis.conditions[0].value, true);
});

test('HTTP wrapper invocations trace their own prompt arguments without sharing cached bodies', async () => {
  const out = await scanFiles({ 'pipeline.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'function send(prompt) { return fetch("http://localhost:11434/api/generate", { body: JSON.stringify({ prompt }) }); }',
    'export async function run() {',
    '  const draft = await client.responses.create({ input: "Plan a synthetic kite." });',
    '  await send(draft.output_text);',
    '  await send("Independent synthetic boat");',
    '}',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 3);
  assert.equal(out.inv.connections.length, 1);
  assert.equal(out.inv.calls.find((c) => c.id === out.inv.connections[0].to).line, 6);
});
