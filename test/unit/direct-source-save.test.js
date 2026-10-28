'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withProject } = require('../helpers/scan-temp');
const { scanProject } = require('../../src/core');
const { runJob } = require('../../src/main/scan-host');

test('editing and undoing an imported prompt writes its original definition file and leaves caller code untouched', async () => {
  const sources = {
    'app.mjs': 'import { RULES, caption } from "./prompts.mjs";\nartbox.paint({ instructions: RULES, caption: caption("synthetic kite") });\n',
    'prompts.mjs': 'export const RULES = "Use synthetic shapes.";\nexport function caption(subject) { return `Draw ${subject} on paper.`; }\n',
  };
  await withProject(sources, async (root, tools) => {
    let requests = 0;
    const candidate = { id: 'synthetic-image', file: 'app.mjs', line: 2, title: 'Draw a paper kite', summary: 'Supplies instructions and a subject to a synthetic image model.', confidence: 'likely',
      inputs: [
        { file: 'app.mjs', line: 2, expression: 'RULES', role: 'system', slot: 'instructions', shape: 'text' },
        { file: 'app.mjs', line: 2, expression: 'caption("synthetic kite")', role: 'prompt', slot: 'caption', shape: 'text' },
      ], evidence: [{ file: 'app.mjs', line: 2, reason: 'The imported instructions and helper result are passed to the model input.' }], upstreamIds: [] };
    const client = { beta: { messages: { stream(params) {
      requests++;
      const file = JSON.parse(params.messages[0].content).file.path;
      return { async finalMessage() { return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ candidates: file === 'app.mjs' ? [candidate] : [], notes: '' }) }] }; } };
    } } } };
    const before = await scanProject(root, { discovery: { client } });
    const call = before.calls.find((c) => c.analysis && c.analysis.discovery);
    assert.ok(call && call.analysis.discovery.sourceChecked);
    const source = call.prompt.parts[0].segments[0].source;
    assert.equal(source.file, 'prompts.mjs');
    const save = async (inventory, ref, newValue) => runJob({
      type: 'save', root, file: ref.file,
      edits: [{ source: ref, newValue }], expectedSha256: inventory.files.find((f) => f.path === ref.file).sha256,
      discoveryDescriptors: inventory.calls.map((c) => c.analysis && c.analysis.discoveryDescriptor).filter(Boolean),
      discoveryCoverage: inventory.discovery,
    }, { coreDir: path.resolve(__dirname, '../../src/core') });
    const saved = await save(before, source, 'Use synthetic paper shapes.');
    assert.equal(saved.edit.ok, true, JSON.stringify(saved));
    assert.equal(tools.read('prompts.mjs'), sources['prompts.mjs'].replace('Use synthetic shapes.', 'Use synthetic paper shapes.'));
    assert.equal(tools.read('app.mjs'), sources['app.mjs']);
    const updated = saved.inventory.calls.find((c) => c.id === call.id);
    assert.ok(updated);
    assert.equal(updated.prompt.parts[0].segments[0].value, 'Use synthetic paper shapes.');
    const undone = await save(saved.inventory, updated.prompt.parts[0].segments[0].source, 'Use synthetic shapes.');
    assert.equal(undone.edit.ok, true, JSON.stringify(undone));
    for (const [file, text] of Object.entries(sources)) assert.equal(tools.read(file), text);
    assert.deepEqual(fs.readdirSync(root).sort(), Object.keys(sources).sort(), 'no exported prompt files or leftover temporary files');
    assert.equal(requests, 2, 'save and undo do not send code to a model again');
  });
});
