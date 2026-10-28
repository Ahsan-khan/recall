'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFiles, withProject } = require('../helpers/scan-temp');
const M = require('../../src/renderer/mapmodel');

test('ComfyUI model inputs include both conditional prompts, helpers, and symbolic downstream links', async () => {
  const source = [
    'function subject(animal) { return animal ? "close-up of a paper fox" : "close-up of a wooden boat"; }',
    'export function buildImage(animal, prefix, K) {',
    '  const N = {};',
    '  N[`${K}p`] = { class_type: "CLIPTextEncode", inputs: { clip: ["1", 1], text: `${prefix}photo, ${subject(animal)}, crisp` } };',
    '  N[`${K}n`] = { class_type: "CLIPTextEncode", inputs: { text: "blur" } };',
    '  N[`${K}s`] = { class_type: "KSampler", inputs: { positive: [`${K}p`, 0], negative: [`${K}n`, 0] } };',
    '  N[`${K}d`] = { class_type: "VAEDecode", inputs: { samples: [`${K}s`, 0] } };',
    '  N[`${K}out`] = { class_type: "SaveImage", inputs: { images: [`${K}d`, 0], filename_prefix: "synthetic" } };',
    '  return N;',
    '}',
  ].join('\n');
  const out = await scanFiles({ 'images.mjs': source });
  assert.equal(out.inv.calls.length, 3, JSON.stringify(out.issues));
  const variants = out.inv.calls.filter((c) => c.analysis.polarity === 'positive');
  assert.equal(variants.length, 2);
  assert.deepEqual(variants.map((c) => c.analysis.conditions[0].value).sort(), [false, true]);
  assert.ok(variants.every((c) => c.prompt.parts[0].segments.some((s) => s.type === 'placeholder' && s.expr === 'prefix')));
  assert.deepEqual(new Set(variants.map((c) => c.name)), new Set(['Generate image: close-up of a paper fox', 'Generate image: close-up of a wooden boat']));
  assert.deepEqual(variants[0].analysis.downstream.map((d) => d.name), ['Generate image', 'Decode image', 'Save image']);
  assert.deepEqual(variants[0].analysis.downstream[2].path.map((s) => s.input), ['positive', 'samples', 'images']);
  const negative = out.inv.calls.find((c) => c.analysis.polarity === 'negative');
  assert.equal(negative.name, 'Avoid in image: blur');
  assert.equal(negative.prompt.parts[0].role, 'negative_prompt');
  assert.equal(out.inv.flows.length, 0, 'construction order must not be shown as model execution order');
  assert.equal(M.buildModel(out.inv).promptItems.length, 3);
});

test('short, empty, SDXL and Flux model input fields are retained without capturing unrelated text', async () => {
  const out = await scanFiles({ 'workflow.ts': [
    'const a = { class_type: "CLIPTextEncode", inputs: { text: "x" } };',
    'const b = { class_type: "CLIPTextEncode", inputs: { text: "" } };',
    'const c = { class_type: "CLIPTextEncodeSDXL", inputs: { text_g: "kite", text_l: "red" } };',
    'const d = { class_type: "CLIPTextEncodeFlux", inputs: { clip_l: "boat", t5xxl: "blue" } };',
    'const heading = { text: "A normal interface label" };',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 4, JSON.stringify(out.issues));
  assert.deepEqual(out.inv.calls.map((c) => c.prompt.parts.map((p) => p.segments.map((s) => s.value).join(''))), [['x'], [''], ['kite', 'red'], ['boat', 'blue']]);
  assert.equal(M.buildModel(out.inv).promptItems.length, 4);
});

test('constant branches exclude unreachable prompts and unknown node schemas are visible for review', async () => {
  const out = await scanFiles({ 'workflow.mjs': [
    'const a = { class_type: "CLIPTextEncode", inputs: { text: false ? "dead branch" : "kite" } };',
    'const b = { class_type: "SyntheticCustomModel", inputs: { prompt: "custom synthetic text" } };',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 1);
  assert.equal(out.inv.calls[0].prompt.parts[0].segments[0].value, 'kite');
  assert.deepEqual(out.inv.calls[0].analysis.conditions, []);
  assert.ok(out.issues.some((i) => i.kind === 'possible-call' && i.message.includes('SyntheticCustomModel')));
});

test('duplicate graph node ids do not establish a downstream connection', async () => {
  const out = await scanFiles({ 'workflow.mjs': [
    'const N = {};',
    'N.p = "ordinary metadata";',
    'N["p"] = { class_type: "CLIPTextEncode", inputs: { text: "kite" } };',
    'N["p"] = { class_type: "CLIPTextEncode", inputs: { text: "boat" } };',
    'N["s"] = { class_type: "KSampler", inputs: { positive: ["p", 0] } };',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 2);
  assert.ok(out.inv.calls.every((c) => c.analysis.downstream.length === 0));
});

test('ComfyUI dictionary model inputs in Python are also recognized', async () => {
  const out = await scanFiles({ 'workflow.py': 'nodes = {"p": {"class_type": "CLIPTextEncode", "inputs": {"text": "kite"}}}\n' });
  assert.equal(out.inv.calls.length, 1, JSON.stringify(out.issues));
  assert.equal(out.inv.calls[0].prompt.parts[0].segments[0].value, 'kite');
});

test('editing one conditional image prompt preserves the other branch and the workflow', async () => {
  const source = 'export function build(flag) { return { class_type: "CLIPTextEncode", inputs: { text: flag ? "synthetic kite" : "synthetic boat" } }; }\n';
  await withProject({ 'images.mjs': source }, async (_root, tools) => {
    const before = (await tools.scan()).inv;
    assert.equal(before.calls.length, 2);
    const call = before.calls.find((c) => c.prompt.parts[0].segments[0].value === 'synthetic kite');
    const ref = call.prompt.parts[0].segments[0].source;
    const saved = await tools.save('images.mjs', [{ source: ref, newValue: 'synthetic balloon' }]);
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(tools.read('images.mjs'), source.replace('synthetic kite', 'synthetic balloon'));
    const after = (await tools.scan()).inv;
    assert.deepEqual(new Set(after.calls.map((c) => c.prompt.parts[0].segments[0].value)), new Set(['synthetic balloon', 'synthetic boat']));
    assert.equal(after.calls.find((c) => c.prompt.parts[0].segments[0].value === 'synthetic balloon').id, call.id);
  });
});

test('known callers bind a prompt helper condition, repeated guards stay correlated, and identical chunks add no variants', async () => {
  const out = await scanFiles({ 'workflow.mjs': [
    'function encode(flag) { return { class_type: "CLIPTextEncode", inputs: { text: flag ? "kite" : "boat" } }; }',
    'encode(true);',
    'export function variant(flag, extra) { return { class_type: "CLIPTextEncode", inputs: {',
    '  text: `${flag ? "red" : "blue"} ${flag ? "kite" : "boat"}${extra ? "" : ""}`',
    '} }; }',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 3, JSON.stringify(out.issues));
  assert.equal(out.inv.calls.find((c) => c.line === 2).prompt.parts[0].segments[0].value, 'kite');
  const versions = out.inv.calls.filter((c) => c.line !== 2);
  assert.deepEqual(new Set(versions.map((c) => c.prompt.parts[0].segments.map((s) => s.value || '').join(''))), new Set(['red kite', 'blue boat']));
});

test('separate workflow objects and unresolved node keys never establish spurious image links', async () => {
  const out = await scanFiles({ 'workflow.mjs': [
    'const one = { p: { class_type: "CLIPTextEncode", inputs: { text: "kite" } } };',
    'const two = { s: { class_type: "KSampler", inputs: { positive: ["p", 0] } } };',
    'const N = {};',
    'N[random()] = { class_type: "CLIPTextEncode", inputs: { text: "boat" } };',
    'N["s"] = { class_type: "KSampler", inputs: { positive: ["p", 0] } };',
  ].join('\n') });
  assert.equal(out.inv.calls.length, 2);
  assert.ok(out.inv.calls.every((c) => !c.analysis.downstream.length));
});

test('large branch sets stay bounded and explicitly report incomplete discovery', async () => {
  const pieces = Array.from({ length: 6 }, (_, i) => '${f' + i + ' ? "kite" : "boat"}').join(' ');
  const out = await scanFiles({ 'workflow.mjs': 'export function build(f0,f1,f2,f3,f4,f5) { return { class_type: "CLIPTextEncode", inputs: { text: `' + pieces + '` } }; }' });
  assert.ok(out.inv.calls.length <= 16);
  assert.ok(out.inv.calls.some((c) => c.analysis.branchLimit));
  assert.ok(out.issues.some((i) => i.kind === 'unresolved-call' && i.message.includes('incomplete')));
});

test('overridden and unknown-spread input links never become downstream evidence', async () => {
  const out = await scanFiles({ 'workflow.mjs': [
    'const N = {',
    'a: { class_type: "CLIPTextEncode", inputs: { text: "kite" } },',
    'b: { class_type: "CLIPTextEncode", inputs: { text: "boat" } },',
    's: { class_type: "KSampler", inputs: { positive: ["a", 0], positive: ["b", 0] } },',
    't: { class_type: "KSampler", inputs: { positive: ["a", 0], ...runtimeInputs } },',
    '};',
  ].join('\n') });
  assert.deepEqual(out.inv.calls[0].analysis.downstream, []);
  assert.equal(out.inv.calls[1].analysis.downstream.length, 1);
  assert.equal(out.inv.calls[1].analysis.downstream[0].line, 4);
});
