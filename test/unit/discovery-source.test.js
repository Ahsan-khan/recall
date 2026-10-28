'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { withProject } = require('../helpers/scan-temp');
const { openProject } = require('../../src/core/files');
const { groundDiscoveries, rereadDiscoveries } = require('../../src/core/discovery-source');

function candidate(extra = {}) {
  return { id: 'synthetic-image', file: 'custom.mjs', line: 1, title: 'Describe a paper kite',
    summary: 'Supplies a description to a synthetic image model.', confidence: 'likely',
    inputs: [{ file: 'custom.mjs', line: 1, expression: '"blue paper kite"', role: 'prompt', slot: 'caption', shape: 'text' }],
    evidence: [{ file: 'custom.mjs', line: 1, reason: 'The text is passed to the custom image service.' }], upstreamIds: [], ...extra };
}

async function read(root) { return (await openProject(root)).project; }

test('Claude-discovered unfamiliar vendor inputs are source-grounded without a catalogue entry', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate()]);
    assert.equal(out.calls.length, 1);
    assert.equal(out.calls[0].name, 'Describe a paper kite');
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, true);
    const seg = out.calls[0].prompt.parts[0].segments[0];
    assert.equal(seg.value, 'blue paper kite');
    assert.equal(seg.editable, true);
    assert.equal(seg.source.file, 'custom.mjs');
    assert.equal(out.descriptors[0].version, 1);
    assert.ok(out.descriptors[0].anchor.path.length);
    assert.equal(out.issues.length, 0);
  });
});

test('missing or invented model text remains a visible possible finding and is never editable text', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate({ inputs: [{ line: 1, expression: '"Claude invented text"' }] })]);
    assert.equal(out.calls.length, 1);
    assert.equal(out.calls[0].analysis.discovery.confidence, 'possible');
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, false);
    const parts = out.calls[0].prompt.parts;
    assert.equal(parts[0].role, 'prompt');
    assert.equal(parts[0].segments[0].type, 'dynamic');
    assert.ok(parts[0].segments[0].expr.includes('blue paper kite'));
    assert.ok(!JSON.stringify(parts).includes('Claude invented text'));
    assert.equal(out.issues[0].kind, 'possible-call');
  });
});

test('ambiguous same-line expressions and definition-only references do not acquire edit permission', async () => {
  await withProject({ 'custom.mjs': 'const label = "same"; vendor.paint({ caption: "same" });\nconst SOURCE = "local source";\nvendor.paint({ caption: SOURCE });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [
      candidate({ inputs: [{ line: 1, expression: '"same"' }] }),
      candidate({ id: 'definition-only', line: 3, inputs: [{ line: 2, expression: '"local source"' }] }),
    ]);
    assert.equal(out.calls.length, 2);
    assert.ok(out.calls.every((c) => c.analysis.discovery.sourceChecked === false));
    assert.ok(out.calls[1].prompt.parts[0].segments.every((s) => s.editable !== true));
  });
});

test('out-of-project and unlisted file references never trigger reads outside the source listing', async () => {
  const reads = [];
  const project = { root: 'C:/synthetic', list: () => ['custom.mjs'], read: (file) => { reads.push(file); return { text: 'vendor.paint("kite");' }; } };
  const out = await groundDiscoveries(project, [candidate({ file: '../private.mjs' }), candidate({ file: 'C:/private.mjs' }), candidate({ file: 'absent.mjs' })]);
  assert.deepEqual(reads, []);
  assert.equal(out.calls.length, 0);
  assert.equal(out.issues.length, 3);
});

test('Python unfamiliar model inputs recover exact strings and message roles', async () => {
  await withProject({ 'custom.py': 'vendor.paint(caption="blue paper kite")\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate({ file: 'custom.py', inputs: [{ file: 'custom.py', line: 1, expression: '"blue paper kite"', role: 'user', slot: 'caption', shape: 'text' }] })]);
    assert.equal(out.calls.length, 1);
    assert.equal(out.calls[0].language, 'python');
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, true);
    assert.equal(out.calls[0].prompt.parts[0].role, 'user');
    assert.equal(out.calls[0].prompt.parts[0].segments[0].value, 'blue paper kite');
    assert.equal(out.calls[0].prompt.parts[0].segments[0].editable, true);
  });
});

test('novel prompt messages recover exact parts through a sink-site variable', async () => {
  await withProject({ 'custom.mjs': 'const turns = [{ role: "system", content: "Use synthetic kites." }, { role: "user", content: "blue" }];\nvendor.predict(turns);\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate({ line: 2, inputs: [{ line: 2, expression: 'turns', role: '*', slot: 'turns', shape: 'messages' }] })]);
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, true);
    assert.deepEqual(out.calls[0].prompt.parts.map((p) => p.role), ['system', 'user']);
    assert.deepEqual(out.calls[0].prompt.parts.map((p) => p.segments[0].value), ['Use synthetic kites.', 'blue']);
  });
});

test('possible semantics remain read-only even when source expressions are exact', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate({ confidence: 'possible' })]);
    assert.equal(out.calls[0].analysis.discovery.confidence, 'possible');
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, true);
    assert.equal(out.calls[0].prompt.parts[0].segments[0].editable, false);
  });
});

test('empty and tiny novel prompts stay visible and source-editable', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint("");\nvendor.paint("x");\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate({ inputs: [{ line: 1, expression: '""' }] }), candidate({ id: 'tiny', line: 2, inputs: [{ line: 2, expression: '"x"' }] })]);
    assert.deepEqual(out.calls.map((c) => c.prompt.parts[0].segments[0].value), ['', 'x']);
    assert.ok(out.calls.every((c) => c.prompt.parts[0].segments[0].editable));
  });
});

test('JS novel prompt edit is checked by descriptor rereading and changes only its original literal', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root, tools) => {
    const before = await groundDiscoveries(await read(root), [candidate()]);
    const seg = before.calls[0].prompt.parts[0].segments[0];
    const saved = await tools.save('custom.mjs', [{ source: seg.source, newValue: 'red paper boat\nwith sails' }], { discoveryDescriptors: before.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(tools.read('custom.mjs'), 'vendor.paint({ caption: "red paper boat\\nwith sails" });\n');
    const after = await rereadDiscoveries(await read(root), before.descriptors);
    assert.equal(after.calls[0].analysis.discovery.sourceChecked, true);
    assert.equal(after.calls[0].prompt.parts[0].segments[0].value, 'red paper boat\nwith sails');
  });
});

test('Python novel prompt edit is checked without a new AI call', async () => {
  await withProject({ 'custom.py': 'vendor.paint(caption="blue paper kite")\n' }, async (root, tools) => {
    const before = await groundDiscoveries(await read(root), [candidate({ file: 'custom.py', inputs: [{ file: 'custom.py', line: 1, expression: '"blue paper kite"' }] })]);
    const seg = before.calls[0].prompt.parts[0].segments[0];
    const saved = await tools.save('custom.py', [{ source: seg.source, newValue: 'red paper boat' }], { discoveryDescriptors: before.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const after = await rereadDiscoveries(await read(root), before.descriptors);
    assert.equal(after.calls[0].prompt.parts[0].segments[0].value, 'red paper boat');
    assert.equal(after.calls[0].analysis.discovery.sourceChecked, true);
  });
});

test('malformed candidates cannot prevent the following valid source finding', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [null, {}, candidate({ inputs: [null] }), candidate({ line: 0 }), candidate()]);
    assert.equal(out.calls.length, 3);
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, false);
    assert.equal(out.calls[1].analysis.discovery.sourceChecked, false);
    assert.equal(out.calls[2].analysis.discovery.sourceChecked, true);
  });
});

test('syntax errors in JavaScript and malformed Python dictionaries are read-only possible findings', async () => {
  await withProject({
    'custom.mjs': 'vendor.paint({ caption: "blue paper kite", broken: });\n',
    'custom.py': 'vendor.paint({"caption": "blue paper kite", "broken": })\n',
  }, async (root) => {
    const out = await groundDiscoveries(await read(root), [candidate(), candidate({ id: 'broken-python', file: 'custom.py', inputs: [{ file: 'custom.py', line: 1, expression: '"blue paper kite"' }] })]);
    assert.equal(out.calls.length, 2);
    assert.ok(out.calls.every((c) => !c.analysis.discovery.sourceChecked));
    assert.ok(out.calls.every((c) => c.prompt.parts.every((p) => p.segments.every((s) => s.editable !== true))));
    assert.ok(out.issues.every((i) => i.kind === 'possible-call'));
  });
});

test('descriptor format and structural path mismatches stay visible and cannot be edited', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const initial = await groundDiscoveries(await read(root), [candidate()]);
    const version = structuredClone(initial.descriptors[0]);
    version.version = 100;
    const wrongPath = structuredClone(initial.descriptors[0]);
    wrongPath.inputs[0].path = [999999];
    const wrongKind = structuredClone(initial.descriptors[0]);
    wrongKind.anchor.kind = -10;
    const out = await rereadDiscoveries(await read(root), [version, wrongPath, wrongKind, initial.descriptors[0]]);
    assert.equal(out.calls.length, 4);
    assert.deepEqual(out.calls.map((c) => c.analysis.discovery.sourceChecked), [false, false, false, true]);
    assert.ok(out.calls.slice(0, 3).every((c) => c.prompt.parts.every((p) => p.segments.every((s) => s.editable !== true))));
  });
});

test('candidate and per-candidate input limits explicitly report incomplete checking', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const many = [candidate(), ...Array.from({ length: 2000 }, () => null)];
    const capped = await groundDiscoveries(await read(root), many);
    assert.equal(capped.calls.length, 1);
    assert.ok(capped.issues.some((i) => i.message.includes('2000') && i.message.includes('incomplete')));
    const tooManyInputs = candidate({ inputs: Array.from({ length: 101 }, () => candidate().inputs[0]) });
    const inputs = await groundDiscoveries(await read(root), [tooManyInputs]);
    assert.equal(inputs.calls[0].analysis.discovery.sourceChecked, false);
    assert.ok(inputs.issues.some((i) => i.message.includes('100') && i.message.includes('not all')));
    const reread = await rereadDiscoveries(await read(root), inputs.descriptors);
    assert.equal(reread.calls[0].analysis.discovery.sourceChecked, false);
    assert.ok(reread.calls[0].prompt.parts.every((p) => p.segments.every((s) => s.editable !== true)));
  });
});

test('initially unlocated inputs never become editable merely because a descriptor lost a missing path', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const initial = await groundDiscoveries(await read(root), [candidate({ inputs: [candidate().inputs[0], { line: 1, expression: '"missing"' }] })]);
    assert.equal(initial.calls[0].analysis.discovery.sourceChecked, false);
    const reread = await rereadDiscoveries(await read(root), initial.descriptors);
    assert.equal(reread.calls[0].analysis.discovery.sourceChecked, false);
    assert.ok(reread.calls[0].prompt.parts.every((p) => p.segments.every((s) => s.editable !== true)));
  });
});

test('descriptor rereading rejects a changed destination even if its structural AST paths match', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root) => {
    const initial = await groundDiscoveries(await read(root), [candidate()]);
    const fs = require('node:fs');
    const path = require('node:path');
    fs.writeFileSync(path.join(root, 'custom.mjs'), 'ui.render({ caption: "blue paper kite" });\n');
    const reread = await rereadDiscoveries(await read(root), initial.descriptors);
    assert.equal(reread.calls[0].analysis.discovery.sourceChecked, false);
    assert.match(reread.calls[0].analysis.discovery.reason, /changed since discovery/);
    assert.equal(reread.calls[0].prompt.parts[0].segments[0].editable, false);
  });
});

test('prompt source inside an imported helper remains editable without AI after the helper text changes', async () => {
  await withProject({
    'custom.mjs': 'import { describe } from "./words.mjs";\nvendor.paint({ caption: describe("kite") });\n',
    'words.mjs': 'export function describe(subject) { return `Draw a ${subject}.`; }\n',
  }, async (root, tools) => {
    const initial = await groundDiscoveries(await read(root), [candidate({ line: 2, inputs: [{ file: 'custom.mjs', line: 2, expression: 'describe("kite")', role: 'prompt', slot: 'caption', shape: 'text' }] })]);
    assert.equal(initial.calls[0].analysis.discovery.sourceChecked, true);
    const segment = initial.calls[0].prompt.parts[0].segments.find((s) => s.type === 'text' && s.value === 'Draw a ');
    assert.equal(segment.source.file, 'words.mjs');
    const saved = await tools.save('words.mjs', [{ source: segment.source, newValue: 'Sketch a ' }], { discoveryDescriptors: initial.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const reread = await rereadDiscoveries(await read(root), initial.descriptors);
    assert.equal(reread.calls[0].analysis.discovery.sourceChecked, true);
    assert.ok(reread.calls[0].prompt.parts[0].segments.some((s) => s.type === 'text' && s.value === 'Sketch a '));
  });
});

test('source grounding and edit descriptors preserve Unicode, BOM byte offsets, and CRLF', async () => {
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('vendor.paint("🪁 café");\r\n')]);
  await withProject({ 'custom.mjs': bytes }, async (root, tools) => {
    const initial = await groundDiscoveries(await read(root), [candidate({ inputs: [{ line: 1, expression: '"🪁 café"' }] })]);
    const segment = initial.calls[0].prompt.parts[0].segments[0];
    assert.equal(segment.value, '🪁 café');
    assert.equal(segment.source.start, 16);
    const saved = await tools.save('custom.mjs', [{ source: segment.source, newValue: '🚢 雪' }], { discoveryDescriptors: initial.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const reread = await rereadDiscoveries(await read(root), initial.descriptors);
    assert.equal(reread.calls[0].prompt.parts[0].segments[0].value, '🚢 雪');
    assert.equal(tools.read('custom.mjs'), '\uFEFFvendor.paint("🚢 雪");\r\n');
  });
});

test('concat fragments stay possible while the full combined model input is source-checked', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "prefix " + "suffix" });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [
      candidate({ id: 'fragment', inputs: [{ line: 1, expression: '"suffix"' }] }),
      candidate({ id: 'whole', inputs: [{ line: 1, expression: '"prefix " + "suffix"' }] }),
    ]);
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, false);
    assert.ok(out.calls[0].prompt.parts[0].segments.every((s) => s.editable !== true));
    assert.equal(out.calls[1].analysis.discovery.sourceChecked, true);
    assert.equal(out.calls[1].prompt.parts[0].segments.map((s) => s.value || '').join(''), 'prefix suffix');
  });
});

test('nested helper arguments cannot be mistaken for the full outer model input', async () => {
  await withProject({ 'custom.mjs': 'function wrap(piece) { return "prefix " + piece; }\nvendor.paint({ caption: wrap("suffix") });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [
      candidate({ id: 'fragment', line: 2, inputs: [{ line: 2, expression: '"suffix"' }] }),
      candidate({ id: 'whole', line: 2, inputs: [{ line: 2, expression: 'wrap("suffix")' }] }),
    ]);
    assert.equal(out.calls[0].analysis.discovery.sourceChecked, false);
    assert.equal(out.calls[1].analysis.discovery.sourceChecked, true);
    assert.equal(out.calls[1].prompt.parts[0].segments.map((s) => s.value || '').join(''), 'prefix suffix');
  });
});

test('template fields and copied template chunks do not become independent complete prompts', async () => {
  await withProject({ 'custom.mjs': 'const topic = "kite";\nvendor.paint({ caption: `prefix ${topic} suffix` });\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [
      candidate({ id: 'field', line: 2, inputs: [{ line: 2, expression: 'topic' }] }),
      candidate({ id: 'chunk', line: 2, inputs: [{ line: 2, expression: '` suffix`' }] }),
      candidate({ id: 'whole', line: 2, inputs: [{ line: 2, expression: '`prefix ${topic} suffix`' }] }),
    ]);
    assert.deepEqual(out.calls.map((c) => c.analysis.discovery.sourceChecked), [false, false, true]);
    assert.ok(out.calls[2].prompt.parts[0].segments.some((s) => s.type === 'placeholder' && s.expr === 'topic'));
  });
});

test('Python concat and nested helper fragments stay possible while whole expressions are source-checked', async () => {
  await withProject({ 'custom.py': 'def wrap(piece):\n    return "prefix " + piece\nvendor.paint(caption="prefix " + "suffix")\nvendor.paint(caption=wrap("suffix"))\n' }, async (root) => {
    const out = await groundDiscoveries(await read(root), [
      candidate({ id: 'concat-piece', file: 'custom.py', line: 3, inputs: [{ file: 'custom.py', line: 3, expression: '"suffix"' }] }),
      candidate({ id: 'concat-whole', file: 'custom.py', line: 3, inputs: [{ file: 'custom.py', line: 3, expression: '"prefix " + "suffix"' }] }),
      candidate({ id: 'helper-piece', file: 'custom.py', line: 4, inputs: [{ file: 'custom.py', line: 4, expression: '"suffix"' }] }),
      candidate({ id: 'helper-whole', file: 'custom.py', line: 4, inputs: [{ file: 'custom.py', line: 4, expression: 'wrap("suffix")' }] }),
    ]);
    assert.deepEqual(out.calls.map((c) => c.analysis.discovery.sourceChecked), [false, true, false, true]);
    assert.equal(out.calls[1].prompt.parts[0].segments.map((s) => s.value || '').join(''), 'prefix suffix');
  });
});

test('different fields at one novel model anchor can be edited without invalidating sibling guards', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue kite", avoid: "blur", model: "synthetic-v1" });\n' }, async (root, tools) => {
    const initial = await groundDiscoveries(await read(root), [
      candidate({ id: 'caption', inputs: [{ line: 1, expression: '"blue kite"', slot: 'caption' }] }),
      candidate({ id: 'avoid', inputs: [{ line: 1, expression: '"blur"', slot: 'avoid' }] }),
    ]);
    assert.equal(initial.descriptors[0].anchor.signature, initial.descriptors[1].anchor.signature);
    const seg = initial.calls[0].prompt.parts[0].segments[0];
    const saved = await tools.save('custom.mjs', [{ source: seg.source, newValue: 'red paper boat' }], { discoveryDescriptors: initial.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const reread = await rereadDiscoveries(await read(root), initial.descriptors);
    assert.ok(reread.calls.every((c) => c.analysis.discovery.sourceChecked));
    assert.deepEqual(reread.calls.map((c) => c.prompt.parts[0].segments[0].value), ['red paper boat', 'blur']);
    const fs = require('node:fs');
    const path = require('node:path');
    fs.writeFileSync(path.join(root, 'custom.mjs'), tools.read('custom.mjs').replace('synthetic-v1', 'different-model'));
    const changedModel = await rereadDiscoveries(await read(root), initial.descriptors);
    assert.ok(changedModel.calls.every((c) => !c.analysis.discovery.sourceChecked), 'model control text is never masked by sibling prompt guards');
  });
});

test('a generic discovery descriptor never vetoes an independently read ComfyUI conditional branch edit', async () => {
  const expression = 'flag ? "synthetic kite" : "synthetic boat"';
  await withProject({ 'custom.mjs': 'export function build(flag) { return { class_type: "CLIPTextEncode", inputs: { text: ' + expression + ' } }; }\n' }, async (root, tools) => {
    const discovered = await groundDiscoveries(await read(root), [candidate({ inputs: [{ line: 1, expression }] })]);
    const inventory = (await tools.scan()).inv;
    const seg = inventory.calls.find((c) => c.prompt.parts[0].segments[0].value === 'synthetic kite').prompt.parts[0].segments[0];
    const saved = await tools.save('custom.mjs', [{ source: seg.source, newValue: 'synthetic balloon' }], { discoveryDescriptors: discovered.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.ok(tools.read('custom.mjs').includes('synthetic balloon'));
  });
});

test('an unlinked possible discovery never vetoes an independently editable source template', async () => {
  await withProject({ 'custom.mjs': 'const BASE_PROMPT = "synthetic kite";\nvendor.paint(BASE_PROMPT);\n' }, async (root, tools) => {
    const discovered = await groundDiscoveries(await read(root), [candidate({ line: 2, inputs: [{ line: 1, expression: '"synthetic kite"' }] })]);
    assert.equal(discovered.calls[0].analysis.discovery.sourceChecked, false);
    const seg = (await tools.scan()).inv.templates[0].prompt.parts[0].segments[0];
    const saved = await tools.save('custom.mjs', [{ source: seg.source, newValue: 'synthetic boat' }], { discoveryDescriptors: discovered.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
  });
});

test('possible-only discoveries never authorize a save without an independent editable reading', async () => {
  await withProject({ 'custom.mjs': 'vendor.paint({ caption: "blue paper kite" });\n' }, async (root, tools) => {
    const found = await groundDiscoveries(await read(root), [candidate({ confidence: 'possible' })]);
    const seg = found.calls[0].prompt.parts[0].segments[0];
    const saved = await tools.save('custom.mjs', [{ source: seg.source, newValue: 'red paper boat' }], { discoveryDescriptors: found.descriptors });
    assert.equal(saved.ok, false);
    assert.ok(['STALE', 'NOT_EDITABLE'].includes(saved.code));
    assert.equal(tools.read('custom.mjs'), 'vendor.paint({ caption: "blue paper kite" });\n');
  });
});

test('a novel editable field is not hidden by a known call whose other input remains unresolved', async () => {
  const original = 'client.responses.create({ input: runtimePayload, caption: "blue paper kite" });\n';
  await withProject({ 'custom.mjs': original }, async (root, tools) => {
    const initial = await groundDiscoveries(await read(root), [candidate()]);
    const baseline = (await tools.scan()).inv;
    assert.equal(baseline.calls.length, 1);
    assert.equal(baseline.calls[0].prompt.status, 'unresolved');
    const source = initial.calls[0].prompt.parts[0].segments[0].source;
    const saved = await tools.save('custom.mjs', [{ source, newValue: 'red paper boat' }], { discoveryDescriptors: initial.descriptors });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    const reread = await rereadDiscoveries(await read(root), initial.descriptors);
    const current = reread.calls[0].prompt.parts[0].segments[0].source;
    const undo = await tools.save('custom.mjs', [{ source: current, newValue: 'blue paper kite' }], { discoveryDescriptors: reread.descriptors });
    assert.equal(undo.ok, true, JSON.stringify(undo));
    assert.equal(tools.read('custom.mjs'), original);
  });
});

test('the save worker preserves and undoes a novel field beside an unresolved known input', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { scanProject } = require('../../src/core');
  const { runJob } = require('../../src/main/scan-host');
  const original = 'client.responses.create({ input: runtimePayload, caption: "blue paper kite" });\n';
  await withProject({ 'custom.mjs': original }, async (root, tools) => {
    let requests = 0;
    const client = { beta: { messages: { stream() {
      requests++;
      return { async finalMessage() { return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ candidates: [candidate()], notes: '' }) }] }; } };
    } } } };
    const before = await scanProject(root, { discovery: { client } });
    const initial = before.calls.find((c) => c.api.id === 'discovery.prompt');
    assert.ok(initial);
    const save = async (inventory, source, newValue) => runJob({ type: 'save', root, file: source.file,
      edits: [{ source, newValue }], expectedSha256: inventory.files.find((f) => f.path === source.file).sha256,
      discoveryDescriptors: inventory.calls.map((c) => c.analysis && c.analysis.discoveryDescriptor).filter(Boolean),
      discoveryCoverage: inventory.discovery }, { coreDir: path.resolve(__dirname, '../../src/core') });
    const saved = await save(before, initial.prompt.parts[0].segments[0].source, 'red paper boat');
    assert.equal(saved.edit.ok, true, JSON.stringify(saved));
    assert.equal(saved.inventory.calls.length, 2);
    const current = saved.inventory.calls.find((c) => c.id === initial.id);
    assert.ok(current, 'the same prompt id survives saving for the renderer undo action');
    assert.equal(current.prompt.parts[0].segments[0].value, 'red paper boat');
    assert.equal(current.analysis.discovery.sourceChecked, true);
    const undone = await save(saved.inventory, current.prompt.parts[0].segments[0].source, 'blue paper kite');
    assert.equal(undone.edit.ok, true, JSON.stringify(undone));
    assert.equal(tools.read('custom.mjs'), original);
    assert.deepEqual(fs.readdirSync(root), ['custom.mjs']);
    assert.equal(requests, 1, 'save and undo reuse checked source descriptors without another model call');
  });
});
