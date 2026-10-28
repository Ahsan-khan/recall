'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { withProject } = require('../helpers/scan-temp');
const { scanProject } = require('../../src/core');
const { applyEdits } = require('../../src/core/edit');
const { sha256 } = require('../../src/core/model');
const { runJob } = require('../../src/main/scan-host');
const path = require('node:path');

function proposal(file, line, expression, extra = {}) {
  return { id: `${file}:${line}`, file, line, title: 'Describe a synthetic kite', summary: 'Gives the image model a kite description.', confidence: 'likely',
    inputs: [{ file, line, expression, role: 'prompt', slot: 'caption', shape: 'text' }],
    evidence: [{ file, line, reason: 'The source passes this expression into the synthetic image model.' }], upstreamIds: [], ...extra };
}

function reader(select) {
  const requests = [];
  return { requests, beta: { messages: { stream(params) {
    const bundle = JSON.parse(params.messages[0].content);
    requests.push(bundle);
    return { async finalMessage() { return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ candidates: select(bundle), notes: '' }) }] }; } };
  } } } };
}

test('Claude discovers unfamiliar model inputs before independent code analysis, then exact source is recovered', async () => {
  await withProject({
    'custom.mjs': 'import { caption } from "./words.mjs";\nexport function draw() { return artbox.paint({ caption: caption() }); }\n',
    'words.mjs': 'export function caption() { return "synthetic blue paper kite"; }\n',
  }, async (root) => {
    const baseline = await scanProject(root);
    assert.equal(baseline.calls.length, 0);
    const client = reader((b) => b.file.path === 'custom.mjs' ? [proposal('custom.mjs', 2, 'caption()')] : []);
    const phases = [];
    const inv = await scanProject(root, { discovery: { client }, onProgress: (p) => phases.push(p.phase) });
    assert.equal(client.requests.length, 2);
    assert.equal(inv.discovery.state, 'complete');
    assert.equal(inv.calls.length, 1);
    assert.equal(inv.calls[0].analysis.discovery.sourceChecked, true);
    assert.equal(inv.calls[0].prompt.parts[0].segments[0].value, 'synthetic blue paper kite');
    assert.equal(inv.calls[0].prompt.parts[0].segments[0].source.file, 'words.mjs');
    assert.ok(phases.indexOf('discovering') < phases.indexOf('validating'));
    assert.ok(phases.indexOf('validating') < phases.indexOf('analyzing'));
  });
});

test('AI omissions never remove independent code findings, and matching proposals enrich rather than duplicate', async () => {
  await withProject({ 'app.mjs': 'client.responses.create({ input: "Plan a synthetic kite." });\n' }, async (root) => {
    const omitted = await scanProject(root, { discovery: { client: reader(() => []) } });
    assert.equal(omitted.calls.length, 1);
    const client = reader(() => [proposal('app.mjs', 1, '"Plan a synthetic kite."', { title: 'Plan a kite', inputs: [{ file: 'app.mjs', line: 1, expression: '"Plan a synthetic kite."', role: 'user', slot: 'input', shape: 'text' }] })]);
    const inv = await scanProject(root, { discovery: { client } });
    assert.equal(inv.calls.length, 1);
    assert.equal(inv.calls[0].id, omitted.calls[0].id);
    assert.equal(inv.calls[0].name, 'Plan a kite');
    assert.equal(inv.calls[0].analysis.discovery.independentlyDetected, true);
    assert.ok(inv.calls[0].analysis.discoveryDescriptor);
  });
});

test('unlocatable proposals remain visible possible records without invented editable text', async () => {
  await withProject({ 'custom.mjs': 'artbox.paint({ caption: "synthetic blue" });\n' }, async (root) => {
    const client = reader(() => [proposal('custom.mjs', 1, '"invented runtime prose"')]);
    const inv = await scanProject(root, { discovery: { client } });
    assert.equal(inv.calls.length, 1);
    assert.equal(inv.calls[0].analysis.discovery.confidence, 'possible');
    assert.equal(inv.calls[0].analysis.discovery.sourceChecked, false);
    assert.ok(inv.calls[0].prompt.parts[0].segments.every((s) => s.editable !== true));
    assert.ok(!JSON.stringify(inv.calls[0].prompt).includes('invented runtime prose'));
  });
});

test('no key, discovery disabled, and a failed reader all preserve code results with honest coverage', async () => {
  await withProject({ 'app.mjs': 'client.responses.create({ input: "Synthetic kite." });\n' }, async (root) => {
    const noKey = await scanProject(root, { discovery: {} });
    assert.equal(noKey.calls.length, 1);
    assert.equal(noKey.discovery.state, 'disabled');
    assert.match(noKey.discovery.message, /API key/);
    const off = await scanProject(root, { discovery: false });
    assert.equal(off.calls.length, 1);
    assert.match(off.discovery.message, /switched off/);
    const failed = await scanProject(root, { discovery: { client: { beta: { messages: { stream() { throw new Error('Synthetic API unavailable'); } } } } } });
    assert.equal(failed.calls.length, 1);
    assert.equal(failed.discovery.state, 'unavailable');
  });
});

test('novel prompt edits are independently reread and retained after saving without another AI call', async () => {
  const text = 'export function draw() { return artbox.paint({ caption: "synthetic blue kite" }); }\n';
  await withProject({ 'custom.mjs': text }, async (root, tools) => {
    const client = reader(() => [proposal('custom.mjs', 1, '"synthetic blue kite"')]);
    const before = await scanProject(root, { discovery: { client } });
    const call = before.calls[0];
    const descriptors = before.calls.map((c) => c.analysis.discoveryDescriptor).filter(Boolean);
    const saved = await applyEdits(root, 'custom.mjs', [{ source: call.prompt.parts[0].segments[0].source, newValue: 'synthetic red boat' }],
      { expectedSha256: sha256(text), discoveryDescriptors: descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(tools.read('custom.mjs'), text.replace('synthetic blue kite', 'synthetic red boat'));
    const after = await scanProject(root, { discoveryDescriptors: descriptors, discoveryCoverage: before.discovery });
    assert.equal(client.requests.length, 1);
    assert.equal(after.calls[0].id, before.calls[0].id);
    assert.equal(after.calls[0].prompt.parts[0].segments[0].value, 'synthetic red boat');
    assert.equal(after.discovery.state, 'reused');
    assert.match(after.discovery.message, /refresh/);
  });
});

test('Claude-suggested output links remain possible and never replace code-established dependency evidence', async () => {
  await withProject({ 'custom.mjs': 'const draft = artbox.describe({ caption: "synthetic kite" });\nartbox.paint({ caption: draft.text });\n' }, async (root) => {
    const one = proposal('custom.mjs', 1, '"synthetic kite"', { id: 'draft' });
    const two = proposal('custom.mjs', 2, 'draft.text', { id: 'image', upstreamIds: ['draft'], title: 'Draw the described kite' });
    const inv = await scanProject(root, { discovery: { client: reader(() => [one, two]) } });
    assert.equal(inv.calls.length, 2);
    assert.equal(inv.connections.length, 1);
    assert.equal(inv.connections[0].kind, 'ai-inferred');
    assert.equal(inv.connections[0].certainty, 'possible');
  });
});

test('the real save worker preserves source-grounded unfamiliar prompts without sending code back to AI', async () => {
  const text = 'artbox.paint({ caption: "synthetic kite" });\n';
  await withProject({ 'custom.mjs': text }, async (root, tools) => {
    const client = reader(() => [proposal('custom.mjs', 1, '"synthetic kite"')]);
    const before = await scanProject(root, { discovery: { client } });
    const descriptors = before.calls.map((c) => c.analysis.discoveryDescriptor);
    const out = await runJob({ type: 'save', root, file: 'custom.mjs', expectedSha256: sha256(text),
      edits: [{ source: before.calls[0].prompt.parts[0].segments[0].source, newValue: 'synthetic boat' }],
      discoveryDescriptors: descriptors, discoveryCoverage: before.discovery }, { coreDir: path.resolve(__dirname, '../../src/core') });
    assert.equal(out.edit.ok, true, JSON.stringify(out));
    assert.equal(out.inventory.discovery.state, 'reused');
    assert.equal(out.inventory.calls[0].prompt.parts[0].segments[0].value, 'synthetic boat');
    assert.equal(tools.read('custom.mjs'), text.replace('synthetic kite', 'synthetic boat'));
    assert.equal(client.requests.length, 1);
  });
});

test('uncertain definition-only suggestions do not remove independent source templates', async () => {
  await withProject({ 'custom.mjs': 'const SYSTEM_PROMPT = "Synthetic kite rules.";\nartbox.paint({ caption: "synthetic boat" });\n' }, async (root) => {
    const client = reader(() => [proposal('custom.mjs', 2, '"Synthetic kite rules."', {
      inputs: [{ file: 'custom.mjs', line: 1, expression: '"Synthetic kite rules."', role: 'prompt', slot: 'caption', shape: 'text' }],
    })]);
    const inv = await scanProject(root, { discovery: { client } });
    assert.equal(inv.calls.length, 1);
    assert.equal(inv.calls[0].analysis.discovery.sourceChecked, false);
    assert.equal(inv.templates.length, 1);
    assert.equal(inv.templates[0].prompt.parts[0].segments[0].editable, true);
  });
});

test('a catalogue reading cannot suppress newly recovered text at the same model-use anchor', async () => {
  await withProject({ 'app.mjs': 'client.responses.create({ input: runtimePayload, caption: "Synthetic kite description." });\n' }, async (root) => {
    const baseline = await scanProject(root);
    assert.equal(baseline.calls.length, 1);
    assert.equal(baseline.calls[0].prompt.status, 'unresolved');
    const inv = await scanProject(root, { discovery: { client: reader(() => [proposal('app.mjs', 1, '"Synthetic kite description."')]) } });
    assert.equal(inv.calls.length, 2);
    const novel = inv.calls.find((c) => c.api.id === 'discovery.prompt');
    assert.ok(novel);
    assert.equal(novel.prompt.parts[0].segments[0].value, 'Synthetic kite description.');
    assert.equal(novel.analysis.discovery.sourceChecked, true);
  });
});

test('declarative unfamiliar node construction never becomes a model execution sequence', async () => {
  await withProject({ 'custom.mjs': [
    'function first() { return { model_kind: "SyntheticEncoder", text: "synthetic kite" }; }',
    'function second() { return { model_kind: "SyntheticEncoder", text: "synthetic boat" }; }',
    'export function build() { const one = first(); const two = second(); return {one,two}; }',
  ].join('\n') }, async (root) => {
    const one = proposal('custom.mjs', 1, '"synthetic kite"');
    const two = proposal('custom.mjs', 2, '"synthetic boat"');
    const inv = await scanProject(root, { discovery: { client: reader(() => [one, two]) } });
    assert.equal(inv.calls.length, 2);
    assert.ok(inv.calls.every((c) => c.analysis.discovery.declarative));
    assert.deepEqual(inv.flows, []);
  });
});

test('an AI proposal anchored to nested options cannot remove a code-established workflow', async () => {
  await withProject({ 'app.mjs': [
    'function draft() { return client.responses.create(',
    '  { input: "Synthetic kite plan." }); }',
    'function review() { return client.responses.create({ input: "Review a synthetic plan." }); }',
    'export function run() { const one = draft(); const two = review(); return {one,two}; }',
  ].join('\n') }, async (root) => {
    const before = await scanProject(root);
    assert.equal(before.flows.length, 1);
    const inv = await scanProject(root, { discovery: { client: reader(() => [proposal('app.mjs', 2, '"Synthetic kite plan."')]) } });
    assert.equal(inv.calls.length, before.calls.length);
    assert.equal(inv.flows.length, 1);
    assert.deepEqual(inv.flows[0].steps.map((s) => s.callIds), before.flows[0].steps.map((s) => s.callIds));
  });
});
