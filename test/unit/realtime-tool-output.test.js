'use strict';

// The OpenAI Realtime conversation.item.create event with a function_call_output item (a tool
// result the model reads next): its `output` is listed as a 'tool' part in both languages, with the
// real catalog. Before, Python skipped such events (no item.content) and JS showed an empty call.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzePython } = require('../../src/core/python');
const { analyzeJs } = require('../../src/core/js');
const catalog = require('../../src/core/catalog');
const { renderPrompt } = require('../../src/core/model');

/**
 * An in-memory project (SPEC 4.4 shape) for one or more files.
 * @param {Record<string, string>} files
 * @returns {object}
 */
function makeProject(files) {
  const bytesOf = new Map(Object.entries(files).map(([rel, c]) => [rel, Buffer.from(c, 'utf8')]));
  const list = [...bytesOf.keys()].sort();
  return {
    root: '/project',
    files: list.map((p) => ({ path: p })),
    list: () => list.slice(),
    language: (rel) => (rel.endsWith('.py') ? 'python' : 'javascript'),
    isCandidate: () => true,
    exists: (rel) => bytesOf.has(rel),
    read(rel) {
      if (!bytesOf.has(rel)) throw Object.assign(new Error(`${rel} is missing`), { code: 'NOT_FOUND' });
      const b = bytesOf.get(rel);
      return { path: rel, bytes: b, text: b.toString('utf8'), bom: false, newline: '\n', size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') };
    },
    grep(re) {
      const r = new RegExp(re.source || re, String(re.flags || '').replace('g', ''));
      return list.filter((rel) => r.test(bytesOf.get(rel).toString('utf8')));
    },
  };
}

const renders = (out) => out.calls.map((c) => [c.line, c.api.id, renderPrompt(c.prompt)]);

test('catalog: conversation.item.create reads item.content and a tool result item.output', () => {
  for (const lang of ['python', 'javascript']) {
    const entry = catalog[lang].find((e) => e.id === 'openai.realtime.conversation.item.create');
    assert.deepEqual(entry.slots.map((s) => [s.arg, s.role, s.shape]), [['item.content', 'user', 'text-or-blocks'], ['item.output', 'tool', 'text']], lang);
  }
});

test('Python: a function_call_output event is a call site with a tool part', async () => {
  const src = [
    'import json',
    'import websocket',
    'ws = websocket.WebSocket()',
    'def send(call_id, result):',
    '    ws.send(json.dumps({"type": "conversation.item.create", "item": {"type": "function_call_output", "call_id": call_id, "output": "It is sunny."}}))',
    '',
  ].join('\n');
  const out = await analyzePython(makeProject({ 'rt.py': src }), catalog.cloneCatalog(), {});
  assert.deepEqual(renders(out), [[5, 'openai.realtime.conversation.item.create', '[tool|item.output]\nIt is sunny.']]);
  assert.equal(out.calls[0].prompt.parts[0].segments[0].editable, true);
});

test('JS: a function_call_output event shows its output, read or dynamic', async () => {
  const src = [
    "const ws = new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime');",
    'export function send(id, output) {',
    "  ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: id, output: String(output) } }));",
    "  ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: id, output: 'Done.' } }));",
    '}',
    '',
  ].join('\n');
  const out = await analyzeJs(makeProject({ 'rt.js': src }), catalog.cloneCatalog(), {});
  const r = renders(out);
  assert.equal(r.length, 2);
  assert.match(r[0][2], /^\[tool\|item\.output\]\n⟦[^⟧]*: String\(output\)⟧$/);
  assert.equal(r[1][2], '[tool|item.output]\nDone.');
  assert.deepEqual(out.issues, [], 'the socket\'s events are read, so its URL is accounted for');
});

test('a message item still reads its content with its role', async () => {
  const src = "ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hi.' }] } }));\n";
  const out = await analyzeJs(makeProject({ 'rt.js': src }), catalog.cloneCatalog(), {});
  assert.deepEqual(renders(out), [[1, 'openai.realtime.conversation.item.create', '[assistant|item.content]\nHi.']]);
});
