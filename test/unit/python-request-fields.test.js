'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles, withProject } = require('../helpers/scan-temp');

const HEAD = 'import anthropic\nclient = anthropic.Anthropic()\n';
const REQUEST = '    request = dict(system="Keep it clear.", messages=[{"role": "user", "content": "Hello."}])\n';
const SEND = '    return client.messages.create(**request)\n';

test('request settings changed conditionally do not hide unchanged prompt fields', async () => {
  const out = await scanFiles({ 'app.py': HEAD + 'def ask(model):\n' + REQUEST
    + '    if model:\n        request["thinking"] = {"type": "adaptive"}\n' + SEND });
  assert.equal(out.calls.length, 1);
  assert.equal(out.calls[0].render, '[system|system]\nKeep it clear.\n---\n[user|messages[0].content]\nHello.');
  assert.equal(out.calls[0].status, 'complete');
});

test('a changed system field stays dynamic while the unchanged user message remains readable', async () => {
  const out = await scanFiles({ 'app.py': HEAD + 'def ask(flag):\n' + REQUEST
    + '    if flag:\n        request["system"] = "Another prompt."\n' + SEND });
  assert.equal(out.calls[0].status, 'partial');
  assert.match(out.calls[0].render, /⟦may be passed through \*\*request: request⟧/);
  assert.match(out.calls[0].render, /\[user\|messages\[0\].content\]\nHello\.$/);
  assert.ok(!out.calls[0].render.includes('Keep it clear.'));
});

test('unknown keys, aliases and mutations inside prompt fields are never ignored', async () => {
  for (const change of [
    '    request[key] = "Changed."\n',
    '    other = request\n    other["system"] = "Changed."\n',
    '    request["messages"].append({"role": "user", "content": "Later."})\n',
  ]) {
    const out = await scanFiles({ 'app.py': HEAD + 'def ask(key):\n' + REQUEST + change + SEND });
    assert.notEqual(out.calls[0].status, 'complete', change);
  }
});

test('a nonprompt field change does not exempt a nested dictionary inside the prompt', async () => {
  const src = HEAD + 'def ask():\n    message = {"role": "user", "content": "Old."}\n'
    + '    message["content"] = "New."\n    request = dict(messages=[message])\n'
    + '    request["thinking"] = {"type": "adaptive"}\n' + SEND;
  const out = await scanFiles({ 'app.py': src });
  assert.notEqual(out.calls[0].status, 'complete');
  assert.ok(!out.calls[0].render.includes('Old.'));
});

test('module-level request projections are independent for system and messages', async () => {
  const out = await scanFiles({ 'app.py': HEAD + 'request = dict(system="S.", messages=[{"role": "user", "content": "U."}])\n'
    + 'request["system"] = "Changed."\ndef ask():\n' + SEND });
  assert.equal(out.calls[0].status, 'partial');
  assert.match(out.calls[0].render, /\[user\|messages\[0\].content\]\nU\.$/);
});

test('a prompt recovered from a request dictionary can be edited and read back exactly', async () => {
  await withProject({ 'app.py': HEAD + 'def ask(flag):\n' + REQUEST
    + '    if flag:\n        request["thinking"] = {"type": "adaptive"}\n' + SEND }, async (_dir, tools) => {
    const before = await tools.scan();
    const seg = before.inv.calls[0].prompt.parts[0].segments.find((s) => s.type === 'text');
    assert.ok(seg && seg.editable);
    const result = await tools.save('app.py', [{ source: seg.source, newValue: 'Clear and concise.' }]);
    assert.equal(result.ok, true, JSON.stringify(result));
    const after = await tools.scan();
    assert.match(after.calls[0].render, /Clear and concise\./);
    assert.match(after.calls[0].render, /Hello\./);
  });
});
