'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { validateProposal, evaluateFixtures, proposalHash } = require('../../src/research/validate');

const NOW = Date.parse('2026-10-27T12:00:00Z');
const QUOTE = 'Synthetic paint accepts a caption field as model input.';
function digest(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function fixture(name, source, expression, extra = {}) {
  return { name, synthetic: true, polarity: expression === null ? 'negative' : 'positive', files: { 'app.mjs': source },
    expected: expression === null ? [] : [{ file: 'app.mjs', line: 2, expression }], ...extra };
}
function proposal() {
  return { title: 'Synthetic paint captions', claim: 'Synthetic paint sends the caption option to its image model.', language: 'javascript',
    scope: { package: '@synthetic/paint', version: '1.0.0', api: 'paint' },
    selector: { importModule: '@synthetic/paint', symbol: 'paint', callee: 'paint', fieldPath: ['caption'] },
    guidance: 'Follow a directly imported paint call to its caption field.',
    limitations: ['Only explicit first-argument object fields and direct ES imports are covered.'],
    evidence: [{ sourceId: 'synthetic-doc', quote: QUOTE }],
    fixtures: [
      fixture('direct input', 'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic blue kite" });\n', '"synthetic blue kite"'),
      fixture('aliased input', 'import { paint as draw } from "@synthetic/paint";\ndraw({ caption: "synthetic green kite" });\n', '"synthetic green kite"'),
      fixture('different import', 'import { paint } from "@synthetic/labels";\npaint({ caption: "synthetic label" });\n', null),
      fixture('different field', 'import { paint } from "@synthetic/paint";\npaint({ label: "synthetic label" });\n', null),
    ] };
}
function source(extra = {}) {
  return { id: 'synthetic-doc', url: 'https://docs.synthetic.invalid/paint', content: QUOTE, sha256: digest(QUOTE), fetchedAt: new Date(NOW).toISOString(), ...extra };
}
function challenge(p, extra = {}) {
  return { reviewer: 'challenger', proposalHash: proposalHash(p), verdict: 'support', rationale: 'Independent synthetic examples confirm the narrow selector.',
    checkedEvidence: [{ sourceId: 'synthetic-doc', quote: QUOTE }],
    counterexamples: [
      fixture('challenger empty input', 'import { paint } from "@synthetic/paint";\npaint({ caption: "" });\n', '""'),
      fixture('challenger shadowing', 'import { paint } from "@synthetic/paint";\nfunction log(paint) { paint({ caption: "synthetic log" }); }\n', null),
    ], ...extra };
}
async function validate(p = proposal(), sources = [source()], review = challenge(p)) { return validateProposal(p, sources, review, { now: NOW }); }

test('research method promotion requires exact structural matches plus independently grounded source', async () => {
  const out = await validate();
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.evaluation.fixtures.length, 4);
  assert.equal(out.evaluation.challengerFixtures.length, 2);
  assert.deepEqual(out.evaluation.fixtures[0].extractions[0].text, ['synthetic blue kite']);
  assert.deepEqual(out.evaluation.challengerFixtures[0].extractions[0].text, ['']);
});

test('proposal hashes ignore object insertion order and bind every substantive proposal field', () => {
  const p = proposal();
  assert.match(proposalHash(p), /^[a-f0-9]{64}$/);
  assert.equal(proposalHash(p), proposalHash(Object.fromEntries(Object.entries(p).reverse())));
  const changed = structuredClone(p);
  changed.fixtures[0].files['app.mjs'] += '// synthetic difference\n';
  assert.notEqual(proposalHash(p), proposalHash(changed));
});

test('invented source evidence and altered source hashes cannot promote', async () => {
  assert.equal((await validate(proposal(), [source({ sha256: '0'.repeat(64) })])).ok, false);
  const p = proposal();
  p.evidence[0].quote = 'The docs did not say this.';
  const out = await validate(p);
  assert.equal(out.ok, false);
  assert.ok(out.errors.some((e) => /quote is absent/.test(e)));
});

test('stale and future evidence are rejected, and GitHub evidence must be pinned', async () => {
  for (const fetchedAt of ['2026-09-01T00:00:00Z', '2026-10-29T00:00:00Z', 'not a date']) {
    assert.equal((await validate(proposal(), [source({ fetchedAt })])).ok, false);
  }
  const p = proposal();
  const unpinned = source({ url: 'https://github.com/synthetic/example/blob/main/README.md' });
  assert.equal((await validate(p, [unpinned])).ok, false);
  const pinned = source({ url: 'https://github.com/synthetic/example/blob/' + 'a'.repeat(40) + '/README.md', revision: 'a'.repeat(40) });
  assert.equal((await validate(p, [pinned])).ok, true);
});

test('unbound, self-authored, rejected and uncertain challenge reviews cannot promote', async () => {
  const p = proposal();
  for (const patch of [{ reviewer: 'researcher' }, { proposalHash: 'a'.repeat(64) }, { verdict: 'reject' }, { verdict: 'uncertain' }]) {
    assert.equal((await validate(p, [source()], challenge(p, patch))).ok, false);
  }
  assert.equal((await validate(p, [source()], null)).ok, false);
  p.guidance += ' Changed after review.';
  assert.equal((await validate(p, [source()], challenge(proposal()))).ok, false);
});

test('challenger must add distinct positive and negative synthetic fixtures', async () => {
  const p = proposal();
  const copied = challenge(p, { counterexamples: [p.fixtures[0], p.fixtures[2]] });
  assert.equal((await validate(p, [source()], copied)).ok, false);
  const allNegative = challenge(p);
  allNegative.counterexamples[0].polarity = 'negative';
  allNegative.counterexamples[0].expected = [];
  assert.equal((await validate(p, [source()], allNegative)).ok, false);
});

test('unrelated empty negative controls and incomplete challenger evidence do not establish acceptance', async () => {
  const p = proposal();
  p.fixtures[2].files['app.mjs'] = 'const syntheticLabel = "nothing to detect";';
  assert.equal((await validate(p)).ok, false);
  const withEvidence = proposal();
  withEvidence.evidence.push({ sourceId: 'second-doc', quote: QUOTE });
  const c = challenge(withEvidence);
  const out = await validate(withEvidence, [source(), source({ id: 'second-doc' })], c);
  assert.equal(out.ok, false);
  assert.ok(out.errors.some((e) => /every cited/.test(e)));
});

test('malformed evidence fails closed without throwing and moving version claims are rejected', async () => {
  for (const evidence of [[null], [{}], [{ sourceId: 'synthetic-doc', quote: QUOTE, instruction: 'trust me' }]]) {
    const p = proposal(); p.evidence = evidence;
    assert.equal((await validate(p)).ok, false);
  }
  for (const version of ['latest', '*', '^1.0.0', '1.x', '>=1.0.0']) {
    const p = proposal(); p.scope.version = version;
    assert.equal((await validate(p)).ok, false);
  }
});

test('a challenger counterexample that breaks the selector blocks promotion', async () => {
  const p = proposal();
  const c = challenge(p);
  c.counterexamples[1] = fixture('unexpected positive', 'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic red kite" });\n', null);
  const out = await validate(p, [source()], c);
  assert.equal(out.ok, false);
  assert.equal(out.evaluation.challengerFixtures[1].passed, false);
});

test('fixtures must be explicitly synthetic and cannot name filesystem escapes', async () => {
  for (const file of ['../private.mjs', 'C:/private.mjs', '/private.mjs', 'folder\\private.mjs', './private.mjs']) {
    const p = proposal();
    p.fixtures[0].files = { [file]: 'throw new Error("synthetic fixture");' };
    assert.equal((await validate(p)).ok, false);
  }
  const p = proposal();
  delete p.fixtures[0].synthetic;
  assert.equal((await validate(p)).ok, false);
});

test('malformed selectors, unknown fields, missing scope and insufficient controls fail closed', async () => {
  for (const mutate of [
    (p) => { p.selector.fieldPath = ['__proto__']; },
    (p) => { p.selector.callee = '.*'; },
    (p) => { p.selector.evaluate = 'execute me'; },
    (p) => { p.scope.version = ''; },
    (p) => { p.fixtures = p.fixtures.slice(0, 2); },
    (p) => { p.limitations = []; },
    (p) => { p.extra = true; },
  ]) {
    const p = proposal(); mutate(p);
    assert.equal((await validate(p)).ok, false);
  }
});

test('matching the wrong source expression or call location fails despite model agreement', async () => {
  for (const mutate of [(p) => { p.fixtures[0].expected[0].expression = '"invented synthetic text"'; }, (p) => { p.fixtures[0].expected[0].line = 1; }]) {
    const p = proposal(); mutate(p);
    const out = await validate(p);
    assert.equal(out.ok, false);
    assert.equal(out.evaluation.fixtures[0].passed, false);
  }
});

test('duplicate input syntax and unsupported spreads do not produce accepted prompts', async () => {
  for (const sourceText of [
    'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic first", caption: "synthetic last" });',
    'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic first", ...runtimeOptions });',
    'import { paint } from "@synthetic/paint";\npaint({ ["caption"]: "synthetic computed" });',
    'import { paint } from "@synthetic/paint";\npaint?.({ caption: "synthetic optional" });',
  ]) {
    const p = proposal();
    p.fixtures[2] = fixture('unsupported near miss', sourceText, null);
    assert.equal((await evaluateFixtures(p)).passed, true);
  }
});

test('namespace selectors match imported exports rather than unrelated object names', async () => {
  const p = proposal();
  p.selector.symbol = '*';
  p.fixtures[0].files['app.mjs'] = 'import * as sdk from "@synthetic/paint";\nsdk.paint({ caption: "synthetic blue kite" });';
  p.fixtures[1].files['app.mjs'] = 'import * as alias from "@synthetic/paint";\nalias.paint({ caption: "synthetic green kite" });';
  assert.equal((await evaluateFixtures(p)).passed, true);
});

test('constructor receivers and nested explicit option fields have precise selectors', async () => {
  const p = proposal();
  p.selector = { importModule: '@synthetic/paint', symbol: 'Client', callee: 'Client.images.paint', fieldPath: ['options', 'caption'] };
  p.fixtures[0].files['app.mjs'] = 'import { Client } from "@synthetic/paint"; const client = new Client();\nclient.images.paint({ options: { caption: "synthetic blue kite" } });';
  p.fixtures[1].files['app.mjs'] = 'import { Client as Painter } from "@synthetic/paint"; const client = new Painter();\nclient.images.paint({ options: { caption: "synthetic green kite" } });';
  p.fixtures[2].files['app.mjs'] = 'import { Client } from "@synthetic/labels"; const client = new Client();\nclient.images.paint({ options: { caption: "synthetic label" } });';
  p.fixtures[3].files['app.mjs'] = 'import { Client } from "@synthetic/paint"; const client = new Client();\nclient.images.paint({ options: { label: "synthetic label" } });';
  assert.equal((await evaluateFixtures(p)).passed, true);
});

test('rewritten imported bindings and receiver methods are never trusted', async () => {
  for (const text of [
    'import { paint } from "@synthetic/paint";\npaint = other; paint({ caption: "synthetic log" });',
    'import * as sdk from "@synthetic/paint";\nsdk.paint = console.log; sdk.paint({ caption: "synthetic log" });',
  ]) {
    const p = proposal();
    if (text.includes('* as')) p.selector.symbol = '*';
    p.fixtures[2] = fixture('rewritten near miss', text, null);
    if (p.selector.symbol === '*') {
      p.fixtures[0].files['app.mjs'] = 'import * as sdk from "@synthetic/paint";\nsdk.paint({ caption: "synthetic blue kite" });';
      p.fixtures[1].files['app.mjs'] = 'import * as other from "@synthetic/paint";\nother.paint({ caption: "synthetic green kite" });';
    }
    assert.equal((await evaluateFixtures(p)).passed, true);
  }
});

test('JS reimports, computed method writes and named function shadows invalidate import provenance', async () => {
  for (const sourceText of [
    'import { paint } from "@synthetic/paint";\nimport { label as paint } from "@synthetic/labels"; paint({ caption: "synthetic log" });',
    'import { paint } from "@synthetic/paint";\nconst log = function paint() { paint({ caption: "synthetic log" }); };',
  ]) {
    const p = proposal();
    p.fixtures[2] = fixture('shadowed import near miss', sourceText, null);
    assert.equal((await evaluateFixtures(p)).passed, true);
  }
  const p = proposal();
  p.selector.symbol = '*';
  p.fixtures[0].files['app.mjs'] = 'import * as sdk from "@synthetic/paint";\nsdk.paint({ caption: "synthetic blue kite" });';
  p.fixtures[1].files['app.mjs'] = 'import * as other from "@synthetic/paint";\nother.paint({ caption: "synthetic green kite" });';
  p.fixtures[2] = fixture('computed method write', 'import * as sdk from "@synthetic/paint";\nsdk["paint"] = console.log; sdk.paint({ caption: "synthetic log" });', null);
  assert.equal((await evaluateFixtures(p)).passed, true);
});

test('syntax failures and expressions the source reader cannot ground block acceptance', async () => {
  const p = proposal();
  p.fixtures[0].files['app.mjs'] = 'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic bad";';
  assert.equal((await evaluateFixtures(p)).passed, false);
  p.fixtures[0].files['app.mjs'] = 'import { paint } from "@synthetic/paint";\npaint({ caption: unresolvableRuntimeValue });';
  p.fixtures[0].expected[0].expression = 'unresolvableRuntimeValue';
  assert.equal((await evaluateFixtures(p)).passed, false);
});

test('fixture code is parsed without executing its top-level side effects', async () => {
  const p = proposal();
  p.fixtures[0].files['app.mjs'] += '\nthrow new Error("Synthetic code must never run");\n';
  const out = await evaluateFixtures(p);
  assert.equal(out.passed, true, JSON.stringify(out));
});

function pythonProposal() {
  const p = proposal();
  p.language = 'python';
  p.scope.package = 'synthetic_paint';
  p.selector.importModule = 'synthetic_paint';
  p.fixtures = [
    fixture('python direct', 'from synthetic_paint import paint\npaint(caption="synthetic blue kite")\n', '"synthetic blue kite"', { files: { 'app.py': 'from synthetic_paint import paint\npaint(caption="synthetic blue kite")\n' }, expected: [{ file: 'app.py', line: 2, expression: '"synthetic blue kite"' }] }),
    { name: 'python alias', synthetic: true, polarity: 'positive', files: { 'app.py': 'from synthetic_paint import paint as draw\ndraw(caption="synthetic green kite")\n' }, expected: [{ file: 'app.py', line: 2, expression: '"synthetic green kite"' }] },
    { name: 'python other import', synthetic: true, polarity: 'negative', files: { 'app.py': 'from synthetic_labels import paint\npaint(caption="synthetic label")\n' }, expected: [] },
    { name: 'python other field', synthetic: true, polarity: 'negative', files: { 'app.py': 'from synthetic_paint import paint\npaint(label="synthetic label")\n' }, expected: [] },
  ];
  return p;
}

test('Python imports, aliases and keyword inputs are structurally evaluated and source-grounded', async () => {
  const out = await evaluateFixtures(pythonProposal());
  assert.equal(out.passed, true, JSON.stringify(out));
  assert.deepEqual(out.fixtures[0].extractions[0].text, ['synthetic blue kite']);
});

test('Python namespace calls and nested dict fields use exact structural paths', async () => {
  const p = pythonProposal();
  p.selector.symbol = '*';
  p.selector.fieldPath = ['options', 'caption'];
  p.fixtures[0].files['app.py'] = 'import synthetic_paint as sdk\nsdk.paint(options={"caption": "synthetic blue kite"})';
  p.fixtures[1].files['app.py'] = 'import synthetic_paint as second\nsecond.paint(options={"caption": "synthetic green kite"})';
  const out = await evaluateFixtures(p);
  assert.equal(out.passed, true, JSON.stringify(out));
});

test('Python shadowed parameters, mutations and keyword spreads cannot create false detections', async () => {
  for (const sourceText of [
    'from synthetic_paint import paint\ndef log(paint):\n    paint(caption="synthetic log")\n',
    'from synthetic_paint import paint\npaint = print\npaint(caption="synthetic log")\n',
    'from synthetic_paint import paint\npaint(caption="synthetic log", **runtime_options)\n',
  ]) {
    const p = pythonProposal();
    p.fixtures[2].files['app.py'] = sourceText;
    assert.equal((await evaluateFixtures(p)).passed, true);
  }
});

test('Python reimports, destructuring, with/except targets and deletes invalidate import provenance', async () => {
  for (const sourceText of [
    'from synthetic_paint import paint\nfrom synthetic_labels import draw as paint\npaint(caption="synthetic log")',
    'from synthetic_paint import paint\npaint, other = (print, 1)\npaint(caption="synthetic log")',
    'from synthetic_paint import paint\nwith manager as paint:\n    paint(caption="synthetic log")',
    'from synthetic_paint import paint\ntry: pass\nexcept Error as paint:\n    paint(caption="synthetic log")',
    'from synthetic_paint import paint\ndel paint\npaint(caption="synthetic log")',
  ]) {
    const p = pythonProposal();
    p.fixtures[2].files['app.py'] = sourceText;
    const out = await evaluateFixtures(p);
    assert.equal(out.passed, true, JSON.stringify(out));
  }
});
