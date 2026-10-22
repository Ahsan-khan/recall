'use strict';

// The edit round trip core/edit.js will run with the Python helpers (SPEC 7 and 9): encode a new
// value with encodeContent(literal, value), splice it into the file bytes at the literal's
// content range, re-parse, and check that the literal now decodes to exactly that value, that no
// other prompt text changed, and that the parser error count did not grow. All in memory.

const test = require('node:test');
const assert = require('node:assert/strict');

const { analyzePython, encodeContent, decodeLiteral, parsePython, countPythonErrors, findLiteralAt, literalValue } = require('../../src/core/python');
const { renderPrompt } = require('../../src/core/model');

const CATALOG = {
  version: 1,
  python: [{
    id: 'acme.chat.create', provider: 'acme', kind: 'sdk', label: 'Acme chat', packages: ['acme'],
    match: { methodChain: ['chat', 'create'] },
    slots: [{ arg: 'system', role: 'system', shape: 'text' }, { arg: 'messages', role: '*', shape: 'messages' }],
  }, {
    id: 'tmpl.Template', provider: 'tmpl', kind: 'framework', label: 'Template', packages: ['tmpl'],
    match: { construct: 'Template' }, slots: [{ arg: 0, role: 'template', shape: 'text', templateVars: 'braces' }],
  }],
  javascript: [],
};

function project(files) {
  const map = new Map(Object.entries(files).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')]));
  const sorted = [...map.keys()].sort();
  return {
    root: 'C:/no-such-project',
    files: sorted.map((p) => ({ path: p })),
    list: () => sorted.slice(),
    language: (rel) => (rel.endsWith('.py') ? 'python' : null),
    isCandidate: () => true,
    read: (rel) => {
      const bytes = map.get(rel);
      if (!bytes) throw Object.assign(new Error('missing'), { code: 'NOT_FOUND' });
      let text = bytes.toString('utf8');
      const bom = text.charCodeAt(0) === 0xfeff;
      if (bom) text = text.slice(1);
      return { bytes, text, bom };
    },
    grep: (re) => sorted.filter((k) => new RegExp(re.source, re.flags.replace('g', '')).test(map.get(k).toString('utf8'))),
  };
}

const B = '\\';
const TRICKY = [
  'plain', 'it\'s "quoted"', 'back' + B + 'slash', 'new\nline', 'two\n\nlines', 'tab\there', 'braces {x} {{y}}',
  '${dollar}', '😀 中文 é', '"""', "'''", 'ends with "', "ends with '", 'percent %s %%', 'cr\rhere', '\u2028',
];

function textSegments(out) {
  const segs = [];
  for (const c of out.calls) for (const p of c.prompt.parts) for (const s of p.segments) if (s.type === 'text') segs.push(s);
  return segs;
}

/** Applies one edit like core/edit.js, rescans, and checks the result. Returns 'ok' or 'refused'. */
async function editOnce(files, file, seg, value) {
  const lit = seg.source.literal;
  const enc = encodeContent(lit, value);
  if (!enc.ok) return 'refused';
  const bytes = Buffer.from(files[file]);
  const next = Buffer.concat([bytes.subarray(0, lit.contentStart), Buffer.from(enc.content, 'utf8'), bytes.subarray(lit.contentEnd)]);
  // bytes outside the content range are untouched
  assert.deepEqual(next.subarray(0, lit.contentStart), bytes.subarray(0, lit.contentStart));
  assert.deepEqual(next.subarray(next.length - (bytes.length - lit.contentEnd)), bytes.subarray(lit.contentEnd));
  const after = await analyzePython(project({ ...files, [file]: next }), CATALOG, {});
  if (lit.kind !== 'file') {
    // the parser error count must not grow, and the literal reads back exactly
    let text = next.toString('utf8');
    const bom = text.charCodeAt(0) === 0xfeff ? 3 : 0;
    if (bom) text = text.slice(1);
    const oldText = bytes.toString('utf8').replace(/^\ufeff/, '');
    const [t0, t1] = [await parsePython(oldText), await parsePython(text)];
    assert.ok(countPythonErrors(t1.rootNode) <= countPythonErrors(t0.rootNode));
    const contentEnd = lit.contentStart + Buffer.byteLength(enc.content, 'utf8');
    const h = findLiteralAt(t1, text, lit.contentStart, contentEnd, bom);
    assert.ok(h, 'the edited literal is found again');
    assert.deepEqual(literalValue(h, text, lit), { value, editable: true });
    t0.delete();
    t1.delete();
  }
  const hit = textSegments(after).find((s) => s.source.file === seg.source.file && s.source.literal.contentStart === lit.contentStart);
  if (value !== '' || hit) assert.equal(hit && hit.value, value, 'rescanned value for ' + JSON.stringify(value));
  return 'ok';
}

async function roundTrips(files, file, values = TRICKY) {
  const before = await analyzePython(project(files), CATALOG, {});
  const segs = textSegments(before).filter((s) => s.editable);
  assert.ok(segs.length > 0, 'something to edit');
  const results = [];
  for (const seg of segs) {
    for (const v of values) results.push([seg.value, v, await editOnce(files, seg.source.file, seg, v)]);
  }
  return results;
}

const ACME = 'import acme\nc = acme.Client()\n';
const sys = (expr) => ({ 'app.py': ACME + 'def go(x):\n    return c.chat.create(system=' + expr + ')\n' });

test('plain strings of every quote kind take every value', async () => {
  for (const lit of ['"s"', "'s'", '"""s"""', "'''s'''", 'u"s"']) {
    const r = await roundTrips(sys(lit), 'app.py');
    assert.deepEqual(r.filter((x) => x[2] !== 'ok'), [], lit);
  }
});

test('f-string chunks take every value, fields stay as they were', async () => {
  const r = await roundTrips(sys('f"Hi {x!r}, bye"'), 'app.py');
  assert.deepEqual(r.filter((x) => x[2] !== 'ok'), []);
});

test('raw strings: refused values are exactly those a raw string cannot hold', async () => {
  const r = await roundTrips(sys('r"C:' + B + 'dir"'), 'app.py');
  const refused = r.filter((x) => x[2] === 'refused').map((x) => x[1]);
  assert.deepEqual(refused, ['it\'s "quoted"', 'new\nline', 'two\n\nlines', '"""', 'ends with "', 'cr\rhere']);
});

test('CRLF files: triple-quoted strings write CRLF line breaks', async () => {
  const files = { 'app.py': (ACME + 'c.chat.create(system="""one\ntwo""")\n').replace(/\n/g, '\r\n') };
  const before = await analyzePython(project(files), CATALOG, {});
  const seg = textSegments(before)[0];
  assert.equal(seg.value, 'one\ntwo');
  assert.equal(seg.source.literal.newline, '\r\n');
  assert.deepEqual(encodeContent(seg.source.literal, 'a\nb'), { ok: true, content: 'a\r\nb' });
  assert.equal(await editOnce(files, 'app.py', seg, 'a\nb\nc'), 'ok');
});

test('a BOM stays: offsets count it and the edit keeps it', async () => {
  const files = { 'app.py': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ACME + 'c.chat.create(system="é😀")\n')]) };
  const before = await analyzePython(project(files), CATALOG, {});
  const seg = textSegments(before)[0];
  assert.equal(files['app.py'].subarray(seg.source.literal.contentStart, seg.source.literal.contentEnd).toString('utf8'), 'é😀');
  assert.equal(await editOnce(files, 'app.py', seg, 'new 中文'), 'ok');
});

test('transforms: dedent, cleandoc and strip edits round-trip or are refused', async () => {
  const files = { 'app.py': 'import textwrap, inspect\n' + ACME + 'c.chat.create(system=textwrap.dedent("""\n    Hello\n      there\n    """) + inspect.cleandoc("""\n    Doc\n    """) + "  pad  ".strip())\n' };
  const r = await roundTrips(files, 'app.py', ['plain', 'two\nlines', '😀 中文', '  leading', 'trailing  ']);
  const byValue = (seg) => r.filter((x) => x[0] === seg).map((x) => x[2]);
  assert.deepEqual(byValue('\nHello\n  there\n'), ['ok', 'ok', 'ok', 'refused', 'ok']); // dedent removes a lone line's indent
  assert.deepEqual(byValue('Doc'), ['ok', 'ok', 'ok', 'refused', 'ok']); // cleandoc strips the first line
  assert.deepEqual(byValue('pad'), ['ok', 'ok', 'ok', 'refused', 'refused']); // strip removes both ends
});

test('format and template text keep their fields; literal braces are doubled', async () => {
  const files = { 'app.py': 'from tmpl import Template\n' + ACME + 'c.chat.create(system="Hi {}! {{ok}}".format(1))\nTemplate("Ask {question} now")\n' };
  const r = await roundTrips(files, 'app.py', ['plain', 'braces {x}', '{', '}}']);
  assert.deepEqual(r.filter((x) => x[2] !== 'ok'), []);
});

test('implicit concatenation: each piece is edited in its own literal', async () => {
  const r = await roundTrips(sys('"one " "two"'), 'app.py', ['A', 'B\nC']);
  assert.deepEqual(r.map((x) => x[2]), ['ok', 'ok', 'ok', 'ok']);
});

test('text files read by the code: CRLF kept, BOM kept, CR refused', async () => {
  const crlf = { 'app.py': ACME + 'c.chat.create(system=open("p.txt", encoding="utf-8-sig").read())\n', 'p.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\n')]) };
  const before = await analyzePython(project(crlf), CATALOG, {});
  const seg = textSegments(before)[0];
  assert.deepEqual([seg.value, seg.source.file, seg.source.literal.kind, seg.source.literal.contentStart], ['a\nb\n', 'p.txt', 'file', 3]);
  assert.deepEqual(encodeContent(seg.source.literal, 'x\ny'), { ok: true, content: 'x\r\ny' });
  assert.equal(encodeContent(seg.source.literal, 'x\ry').ok, false);
  assert.equal(await editOnce(crlf, 'p.txt', seg, 'new\ntext\n'), 'ok');
});

test('read-only segments: bytes, unreadable names, and files with syntax errors give no edit', async () => {
  const out = await analyzePython(project({ 'app.py': ACME + 'def broken(:\n    pass\nc.chat.create(system="S")\n' }), CATALOG, {});
  const seg = textSegments(out)[0];
  assert.equal(seg.editable, false);
});

test('decodeLiteral uses the recorded contexts', async () => {
  const out = await analyzePython(project({ 'app.py': 'import textwrap\n' + ACME + 'c.chat.create(system=textwrap.dedent("""\n    A\n    """))\n' }), CATALOG, {});
  const lit = textSegments(out)[0].source.literal;
  assert.deepEqual(lit.transforms, ['dedent']);
  assert.equal(lit.ctx.length, 1);
  assert.deepEqual(decodeLiteral(lit, '\n    A\n    '), { ok: true, value: '\nA\n' });
  assert.deepEqual(decodeLiteral(lit, '\n    B\n    '), { ok: true, value: '\nB\n' });
  assert.equal(renderPrompt(out.calls[0].prompt), '[system|system]\n\nA\n');
});
