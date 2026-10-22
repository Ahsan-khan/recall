'use strict';

// Tests for src/core/edit.js (SPEC sections 7 and 9). Every test works on copies in a fresh temp
// folder, never on the corpus or a real project. A round trip scans the copy with scanProject,
// saves tricky values through applyEdits, scans again, and checks that each prompt reads exactly
// the new text and that no byte outside the edited content ranges changed. Refusals must write
// nothing at all: the folder is compared byte for byte (and by modification time) before and after.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('../../src/core/index.js');
const { applyEdits, CODES, internals } = require('../../src/core/edit.js');
const { sha256, renderPrompt } = require('../../src/core/model.js');
const py = require('../../src/core/python');
const jsHelpers = require('../../src/core/js');

const { scanProject } = core;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const IS_WINDOWS = process.platform === 'win32';

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * A fresh temp folder holding `tree` ({ rel: string | Buffer }), removed after the test.
 * @param {object} t  the node:test context
 * @param {Record<string, string|Buffer>} tree
 * @returns {string}
 */
function project(t, tree) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-edit-'));
  t.after(() => {
    for (const rel of listFiles(dir)) {
      try { fs.chmodSync(path.join(dir, rel), 0o666); } catch { /* best effort, so the folder can go */ }
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const [rel, content] of Object.entries(tree)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

/**
 * Every file under dir, as a project-relative path.
 * @param {string} dir
 * @returns {string[]}
 */
function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isSymbolicLink()) continue; // links and junctions point at files the test owns elsewhere
      if (e.isDirectory()) walk(abs);
      else out.push(path.relative(dir, abs).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * Every file with its hash, size, mode and modification time: proves what was (not) written.
 * @param {string} dir
 * @returns {Record<string, string>}
 */
function snapshot(dir) {
  const out = {};
  for (const rel of listFiles(dir)) {
    const abs = path.join(dir, rel);
    const st = fs.statSync(abs);
    out[rel] = `${sha256(fs.readFileSync(abs))}:${st.size}:${st.mode}:${st.mtimeMs}`;
  }
  return out;
}

/** @param {string} dir @returns {string[]} leftover temporary files of a save */
const tempFiles = (dir) => listFiles(dir).filter((rel) => /\.rc-tmp-/.test(rel));

/** @param {string} dir @param {string} rel @returns {string} the file's current sha256 */
const shaOf = (dir, rel) => sha256(fs.readFileSync(path.join(dir, rel)));

/** @param {string} dir @param {string} rel @returns {Buffer} */
const bytesOf = (dir, rel) => fs.readFileSync(path.join(dir, rel));

/**
 * applyEdits with the file's current hash (or extra.expectedSha256).
 * @param {string} dir
 * @param {string} file
 * @param {object[]} edits
 * @param {object} [extra]
 * @returns {Promise<object>}
 */
function save(dir, file, edits, extra = {}) {
  return applyEdits(dir, file, edits, { ...extra, expectedSha256: extra.expectedSha256 || shaOf(dir, file) });
}

/**
 * Every text segment of an inventory, with its call.
 * @param {object} inv
 * @returns {Array<{call: object, seg: object}>}
 */
function texts(inv) {
  const out = [];
  for (const call of inv.calls) {
    for (const part of call.prompt.parts) {
      for (const seg of part.segments) if (seg.type === 'text') out.push({ call, seg });
    }
  }
  return out;
}

/**
 * The one editable text segment whose value is `value` (fails otherwise).
 * @param {object} inv
 * @param {string} value
 * @returns {object} the segment
 */
function segment(inv, value) {
  const hits = texts(inv).filter((x) => x.seg.value === value);
  assert.equal(hits.length, 1, `one segment reads ${JSON.stringify(value)}: found ${hits.length}`);
  return hits[0].seg;
}

/** JSON of plain data with sorted keys. */
const keyOf = (v) => internals.stableKey(v);

/**
 * What the call's prompt must render as after the edits: its old prompt with each edited
 * segment's value replaced.
 * @param {object} call
 * @param {Map<string, string>} newValues  stableKey(source) -> new value
 * @returns {string}
 */
function expectedRender(call, newValues) {
  const prompt = structuredClone(call.prompt);
  for (const part of prompt.parts) {
    for (const seg of part.segments) {
      if (seg.type === 'text' && newValues.has(keyOf(seg.source))) seg.value = newValues.get(keyOf(seg.source));
    }
  }
  return renderPrompt(prompt);
}

/**
 * The bytes outside the edited ranges are the same, in order: old[gaps] === new[gaps].
 * @param {Buffer} before
 * @param {Buffer} after
 * @param {Array<[number, number]>} oldRanges  in file order
 * @param {Array<{start: number, end: number}>} newRanges  applyEdits' `changed`
 */
function assertOnlyContentChanged(before, after, oldRanges, newRanges) {
  assert.equal(newRanges.length, oldRanges.length, 'one changed range per edited range');
  let o = 0;
  let n = 0;
  for (let i = 0; i < oldRanges.length; i++) {
    assert.ok(newRanges[i].start >= n && newRanges[i].end >= newRanges[i].start, 'changed ranges in file order');
    assert.deepEqual(after.subarray(n, newRanges[i].start), before.subarray(o, oldRanges[i][0]), `bytes before edit ${i + 1}`);
    o = oldRanges[i][1];
    n = newRanges[i].end;
  }
  assert.deepEqual(after.subarray(n), before.subarray(o), 'bytes after the last edit');
}

/**
 * Whether the language helper can write `value` into this literal exactly (the prediction a
 * round trip checks applyEdits against).
 * @param {object} literal
 * @param {string} value
 * @returns {boolean}
 */
function encodable(literal, value) {
  return literal.lang === 'python' ? py.encodeContent(literal, value).ok : jsHelpers.encodeContent(value, literal).ok;
}

const TRICKY = [
  'Plain new text.',
  'Quotes \' " and ` here',
  'Back\\slash, \\n, \\\\ and an end\\',
  'Two\nlines\n\nand a blank one',
  'Tab\there',
  'Braces {x} {{y}} } {',
  'Dollar ${z} and $ and $\\{',
  'Emoji 😀, 中文 and é',
  '',
  '"""\'\'\'',
  'Percent %s %% 100%',
  'CR\rhere',
];

/**
 * The SPEC round trip for one file of a project: for each value, a fresh copy is scanned; each
 * editable text of the file that the helpers can encode gets the value (all of them in one save,
 * several edits in one file); each one they can't must be refused with CANNOT_ENCODE and nothing
 * written. After the save the copy is scanned again: every call renders exactly as before with
 * the new values, and no byte outside the edited content ranges changed.
 * @param {object} t
 * @param {Record<string, string|Buffer>} tree
 * @param {string} file
 * @param {string[]} values
 * @returns {Promise<{written: Map<string, string[]>, refused: Map<string, string[]>, segments: string[]}>}
 *   by the segment's original value
 */
async function roundTrip(t, tree, file, values) {
  const written = new Map();
  const refused = new Map();
  let segments = [];
  for (const value of values) {
    const dir = project(t, tree);
    const inv = await scanProject(dir);
    const seen = new Set();
    const editable = texts(inv).filter((x) => x.seg.editable && x.seg.source.file === file && !seen.has(keyOf(x.seg.source)) && seen.add(keyOf(x.seg.source)));
    segments = editable.map((x) => x.seg.value);
    const batch = [];
    for (const x of editable) {
      if (encodable(x.seg.source.literal, value)) {
        batch.push(x);
        continue;
      }
      const before = snapshot(dir);
      const res = await save(dir, file, [{ source: x.seg.source, newValue: value }]);
      assert.equal(res.code, CODES.CANNOT_ENCODE, `${JSON.stringify(value)} into ${JSON.stringify(x.seg.value)}: ${JSON.stringify(res)}`);
      assert.ok(res.message);
      assert.deepEqual(snapshot(dir), before, 'a refusal writes nothing');
      if (!refused.has(x.seg.value)) refused.set(x.seg.value, []);
      refused.get(x.seg.value).push(value);
    }
    if (!batch.length) continue;
    const oldBytes = bytesOf(dir, file);
    const oldMode = fs.statSync(path.join(dir, file)).mode;
    const res = await save(dir, file, batch.map((x) => ({ source: x.seg.source, newValue: value })));
    assert.equal(res.ok, true, `${JSON.stringify(value)}: ${JSON.stringify(res)}`);
    const newBytes = bytesOf(dir, file);
    assert.equal(res.sha256, sha256(newBytes));
    assert.equal(fs.statSync(path.join(dir, file)).mode, oldMode, 'the mode is kept');
    assert.deepEqual(tempFiles(dir), []);
    const ranges = batch.map((x) => [x.seg.source.literal.contentStart, x.seg.source.literal.contentEnd]).sort((a, b) => a[0] - b[0]);
    assertOnlyContentChanged(oldBytes, newBytes, ranges, res.changed);
    // re-decode each written content with its literal's rules: exactly the new text
    const inOrder = batch.slice().sort((a, b) => a.seg.source.literal.contentStart - b.seg.source.literal.contentStart);
    inOrder.forEach((x, i) => {
      const lit = { ...x.seg.source.literal, contentStart: res.changed[i].start, contentEnd: res.changed[i].end };
      const content = newBytes.subarray(lit.contentStart, lit.contentEnd).toString('utf8');
      const back = lit.lang === 'python' ? py.decodeLiteral(lit, content) : jsHelpers.decodeLiteral(content, lit);
      assert.deepEqual(back, { ok: true, value }, `${JSON.stringify(value)} decodes back from ${JSON.stringify(content)}`);
    });
    const newValues = new Map(batch.map((x) => [keyOf(x.seg.source), value]));
    const after = await scanProject(dir);
    for (const call of inv.calls) {
      const again = after.calls.find((c) => c.id === call.id);
      assert.ok(again, `call ${call.file}:${call.line} is still found`);
      assert.equal(renderPrompt(again.prompt), expectedRender(call, newValues), `${JSON.stringify(value)} in ${call.enclosing.qualname}`);
    }
    for (const x of batch) {
      if (!written.has(x.seg.value)) written.set(x.seg.value, []);
      written.get(x.seg.value).push(value);
    }
  }
  return { written, refused, segments };
}

/** @param {string} value @returns {boolean} the value ends with an odd run of backslashes */
const oddBackslashEnd = (value) => /(^|[^\\])(\\\\)*\\$/.test(value);

/**
 * Values a one-line raw string with this quote can't hold (SPEC 7: no quote, no line break,
 * and, where the text touches the closing quote, no odd run of backslashes at its end).
 * @param {string} value
 * @param {string} quote
 * @param {boolean} [atEnd]
 * @returns {boolean}
 */
const rawRefuses = (value, quote, atEnd = true) => value.includes(quote) || /[\r\n]/.test(value) || (atEnd && oddBackslashEnd(value));

/**
 * Values a String.raw chunk can't hold: a backtick, `${`, a carriage return (the raw text of a
 * template turns it into LF), or an odd run of backslashes at its end (it would escape what follows).
 * @param {string} value
 * @returns {boolean}
 */
const stringRawRefuses = (value) => value.includes('`') || value.includes('${') || value.includes('\r') || oddBackslashEnd(value);

/**
 * Each segment took every value, or refused it: none was skipped.
 * @param {{written: Map<string, string[]>, refused: Map<string, string[]>, segments: string[]}} r
 * @param {string[]} values
 */
function assertAllTried(r, values) {
  for (const seg of r.segments) {
    const n = (r.written.get(seg) || []).length + (r.refused.get(seg) || []).length;
    assert.equal(n, values.length, `${JSON.stringify(seg)}: every value was written or refused`);
  }
}

// ---------------------------------------------------------------------------------------------
// Fixtures: one call per literal kind, so no two edited literals share a transform

const PY_APP = [
  'import anthropic',
  'import inspect',
  'import textwrap',
  'from langchain_core.prompts import PromptTemplate',
  '',
  'client = anthropic.Anthropic()',
  '',
  '',
  'def double_quoted():',
  '    return client.messages.create(model="m", max_tokens=9, system="Double quoted.", messages=[])',
  '',
  '',
  'def single_quoted():',
  "    return client.messages.create(model=\"m\", max_tokens=9, system='Single quoted.', messages=[])",
  '',
  '',
  'def triple_double():',
  '    return client.messages.create(model="m", max_tokens=9, system="""Triple',
  'double.""", messages=[])',
  '',
  '',
  'def triple_single():',
  "    return client.messages.create(model=\"m\", max_tokens=9, system='''Triple single.''', messages=[])",
  '',
  '',
  'def unicode_prefix():',
  '    return client.messages.create(model="m", max_tokens=9, system=u"Unicode prefix.", messages=[])',
  '',
  '',
  'def raw_string():',
  '    return client.messages.create(model="m", max_tokens=9, system=r"Raw \\d text.", messages=[])',
  '',
  '',
  'def f_string(x):',
  '    return client.messages.create(model="m", max_tokens=9, system=f"F head {x!r} tail {{kept}}.", messages=[])',
  '',
  '',
  'def raw_f_string(x):',
  '    return client.messages.create(model="m", max_tokens=9, system=rf"Raw f {x} tail\\d.", messages=[])',
  '',
  '',
  'def dedented():',
  '    return client.messages.create(model="m", max_tokens=9, system=textwrap.dedent("""\\',
  '        Dedented line one.',
  '          Indented more.',
  '        """), messages=[])',
  '',
  '',
  'def cleaned():',
  '    return client.messages.create(model="m", max_tokens=9, system=inspect.cleandoc("""',
  '        Cleandoc text.',
  '        """), messages=[])',
  '',
  '',
  'def stripped():',
  '    return client.messages.create(model="m", max_tokens=9, system="  Stripped.  ".strip(), messages=[])',
  '',
  '',
  'def formatted(x):',
  '    return client.messages.create(model="m", max_tokens=9, system="Format {} here.".format(x), messages=[])',
  '',
  '',
  'def percent(x):',
  '    return client.messages.create(model="m", max_tokens=9, system="Percent %s there." % x, messages=[])',
  '',
  '',
  'TEMPLATE = PromptTemplate.from_template("Ask {question} soon.")',
  '',
].join('\n');

const JS_APP = [
  "import Anthropic from '@anthropic-ai/sdk';",
  "import dedent from 'dedent';",
  "import { PromptTemplate } from '@langchain/core/prompts';",
  '',
  'const client = new Anthropic();',
  'declare const x: string;',
  '',
  "export const single = () => client.messages.create({ model: 'm', max_tokens: 9, system: 'Single quoted.', messages: [] });",
  "export const double = () => client.messages.create({ model: 'm', max_tokens: 9, system: \"Double quoted.\", messages: [] });",
  "export const whole = () => client.messages.create({ model: 'm', max_tokens: 9, system: `Whole template.`, messages: [] });",
  "export const chunks = () => client.messages.create({ model: 'm', max_tokens: 9, system: `Head ${x} middle ${x} end.`, messages: [] });",
  "export const raw = () => client.messages.create({ model: 'm', max_tokens: 9, system: String.raw`Raw \\d ${x} rest.`, messages: [] });",
  "export const dedented = () => client.messages.create({ model: 'm', max_tokens: 9, system: dedent`",
  '    Dedent line one.',
  '      Indented.',
  "  `, messages: [] });",
  "export const trimmed = () => client.messages.create({ model: 'm', max_tokens: 9, system: '  Trimmed.  '.trim(), messages: [] });",
  "export const template = PromptTemplate.fromTemplate('Answer {question} briefly.');",
  '',
].join('\n');

const JS_PACKAGE = JSON.stringify({ name: 'fixture', private: true, dependencies: { dedent: '1.7.2' } });

/** @param {string} text @returns {string} the text with CRLF line endings */
const crlf = (text) => text.replace(/\r?\n/g, '\r\n');

// ---------------------------------------------------------------------------------------------
// Round trips (SPEC 9)

test.describe('round trips', () => {
  const PY_TAKE_ALL = ['Double quoted.', 'Single quoted.', 'Triple\ndouble.', 'Triple single.', 'Unicode prefix.', 'F head ', ' tail {kept}.',
    'Format ', ' here.', 'Percent ', ' there.', 'Ask ', ' soon.'];

  /**
   * The Python expectations of SPEC 7, for the PY_APP round trip.
   * @param {object} r
   */
  function assertPythonRules(r) {
    assert.equal(r.segments.length, 19, `editable segments: ${JSON.stringify(r.segments)}`);
    assertAllTried(r, TRICKY);
    // plain strings of every quote style (and the u prefix), f-string chunks, .format, % and
    // template text escape what they must, so they take every value
    for (const seg of PY_TAKE_ALL) assert.deepEqual(r.refused.get(seg) || [], [], seg);
    // a raw string refuses exactly what SPEC 7 says it can't hold
    assert.deepEqual(r.refused.get('Raw \\d text.'), TRICKY.filter((v) => rawRefuses(v, '"')));
    assert.deepEqual(r.refused.get('Raw f '), TRICKY.filter((v) => rawRefuses(v, '"', false)), 'a raw f-string chunk before a field');
    assert.deepEqual(r.refused.get(' tail\\d.'), TRICKY.filter((v) => rawRefuses(v, '"')), 'a raw f-string chunk at the closing quote');
    // the transforms took what their inverse gives exactly (the rest is CANNOT_ENCODE, checked above)
    for (const seg of ['Dedented line one.\n  Indented more.\n', 'Cleandoc text.', 'Stripped.']) {
      for (const v of ['Plain new text.', 'Two\nlines\n\nand a blank one', 'Emoji 😀, 中文 and é']) assert.ok(r.written.get(seg).includes(v), `${seg} <- ${v}`);
    }
  }

  test.it('Python: every literal kind and transform takes tricky values or refuses them exactly', async (t) => {
    assertPythonRules(await roundTrip(t, { 'app.py': PY_APP }, 'app.py', TRICKY));
  });

  test.it('Python in a CRLF file with a BOM: the same, with line breaks written as CRLF', async (t) => {
    const tree = { 'app.py': Buffer.concat([BOM, Buffer.from(crlf(PY_APP), 'utf8')]) };
    assertPythonRules(await roundTrip(t, tree, 'app.py', TRICKY));
    const dir = project(t, tree);
    const inv = await scanProject(dir);
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'Triple\ndouble.').source, newValue: 'One\ntwo\nthree' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    const bytes = bytesOf(dir, 'app.py');
    assert.deepEqual(bytes.subarray(0, 3), BOM, 'the BOM stays');
    assert.ok(bytes.toString('utf8').includes('system="""One\r\ntwo\r\nthree"""'), 'CRLF inside the triple-quoted string');
    assert.equal(bytes.toString('utf8').replace(/\r\n/g, '').includes('\n'), false, 'no bare LF was written');
  });

  /**
   * The JS expectations of SPEC 7, for the JS_APP round trip.
   * @param {object} r
   */
  function assertJsRules(r) {
    assert.equal(r.segments.length, 12, `editable segments: ${JSON.stringify(r.segments)}`);
    assertAllTried(r, TRICKY);
    // strings in both quotes, template chunks (whole, head, middle, tail) and LangChain template
    // text escape what they must, so they take every value
    for (const seg of ['Single quoted.', 'Double quoted.', 'Whole template.', 'Head ', ' middle ', ' end.', 'Answer ', ' briefly.']) {
      assert.deepEqual(r.refused.get(seg) || [], [], seg);
    }
    // String.raw refuses exactly what a raw template can't hold
    assert.deepEqual(r.refused.get('Raw \\d '), TRICKY.filter(stringRawRefuses));
    assert.deepEqual(r.refused.get(' rest.'), TRICKY.filter(stringRawRefuses));
    for (const seg of ['Dedent line one.\n  Indented.', 'Trimmed.']) {
      for (const v of ['Plain new text.', 'Two\nlines\n\nand a blank one', 'Emoji 😀, 中文 and é']) assert.ok(r.written.get(seg).includes(v), `${seg} <- ${v}`);
    }
  }

  test.it('JS/TS: every literal kind and tag takes tricky values or refuses them exactly', async (t) => {
    assertJsRules(await roundTrip(t, { 'app.ts': JS_APP, 'package.json': JS_PACKAGE }, 'app.ts', TRICKY));
  });

  test.it('JS/TS in a CRLF file with a BOM: the same, with template line breaks written as CRLF', async (t) => {
    const tree = { 'app.ts': Buffer.concat([BOM, Buffer.from(crlf(JS_APP), 'utf8')]), 'package.json': JS_PACKAGE };
    assertJsRules(await roundTrip(t, tree, 'app.ts', TRICKY));
    const dir = project(t, tree);
    const inv = await scanProject(dir);
    const res = await save(dir, 'app.ts', [{ source: segment(inv, 'Whole template.').source, newValue: 'One\ntwo' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    const text = bytesOf(dir, 'app.ts').toString('utf8');
    assert.ok(text.startsWith('\ufeff'), 'the BOM stays');
    assert.ok(text.includes('system: `One\r\ntwo`'), 'CRLF inside the template');
  });

  test.it("text files the code reads (kind 'file'): Python with CRLF and a BOM, and JS", async (t) => {
    const pyApp = [
      'from pathlib import Path',
      'import anthropic',
      'client = anthropic.Anthropic()',
      'def go():',
      '    return client.messages.create(model="m", max_tokens=9, system=(Path(__file__).parent / "p.txt").read_text(encoding="utf-8-sig"), messages=[])',
      '',
    ].join('\n');
    const tree = { 'app.py': pyApp, 'p.txt': Buffer.concat([BOM, Buffer.from('First line.\r\nSecond line.\r\n', 'utf8')]) };
    const r = await roundTrip(t, tree, 'p.txt', TRICKY);
    // Python reads a text file with universal newlines: a lone CR can't be written back exactly
    assert.deepEqual(r.refused.get('First line.\nSecond line.\n'), ['CR\rhere']);
    const dir = project(t, tree);
    const inv = await scanProject(dir);
    const seg = segment(inv, 'First line.\nSecond line.\n');
    assert.equal(seg.source.literal.kind, 'file');
    const res = await save(dir, 'p.txt', [{ source: seg.source, newValue: 'New 😀\nlines\n' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.deepEqual(bytesOf(dir, 'p.txt'), Buffer.concat([BOM, Buffer.from('New 😀\r\nlines\r\n', 'utf8')]), 'BOM and CRLF kept');
    assert.deepEqual(res.changed, [{ start: 3, end: bytesOf(dir, 'p.txt').length }]);

    const jsApp = [
      "import Anthropic from '@anthropic-ai/sdk';",
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      'const client = new Anthropic();',
      "export const go = () => client.messages.create({ model: 'm', max_tokens: 9, system: fs.readFileSync(path.join(__dirname, 'p.md'), 'utf8'), messages: [] });",
      '',
    ].join('\n');
    const jr = await roundTrip(t, { 'app.ts': jsApp, 'p.md': 'Prompt file.\n' }, 'p.md', TRICKY);
    assert.deepEqual(jr.refused.get('Prompt file.\n') || [], [], 'Node reads the file as it is: any text can be written');
    assert.equal(jr.written.get('Prompt file.\n').length, TRICKY.length);
  });
});

// ---------------------------------------------------------------------------------------------
// Refusals

const PY_HEAD = 'import anthropic\nimport textwrap\nclient = anthropic.Anthropic()\n';
const JS_HEAD = "import Anthropic from '@anthropic-ai/sdk';\nconst client = new Anthropic();\n";
const pyCall = (expr) => `client.messages.create(model="m", max_tokens=9, system=${expr}, messages=[])\n`;
const jsCall = (expr) => `client.messages.create({ model: 'm', max_tokens: 9, system: ${expr}, messages: [] });\n`;

/**
 * Saves one edit and checks it was refused with `code` and that nothing in the folder changed.
 * @param {string} dir
 * @param {string} file
 * @param {object[]} edits
 * @param {string} code
 * @param {object} [extra]
 * @returns {Promise<object>} the result
 */
async function refused(dir, file, edits, code, extra) {
  const before = snapshot(dir);
  const res = await save(dir, file, edits, extra);
  assert.equal(res.ok, false, JSON.stringify(res));
  assert.equal(res.code, code, JSON.stringify(res));
  assert.equal(typeof res.message, 'string');
  assert.ok(res.message.length > 0);
  assert.deepEqual(snapshot(dir), before, 'nothing was written');
  return res;
}

test.describe('refusals', () => {
  test.it('CANNOT_ENCODE writes nothing: raw strings, String.raw, a text file with a CR, a file that declares latin-1', async (t) => {
    const dir = project(t, {
      'app.py': PY_HEAD + pyCall('r"C:\\\\dir"'),
      'app.ts': JS_HEAD + jsCall('String.raw`C:\\dir`'),
      'p.py': PY_HEAD + 'from pathlib import Path\n' + pyCall('(Path(__file__).parent / "p.txt").read_text(encoding="utf-8")'),
      'p.txt': 'Text file.\n',
      'latin.py': '# -*- coding: latin-1 -*-\n' + PY_HEAD + pyCall('"Plain ASCII."'),
    });
    const inv = await scanProject(dir);
    const raw = segment(inv, 'C:\\\\dir');
    for (const v of ['say "hi"', 'two\nlines', 'odd end\\']) {
      const res = await refused(dir, 'app.py', [{ source: raw.source, newValue: v }], CODES.CANNOT_ENCODE);
      assert.match(res.message, /raw string|quote|backslash|line break/);
    }
    const sraw = segment(inv, 'C:\\dir');
    for (const v of ['a `tick`', 'a ${x}', 'end\\']) await refused(dir, 'app.ts', [{ source: sraw.source, newValue: v }], CODES.CANNOT_ENCODE);
    await refused(dir, 'p.txt', [{ source: segment(inv, 'Text file.\n').source, newValue: 'a\rb' }], CODES.CANNOT_ENCODE);
    const latin = segment(inv, 'Plain ASCII.');
    const res = await refused(dir, 'latin.py', [{ source: latin.source, newValue: 'Café' }], CODES.CANNOT_ENCODE);
    assert.match(res.message, /latin-1/);
    const ok = await save(dir, 'latin.py', [{ source: latin.source, newValue: 'Still ASCII.' }]);
    assert.equal(ok.ok, true, 'ASCII text is fine in a latin-1 file');
  });

  test.it('CANNOT_ENCODE for text a transform would change: edges .strip() / .trim() remove, an indent dedent removes', async (t) => {
    const dir = project(t, {
      'app.py': PY_HEAD + 'def a():\n    ' + pyCall('"  Stripped.  ".strip()') + 'def b():\n    ' + pyCall('textwrap.dedent("""\n    Only line.\n    """)'),
      'app.ts': JS_HEAD + jsCall("'  Trimmed.  '.trim()"),
    });
    const inv = await scanProject(dir);
    await refused(dir, 'app.py', [{ source: segment(inv, 'Stripped.').source, newValue: ' edge ' }], CODES.CANNOT_ENCODE);
    await refused(dir, 'app.ts', [{ source: segment(inv, 'Trimmed.').source, newValue: ' edge ' }], CODES.CANNOT_ENCODE);
    // dedent removes the whole indent of a lone line, so a leading space can't survive it
    await refused(dir, 'app.py', [{ source: segment(inv, '\nOnly line.\n').source, newValue: '\n Indented line.\n' }], CODES.CANNOT_ENCODE);
    const ok = await save(dir, 'app.py', [{ source: segment(inv, '\nOnly line.\n').source, newValue: '\nFirst.\n  Second.\n' }]);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.ok(bytesOf(dir, 'app.py').toString('utf8').includes('textwrap.dedent("""\n    First.\n      Second.\n    """)'), 're-indented with the old margin');
  });

  test.it('FILE_CHANGED: the file was edited or removed after the scan', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    const seg = segment(inv, 'Hello.');
    const scanned = inv.files.find((f) => f.path === 'app.py').sha256;
    fs.appendFileSync(path.join(dir, 'app.py'), '# edited in another editor\n');
    await refused(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], CODES.FILE_CHANGED, { expectedSha256: scanned });
    assert.ok(bytesOf(dir, 'app.py').toString('utf8').endsWith('# edited in another editor\n'), "the other editor's change is kept");
    fs.rmSync(path.join(dir, 'app.py'));
    const res = await applyEdits(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], { expectedSha256: scanned });
    assert.equal(res.code, CODES.FILE_CHANGED);
    assert.deepEqual(listFiles(dir), [], 'nothing was created');
  });

  test.it('VERIFY_FAILED, simulated: an encoder that is wrong is caught by the re-parse, and nothing is written', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."'), 'app.ts': JS_HEAD + jsCall("'Hello JS.'") });
    const inv = await scanProject(dir);
    const lying = { ...py, encodeContent: (literal, value) => ({ ok: true, content: value + 'x' }) };
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { python: lying } });
    assert.match(res.message, /would read “Bye\.x” instead of the new text/);
    const breaking = { ...jsHelpers, encodeContent: () => ({ ok: true, content: "Bye.' + oops + '" }) };
    const r2 = await refused(dir, 'app.ts', [{ source: segment(inv, 'Hello JS.').source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { js: breaking } });
    assert.match(r2.message, /no longer sit inside its string|quotes would move|syntax error/);
  });

  test.it('VERIFY_FAILED, simulated: a re-read where another prompt changes is refused', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + 'def a():\n    ' + pyCall('"First."') + 'def b():\n    ' + pyCall('"Second."') });
    const inv = await scanProject(dir);
    const real = py.analyzePython;
    const meddling = async (proj, catalogData, opts) => {
      const out = await real(proj, catalogData, opts);
      if (!proj.read('app.py').text.includes('"Edited."')) return out;
      for (const call of out.calls) {
        for (const part of call.prompt.parts) for (const seg of part.segments) if (seg.value === 'Second.') seg.value = 'Second, changed.';
      }
      return out;
    };
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'First.').source, newValue: 'Edited.' }], CODES.VERIFY_FAILED, { analyzers: { python: meddling } });
    assert.match(res.message, /also change other text .*“Second\.” would become “Second, changed\.”/);
    const missing = await refused(dir, 'app.py', [{ source: segment(inv, 'First.').source, newValue: 'Edited.' }], CODES.VERIFY_FAILED, { analyzers: { python: null } });
    assert.match(missing.message, /not installed/);
  });

  test.it('VERIFY_FAILED on edits a single literal check would miss', async (t) => {
    const dir = project(t, {
      // one literal read twice under one dedent: the margin comes from the other copy
      'twice.py': PY_HEAD + 'A = "x\\n"\n' + pyCall('textwrap.dedent(A + A)'),
      // a shared literal: the edit (in its plain reading) reshapes B in the dedent reading
      'shared.py': PY_HEAD + 'A = "  x\\n"\nB = "  y\\n"\ndef one():\n    ' + pyCall('A') + 'def two():\n    ' + pyCall('textwrap.dedent(A + B)'),
      // two edits that each keep .replace's search text apart, and together make it
      'joined.py': PY_HEAD + 'def go(x):\n    ' + pyCall('("Hi " "NA").replace("NAME", x)'),
      // emptying the first piece lets .trim() reach into the second
      'trim.ts': JS_HEAD + "const S = ('  a ' + ' b  ').trim();\n" + jsCall('S'),
      // a text file opened without encoding=: non-ASCII text would depend on the computer
      'open.py': PY_HEAD + pyCall('open("p.txt").read()'),
      'p.txt': 'Hello\n',
    });
    const inv = await scanProject(dir);
    const twice = texts(inv).filter((x) => x.seg.source.file === 'twice.py').map((x) => x.seg);
    assert.equal(twice.length, 2);
    let res = await refused(dir, 'twice.py', [{ source: twice[0].source, newValue: '  q\n' }], CODES.VERIFY_FAILED);
    assert.match(res.message, /would read “q↵” instead of the new text/);
    const ok = await save(dir, 'twice.py', [{ source: twice[0].source, newValue: 'q\n' }]);
    assert.equal(ok.ok, true, 'an edit that keeps the margin is fine: ' + JSON.stringify(ok));

    const shared = texts(inv).find((x) => x.seg.source.file === 'shared.py' && x.seg.value === '  x\n').seg;
    res = await refused(dir, 'shared.py', [{ source: shared.source, newValue: 'z\n' }], CODES.VERIFY_FAILED);
    assert.match(res.message, /also change other text .*“y↵” would become “  y↵”/);

    const joined = texts(inv).filter((x) => x.seg.source.file === 'joined.py').map((x) => x.seg);
    await refused(dir, 'joined.py', [{ source: joined[0].source, newValue: 'XNA' }, { source: joined[1].source, newValue: 'ME' }], CODES.VERIFY_FAILED);
    assert.equal((await save(dir, 'joined.py', [{ source: joined[0].source, newValue: 'XNA' }])).ok, true, 'alone, each is fine');

    const trim = texts(inv).find((x) => x.seg.source.file === 'trim.ts' && x.seg.value === 'a ').seg;
    res = await refused(dir, 'trim.ts', [{ source: trim.source, newValue: '' }], CODES.VERIFY_FAILED);
    assert.match(res.message, /“ b” would become “b”/);

    const open = segment(inv, 'Hello\n');
    res = await refused(dir, 'p.txt', [{ source: open.source, newValue: 'Héllo\n' }], CODES.VERIFY_FAILED);
    assert.match(res.message, /encoding/);
    assert.equal((await save(dir, 'p.txt', [{ source: open.source, newValue: 'Hi\n' }])).ok, true, 'ASCII text is fine');
  });

  test.it('VERIFY_FAILED when the scanner would stop reading the file: minified-looking JS, or over 2 MB', async (t) => {
    const short = (name) => `export const ${name} = 1;\n`;
    const dir = project(t, {
      'app.ts': JS_HEAD + short('a') + short('b') + jsCall("'Short.'"),
      'app.py': PY_HEAD + pyCall('"Short."'),
      'big.py': PY_HEAD + 'from pathlib import Path\n' + pyCall('(Path(__file__).parent / "big.txt").read_text(encoding="utf-8")'),
      'big.txt': 'Small file.\n',
    });
    const inv = await scanProject(dir);
    const long = 'A long one-line prompt. '.repeat(160);
    const js = texts(inv).find((x) => x.seg.source.file === 'app.ts').seg;
    const res = await refused(dir, 'app.ts', [{ source: js.source, newValue: long }], CODES.VERIFY_FAILED);
    assert.match(res.message, /minified/);
    const pyRes = await save(dir, 'app.py', [{ source: texts(inv).find((x) => x.seg.source.file === 'app.py').seg.source, newValue: long }]);
    assert.equal(pyRes.ok, true, 'Python files are never taken for minified code: ' + JSON.stringify(pyRes));
    const huge = await refused(dir, 'big.txt', [{ source: segment(inv, 'Small file.\n').source, newValue: 'x'.repeat(2 * 1024 * 1024 + 1) }], CODES.VERIFY_FAILED);
    assert.match(huge.message, /2 MB/);
  });

  test.it('STALE: another file the prompt is read from changed since the scan', async (t) => {
    const dir = project(t, {
      'main.py': PY_HEAD + 'from other import SUFFIX\nLOCAL = "  local\\n"\n' + pyCall('textwrap.dedent(LOCAL + SUFFIX)'),
      'other.py': 'SUFFIX = "  suffix\\n"\n',
    });
    const inv = await scanProject(dir);
    const local = segment(inv, 'local\n');
    fs.writeFileSync(path.join(dir, 'other.py'), 'SUFFIX = "suffix\\n"\n');
    const res = await refused(dir, 'main.py', [{ source: local.source, newValue: 'changed\n' }], CODES.STALE);
    assert.match(res.message, /Scan again/);
  });

  test.it('INVALID_INPUT and NOT_EDITABLE: bad requests are refused before anything is read twice', async (t) => {
    const dir = project(t, {
      'app.py': PY_HEAD + 'A = "Hi {}!"\ndef one():\n    ' + pyCall('A') + 'def two(x):\n    ' + pyCall('A.format(x)'),
      'app.ts': JS_HEAD + jsCall("'Octal \\101 escape.'"),
    });
    const inv = await scanProject(dir);
    const whole = texts(inv).find((x) => x.seg.value === 'Hi {}!').seg;
    const chunk = texts(inv).find((x) => x.seg.value === 'Hi ').seg;
    const edit = (newValue, source = whole.source) => [{ source, newValue }];
    const sha = shaOf(dir, 'app.py');
    const call = async (args, code) => {
      const before = snapshot(dir);
      const res = await applyEdits(...args);
      assert.equal(res.code, code, JSON.stringify(res));
      assert.deepEqual(snapshot(dir), before);
    };
    await call([dir, 'app.py', edit('x'), {}], CODES.INVALID_INPUT); // no hash
    await call([dir, 'app.py', edit('x'), { expectedSha256: 'abc' }], CODES.INVALID_INPUT);
    await call([dir, '../app.py', edit('x'), { expectedSha256: sha }], CODES.INVALID_INPUT);
    await call([path.join(dir, 'missing-folder'), 'app.py', edit('x'), { expectedSha256: sha }], CODES.INVALID_INPUT);
    await call([dir, 'app.py', 'not a list', { expectedSha256: sha }], CODES.INVALID_INPUT);
    await call([dir, 'app.py', [{ source: whole.source, newValue: 42 }], { expectedSha256: sha }], CODES.INVALID_INPUT);
    await call([dir, 'app.py', [{ source: { ...whole.source, file: 'other.py' }, newValue: 'x' }], { expectedSha256: sha }], CODES.INVALID_INPUT);
    // the literal read plainly and through .format: the two edits overlap
    await call([dir, 'app.py', [{ source: whole.source, newValue: 'Yo {}!' }, { source: chunk.source, newValue: 'Yo ' }], { expectedSha256: sha }], CODES.INVALID_INPUT);
    // the same source with two new values
    await call([dir, 'app.py', [{ source: whole.source, newValue: 'a' }, { source: whole.source, newValue: 'b' }], { expectedSha256: sha }], CODES.INVALID_INPUT);
    // a range that is not in the file
    const bad = { ...whole.source, literal: { ...whole.source.literal, contentEnd: 10 ** 6 } };
    await call([dir, 'app.py', [{ source: bad, newValue: 'x' }], { expectedSha256: sha }], CODES.STALE);
    // no literal behind it
    const { literal, ...noLiteral } = whole.source;
    assert.ok(literal);
    await call([dir, 'app.py', [{ source: noLiteral, newValue: 'x' }], { expectedSha256: sha }], CODES.NOT_EDITABLE);
    // the scanner marked this text read-only (a legacy octal escape): refused even when asked directly
    const octal = texts(inv).find((x) => x.seg.source.file === 'app.ts').seg;
    assert.equal(octal.editable, false);
    await call([dir, 'app.ts', [{ source: octal.source, newValue: 'No escape.' }], { expectedSha256: shaOf(dir, 'app.ts') }], CODES.NOT_EDITABLE);
  });

  test.it('READ_ONLY: a read-only file is not changed', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    fs.chmodSync(path.join(dir, 'app.py'), 0o444);
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.READ_ONLY);
    assert.match(res.message, /read-only/);
  });

  test.it('a hard-linked file is not replaced (the rename would split its names)', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    fs.linkSync(path.join(dir, 'app.py'), path.join(dir, 'twin.txt'));
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.INVALID_INPUT);
    assert.match(res.message, /hard link/);
  });

  test.it('a file that is a symbolic link is not replaced by a copy', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    fs.renameSync(path.join(dir, 'app.py'), path.join(dir, 'real.py'));
    try {
      fs.symlinkSync(path.join(dir, 'real.py'), path.join(dir, 'app.py'), 'file');
    } catch (err) {
      if (err.code === 'EPERM') return t.skip('making a file link needs Developer Mode on Windows');
      throw err;
    }
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.INVALID_INPUT);
    assert.match(res.message, /link/);
  });
});

// ---------------------------------------------------------------------------------------------
// The atomic write (SPEC 7.5)

/**
 * File-system calls that pass through to node:fs and record what the writer did.
 * @param {object} [overrides]
 * @returns {{io: object, log: Array<[string, ...unknown[]]>}}
 */
function spyIo(overrides = {}) {
  const log = [];
  const io = {};
  for (const name of ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'renameSync', 'unlinkSync', 'fchmodSync', 'readFileSync']) {
    io[name] = (...args) => {
      log.push([name, ...args.filter((a) => !Buffer.isBuffer(a))]);
      return overrides[name] ? overrides[name](...args) : fs[name](...args);
    };
  }
  return { io, log };
}

test.describe('atomic write', () => {
  test.it('writes a temporary .<name>.rc-tmp-<random> next to the file, with its mode, then renames it over', async (t) => {
    const dir = project(t, { 'src/app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    const mode = fs.statSync(path.join(dir, 'src', 'app.py')).mode;
    const { io, log } = spyIo();
    const res = await save(dir, 'src/app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], { io });
    assert.equal(res.ok, true, JSON.stringify(res));
    const opened = log.find((e) => e[0] === 'openSync');
    assert.equal(path.dirname(opened[1]), fs.realpathSync(path.join(dir, 'src')), 'in the same folder');
    assert.match(path.basename(opened[1]), /^\.app\.py\.rc-tmp-[0-9a-f]{12}$/);
    assert.equal(opened[2], 'wx', 'created exclusively');
    assert.deepEqual(log.find((e) => e[0] === 'fchmodSync').slice(2), [mode & 0o7777], "the file's mode");
    const renamed = log.find((e) => e[0] === 'renameSync');
    assert.equal(renamed[1], opened[1]);
    assert.equal(renamed[2], fs.realpathSync(path.join(dir, 'src', 'app.py')));
    assert.ok(log.findIndex((e) => e[0] === 'fsyncSync') < log.findIndex((e) => e[0] === 'renameSync'), 'flushed before the rename');
    assert.deepEqual(tempFiles(dir), []);
    assert.equal(fs.statSync(path.join(dir, 'src', 'app.py')).mode, mode);
    assert.equal(segment(await scanProject(dir), 'Bye.').value, 'Bye.');
  });

  test.it('a failed rename leaves the file as it was and no temporary file', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    const fail = () => { throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); };
    const { io } = spyIo({ renameSync: fail });
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.WRITE_FAILED, { io });
    assert.match(res.message, /EIO/);
    assert.deepEqual(tempFiles(dir), []);
  });

  test.it('a failed write (disk full) leaves the file as it was and no temporary file', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    const { io } = spyIo({ writeSync: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } });
    const res = await refused(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.WRITE_FAILED, { io });
    assert.match(res.message, /disk is full/);
    assert.deepEqual(tempFiles(dir), []);
  });

  test.it('a rename refused for a moment (antivirus on Windows) is tried again', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    let refusals = 0;
    const busy = (from, to) => {
      if (refusals++ < 2) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
      return fs.renameSync(from, to);
    };
    const { io } = spyIo({ renameSync: busy });
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], { io });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(refusals, 3);
    assert.deepEqual(tempFiles(dir), []);
    assert.equal(sha256(bytesOf(dir, 'app.py')), res.sha256);
  });

  test.it('a file saved by another program during the save is not overwritten', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const inv = await scanProject(dir);
    const target = fs.realpathSync(path.join(dir, 'app.py'));
    let reads = 0;
    const readFileSync = (p, ...rest) => {
      if (p === target && ++reads === 2) fs.appendFileSync(target, '# saved elsewhere\n'); // the second read is the one just before the rename
      return fs.readFileSync(p, ...rest);
    };
    const { io } = spyIo({ readFileSync });
    const before = bytesOf(dir, 'app.py');
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], { io });
    assert.equal(res.code, CODES.FILE_CHANGED, JSON.stringify(res));
    assert.deepEqual(bytesOf(dir, 'app.py'), Buffer.concat([before, Buffer.from('# saved elsewhere\n')]));
    assert.deepEqual(tempFiles(dir), []);
  });

  test.it('POSIX: an executable file stays executable', { skip: IS_WINDOWS && 'Windows keeps only the read-only bit' }, async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    fs.chmodSync(path.join(dir, 'app.py'), 0o755);
    const inv = await scanProject(dir);
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }]);
    assert.equal(res.ok, true);
    assert.equal(fs.statSync(path.join(dir, 'app.py')).mode & 0o777, 0o755);
  });
});

// ---------------------------------------------------------------------------------------------
// Several edits in one file, empty values, no-op saves

test.describe('several edits', () => {
  test.it('edits across f-string chunks and separate literals of a CRLF file land in file order', async (t) => {
    const src = crlf(PY_HEAD + 'def go(x):\n    ' + pyCall('f"One {x} two"') + 'def other():\n    ' + pyCall('"""Three\nfour"""'));
    const dir = project(t, { 'app.py': src });
    const inv = await scanProject(dir);
    const before = bytesOf(dir, 'app.py');
    const edits = [
      { source: segment(inv, 'Three\nfour').source, newValue: 'Five\nsix "seven"' },
      { source: segment(inv, 'One ').source, newValue: 'Uno {braces} ' },
      { source: segment(inv, ' two').source, newValue: ' dos 😀' },
    ];
    const res = await save(dir, 'app.py', edits);
    assert.equal(res.ok, true, JSON.stringify(res));
    const ranges = edits.map((e) => [e.source.literal.contentStart, e.source.literal.contentEnd]).sort((a, b) => a[0] - b[0]);
    assertOnlyContentChanged(before, bytesOf(dir, 'app.py'), ranges, res.changed);
    const after = await scanProject(dir);
    assert.equal(renderPrompt(after.calls[0].prompt), '[system|system]\nUno {braces} {{x}} dos 😀');
    assert.equal(renderPrompt(after.calls[1].prompt), '[system|system]\nFive\nsix "seven"');
    assert.ok(bytesOf(dir, 'app.py').toString('utf8').includes('"""Five\r\nsix "seven\\""""'), 'CRLF, and the quote that touches the closing quotes escaped');
  });

  test.it('an emptied f-string chunk is gone after the save; an empty template chunk can be filled', async (t) => {
    const dir = project(t, {
      'app.py': PY_HEAD + 'def go(x):\n    ' + pyCall('f"Lead {x}"'),
      'app.ts': JS_HEAD + 'declare const a: string, b: string;\n' + jsCall('`${a}${b}`'),
    });
    const inv = await scanProject(dir);
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'Lead ').source, newValue: '' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    const after = await scanProject(dir);
    assert.equal(renderPrompt(after.calls.find((c) => c.file === 'app.py').prompt), '[system|system]\n{{x}}');
    const middle = texts(after).filter((x) => x.seg.source.file === 'app.ts')[1].seg;
    assert.equal(middle.value, '');
    const r2 = await save(dir, 'app.ts', [{ source: middle.source, newValue: ' and ' }]);
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const again = await scanProject(dir);
    assert.equal(renderPrompt(again.calls.find((c) => c.file === 'app.ts').prompt), '[system|system]\n{{a}} and {{b}}');
  });

  test.it('two edits under one dedent are checked together, and pass when the result is exact', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + 'def go():\n    ' + pyCall('textwrap.dedent("  a\\n" "  b\\n")') });
    const inv = await scanProject(dir);
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'a\n').source, newValue: 'A\n' }, { source: segment(inv, 'b\n').source, newValue: 'B\n  deeper\n' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(renderPrompt((await scanProject(dir)).calls[0].prompt), '[system|system]\nA\nB\n  deeper\n');
  });

  test.it('one literal edited through two readings: consistent new values are one change, conflicting ones are refused', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + 'A = "  x\\n"\ndef one():\n    ' + pyCall('A') + 'def two():\n    ' + pyCall('textwrap.dedent(A)') });
    const inv = await scanProject(dir);
    const plain = texts(inv).find((x) => x.seg.value === '  x\n').seg;
    const dedented = texts(inv).find((x) => x.seg.value === 'x\n').seg;
    await refused(dir, 'app.py', [{ source: plain.source, newValue: '  y\n' }, { source: dedented.source, newValue: 'z\n' }], CODES.CANNOT_ENCODE);
    const res = await save(dir, 'app.py', [{ source: plain.source, newValue: '  y\n' }, { source: dedented.source, newValue: 'y\n' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.changed.length, 1);
    const after = await scanProject(dir);
    assert.deepEqual(after.calls.map((c) => renderPrompt(c.prompt)), ['[system|system]\n  y\n', '[system|system]\ny\n']);
  });

  test.it('a reading sent unchanged next to a change of the same literal only has to read the same afterwards', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + 'A = "  x\\n"\ndef one():\n    ' + pyCall('A') + 'def two():\n    ' + pyCall('A.strip()') });
    const inv = await scanProject(dir);
    const plain = texts(inv).find((x) => x.seg.value === '  x\n').seg;
    const stripped = texts(inv).find((x) => x.seg.value === 'x').seg;
    // the stripped reading keeps "x": fine
    const res = await save(dir, 'app.py', [{ source: plain.source, newValue: '\tx \n' }, { source: stripped.source, newValue: 'x' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    const after = await scanProject(dir);
    assert.deepEqual(after.calls.map((c) => renderPrompt(c.prompt)), ['[system|system]\n\tx \n', '[system|system]\nx']);
    // the stripped reading would change: refused, though it was sent as it was
    const plain2 = texts(after).find((x) => x.seg.value === '\tx \n').seg;
    const stripped2 = texts(after).find((x) => x.seg.value === 'x').seg;
    const r2 = await refused(dir, 'app.py', [{ source: plain2.source, newValue: 'y\n' }, { source: stripped2.source, newValue: 'x' }], CODES.VERIFY_FAILED);
    assert.match(r2.message, /would read “y” instead of the new text/);
  });

  test.it('a join separator read between every item is one literal: editing its editable reading changes every repeat', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + 'RULES = "\\n".join(["One.", "Two.", "Three."])\n' + pyCall('RULES') });
    const inv = await scanProject(dir);
    const seps = texts(inv).filter((x) => x.seg.value === '\n').map((x) => x.seg);
    assert.equal(seps.length, 2);
    assert.deepEqual(seps.map((s) => s.editable), [true, false], 'the repeat points at the first one');
    assert.equal(keyOf(seps[0].source), keyOf(seps[1].source));
    const res = await save(dir, 'app.py', [{ source: seps[0].source, newValue: '\n- ' }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(renderPrompt((await scanProject(dir)).calls[0].prompt), '[system|system]\nOne.\n- Two.\n- Three.');
  });

  test.it('braces typed into LangChain template text never become a template variable', async (t) => {
    // Template text the analyzer reads without its template step (no brace in it yet) is written
    // as plain string text; the re-read then sees {y} as a new variable and refuses. If the text
    // is written with its braces doubled instead, it reads back exactly. Either way, never a new variable.
    const dir = project(t, { 'app.ts': "import { ChatPromptTemplate } from '@langchain/core/prompts';\nexport const p = ChatPromptTemplate.fromMessages([\n  ['ai', 'Label:'],\n]);\n" });
    const inv = await scanProject(dir);
    const before = snapshot(dir);
    const res = await save(dir, 'app.ts', [{ source: segment(inv, 'Label:').source, newValue: 'Label {y}:' }]);
    if (res.ok) {
      assert.equal(renderPrompt((await scanProject(dir)).calls[0].prompt), '[assistant|arg0[0].content]\nLabel {y}:');
    } else {
      assert.equal(res.code, CODES.VERIFY_FAILED, JSON.stringify(res));
      assert.match(res.message, /add or remove a \{placeholder\}/);
      assert.deepEqual(snapshot(dir), before);
    }
  });

  test.it('a save that changes nothing writes nothing', async (t) => {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall('"Same \\x41."') });
    const inv = await scanProject(dir);
    const before = snapshot(dir);
    const res = await save(dir, 'app.py', [{ source: segment(inv, 'Same A.').source, newValue: 'Same A.' }]);
    assert.deepEqual(res, { ok: true, sha256: shaOf(dir, 'app.py'), changed: [] });
    assert.deepEqual(snapshot(dir), before, 'the escape the code used is kept');
    const none = await save(dir, 'app.py', []);
    assert.deepEqual(none, { ok: true, sha256: shaOf(dir, 'app.py'), changed: [] });
  });
});

// ---------------------------------------------------------------------------------------------
// Every other rule, one by one (mostly through the test seams: helpers, analyzers, io)

test.describe('every rule', () => {
  /** A scanned one-call Python project and its one text segment. */
  async function onePy(t, expr = '"Hello."', extra = {}) {
    const dir = project(t, { 'app.py': PY_HEAD + pyCall(expr), ...extra });
    const inv = await scanProject(dir);
    return { dir, inv, seg: texts(inv).find((x) => x.seg.source.file === 'app.py').seg };
  }

  test.it('the file: a junction that leads outside, a folder, bytes that are not UTF-8', async (t) => {
    const outside = project(t, { 'app.py': PY_HEAD + pyCall('"Hello."') });
    const dir = project(t, { 'folder/x.txt': 'x', 'bad.py': Buffer.from([0x78, 0x3d, 0x22, 0xff, 0x22, 0x0a]) });
    fs.symlinkSync(outside, path.join(dir, 'linked'), 'junction');
    const inv = await scanProject(outside);
    const source = { ...segment(inv, 'Hello.').source, file: 'linked/app.py' };
    const res = await refused(dir, 'linked/app.py', [{ source, newValue: 'Bye.' }], CODES.INVALID_INPUT, { expectedSha256: shaOf(outside, 'app.py') });
    assert.match(res.message, /outside the project/);
    assert.match((await refused(dir, 'folder', [], CODES.INVALID_INPUT, { expectedSha256: 'a'.repeat(64) })).message, /not a file/);
    assert.match((await refused(dir, 'bad.py', [], CODES.INVALID_INPUT)).message, /not UTF-8/);
    // a file that is itself a link, as lstat reports it (Windows needs Developer Mode to make a real one)
    const io = { lstatSync: (p) => Object.assign(fs.lstatSync(p), { isSymbolicLink: () => true }) };
    assert.match((await refused(outside, 'app.py', [{ source: segment(inv, 'Hello.').source, newValue: 'Bye.' }], CODES.INVALID_INPUT, { io })).message, /is a link/);
  });

  test.it('edits: each must be { source, newValue } with literal info edit.js knows, that fits the file', async (t) => {
    const { dir, seg } = await onePy(t);
    const lit = seg.source.literal;
    const variant = (literal, source = {}, newValue = 'Bye.') => [{ source: { ...seg.source, ...source, literal: { ...lit, ...literal } }, newValue }];
    await refused(dir, 'app.py', [null], CODES.INVALID_INPUT);
    await refused(dir, 'app.py', [{ newValue: 'x' }], CODES.INVALID_INPUT);
    await refused(dir, 'app.py', variant({ lang: 'ruby' }), CODES.NOT_EDITABLE);
    await refused(dir, 'app.py', variant({ kind: 'heredoc' }), CODES.NOT_EDITABLE);
    await refused(dir, 'app.py', variant({ lang: 'js' }), CODES.STALE); // a JS literal in a Python file
    await refused(dir, 'app.py', variant({ kind: 'file' }), CODES.STALE); // not the whole file
    await refused(dir, 'app.py', variant({}, { start: lit.contentStart + 1 }), CODES.STALE); // content outside its token
    // `anthropic` in `import anthropic`: valid code after the edit too, but not a string
    const at = Buffer.from(PY_HEAD).indexOf('anthropic');
    const notString = await refused(dir, 'app.py', variant({ contentStart: at, contentEnd: at + 9 }, { start: at, end: at + 9 }, 'os'), CODES.STALE);
    assert.match(notString.message, /not where the scan found it/);
    await refused(dir, 'app.py', variant({ quote: "'" }), CODES.STALE); // not the literal the scan saw
  });

  test.it('edits: a range inside the BOM or inside a character, and content that no longer decodes', async (t) => {
    const dir = project(t, {
      'app.py': Buffer.concat([BOM, Buffer.from(PY_HEAD + pyCall('"Hé"') + 'def f(x):\n    ' + pyCall('f"a{x}b"'), 'utf8')]),
    });
    const inv = await scanProject(dir);
    const he = segment(inv, 'Hé').source;
    await refused(dir, 'app.py', [{ source: { ...he, literal: { ...he.literal, contentStart: 1 } }, newValue: 'x' }], CODES.STALE);
    await refused(dir, 'app.py', [{ source: { ...he, literal: { ...he.literal, contentEnd: he.literal.contentEnd - 1 } }, newValue: 'x' }], CODES.STALE);
    // an f-string chunk's info stretched over the field: "a{x" has a single brace
    const a = segment(inv, 'a').source;
    const res = await refused(dir, 'app.py', [{ source: { ...a, literal: { ...a.literal, contentEnd: a.literal.contentEnd + 2 } }, newValue: 'x' }], CODES.STALE);
    assert.match(res.message, /brace/);
  });

  test.it('content a helper gets wrong: a syntax error, a moved quote, a broken character, a BOM, an encoding declaration', async (t) => {
    const { dir, seg } = await onePy(t);
    const jsDir = project(t, { 'app.ts': JS_HEAD + jsCall("'Hello JS.'"), 'p.md': 'Text.\n', 'p.ts': JS_HEAD + "import fs from 'node:fs';\nimport path from 'node:path';\n" + jsCall("fs.readFileSync(path.join(__dirname, 'p.md'), 'utf8')") });
    const jsInv = await scanProject(jsDir);
    const jsSeg = segment(jsInv, 'Hello JS.');
    const unterminated = { ...jsHelpers, encodeContent: () => ({ ok: true, content: "Bye.'" }) };
    assert.match((await refused(jsDir, 'app.ts', [{ source: jsSeg.source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { js: unterminated } })).message, /syntax error/);
    // a helper whose new parse puts the closing quote one character later
    const shifted = {
      ...py,
      findLiteralAt: (tree, text, ...rest) => {
        const h = py.findLiteralAt(tree, text, ...rest);
        if (!h || !text.includes('Bye.')) return h;
        return { ...h, node: { startIndex: h.node.startIndex, endIndex: h.node.endIndex + 1 } };
      },
    };
    assert.match((await refused(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { python: shifted } })).message, /quotes would move/);
    const readOnly = { ...py, literalValue: (h, text, lit) => ({ ...py.literalValue(h, text, lit), editable: false, readonlyReason: 'a test reason' }) };
    assert.match((await refused(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { python: readOnly } })).message, /a test reason/);
    const fileSeg = segment(jsInv, 'Text.\n');
    await refused(jsDir, 'p.md', [{ source: fileSeg.source, newValue: 'a\ud800b' }], CODES.CANNOT_ENCODE); // a lone surrogate
    const bom = { ...jsHelpers, encodeContent: (v) => ({ ok: true, content: '﻿' + v }) };
    assert.match((await refused(jsDir, 'p.md', [{ source: fileSeg.source, newValue: 'New.' }], CODES.VERIFY_FAILED, { helpers: { js: bom } })).message, /byte order mark/);
    const extra = { ...jsHelpers, encodeContent: (v) => ({ ok: true, content: v + '!' }) };
    assert.match((await refused(jsDir, 'p.md', [{ source: fileSeg.source, newValue: 'New.' }], CODES.VERIFY_FAILED, { helpers: { js: extra } })).message, /file would read “New\.!”/);
    const missing = { ...py, findLiteralAt: undefined };
    assert.match((await refused(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { python: missing } })).message, /helpers are missing \(findLiteralAt\)/);
    const throwing = { ...py, decodeLiteral: () => { throw new Error('boom'); } };
    assert.match((await refused(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], CODES.VERIFY_FAILED, { helpers: { python: throwing } })).message, /internal check stopped with an error \(boom\)/);
  });

  test.it('the re-read: the file changes during the save, an analyzer throws, loses a call, or changes a part or what can be edited', async (t) => {
    const { dir, inv, seg } = await onePy(t, '"First."', {});
    fs.appendFileSync(path.join(dir, 'app.py'), 'def b():\n    ' + pyCall('"Second."'));
    const two = await scanProject(dir);
    const first = segment(two, 'First.');
    assert.ok(inv && seg);
    // the hash check sees the scanned bytes, but the disk has moved on by the time the project is read again
    const scanned = bytesOf(dir, 'app.py');
    const io = { readFileSync: (p, ...rest) => (path.basename(p) === 'app.py' ? scanned : fs.readFileSync(p, ...rest)) };
    fs.appendFileSync(path.join(dir, 'app.py'), '# saved meanwhile\n');
    const before = snapshot(dir);
    const changed = await applyEdits(dir, 'app.py', [{ source: first.source, newValue: 'Edited.' }], { expectedSha256: sha256(scanned), io });
    assert.equal(changed.code, CODES.FILE_CHANGED, JSON.stringify(changed));
    assert.deepEqual(snapshot(dir), before);
    fs.writeFileSync(path.join(dir, 'app.py'), scanned);
    const real = py.analyzePython;
    const edited = (proj) => proj.read('app.py').text.includes('"Edited."');
    const wrap = (change) => async (proj, cat, opts) => {
      const out = await real(proj, cat, opts);
      if (edited(proj)) change(out);
      return out;
    };
    const run = (analyzer) => refused(dir, 'app.py', [{ source: first.source, newValue: 'Edited.' }], CODES.VERIFY_FAILED, { analyzers: { python: analyzer } });
    assert.match((await run(async () => { throw new Error('reader broke'); })).message, /could not read the project again \(reader broke\)/);
    assert.match((await run(wrap((out) => out.calls.pop()))).message, /which AI calls the scanner finds/);
    assert.match((await run(wrap((out) => { out.calls[1].prompt.parts[0].role = 'user'; }))).message, /change how the prompt at app\.py line \d+ reads/);
    const lockOther = (out) => {
      for (const c of out.calls) for (const p of c.prompt.parts) for (const s of p.segments) if (s.value === 'Second.') Object.assign(s, { editable: false, readonlyReason: 'x' });
    };
    assert.match((await run(wrap(lockOther))).message, /which text can be edited/);
  });

  test.it('the write: a temporary name already taken, short writes, the file deleted just before the rename, no folder to write in', async (t) => {
    const { dir, seg } = await onePy(t);
    const names = [];
    const taken = {
      openSync: (p, flags, ...rest) => {
        if (flags === 'wx') {
          names.push(p);
          if (names.length === 1) throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
        }
        return fs.openSync(p, flags, ...rest);
      },
    };
    const res = await save(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], { io: taken });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(names.length, 2, 'a second name');
    assert.notEqual(names[0], names[1], 'a new random name, not the taken one');
    const inv2 = await scanProject(dir);
    const short = { writeSync: (fd, buf, off, len) => fs.writeSync(fd, buf, off, Math.min(len, 3)) };
    const r2 = await save(dir, 'app.py', [{ source: segment(inv2, 'Bye.').source, newValue: 'Written three bytes at a time.' }], { io: short });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(segment(await scanProject(dir), 'Written three bytes at a time.').value, 'Written three bytes at a time.');
    const inv3 = await scanProject(dir);
    const target = fs.realpathSync(path.join(dir, 'app.py'));
    let reads = 0;
    const gone = {
      readFileSync: (p, ...rest) => {
        if (p === target && ++reads === 2) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return fs.readFileSync(p, ...rest);
      },
    };
    const r3 = await save(dir, 'app.py', [{ source: segment(inv3, 'Written three bytes at a time.').source, newValue: 'x' }], { io: gone });
    assert.equal(r3.code, CODES.FILE_CHANGED, JSON.stringify(r3));
    assert.deepEqual(tempFiles(dir), []);
    const denied = { openSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
    const r4 = await refused(dir, 'app.py', [{ source: segment(inv3, 'Written three bytes at a time.').source, newValue: 'x' }], CODES.WRITE_FAILED, { io: denied });
    assert.match(r4.message, /EACCES/);
  });
});

// ---------------------------------------------------------------------------------------------
// Pieces

test.describe('pieces', () => {
  test.it('offsetMapper: an insertion point keeps starts before the new text and moves ends after it', () => {
    const map = internals.offsetMapper([{ start: 10, end: 10, delta: 3 }, { start: 20, end: 25, delta: -2 }]);
    assert.equal(map(5, 'start'), 5);
    assert.equal(map(10, 'start'), 10);
    assert.equal(map(10, 'end'), 13);
    assert.equal(map(15, 'start'), 18);
    assert.equal(map(20, 'start'), 23);
    assert.equal(map(22, 'start'), null, 'inside an edited range');
    assert.equal(map(25, 'end'), 26);
    assert.equal(map(30, 'start'), 31);
  });

  test.it('guards no real encoder can reach: bytes outside the edits, a changed encoding declaration', () => {
    const old = Buffer.from('a"x"b c"d"e');
    const groups = [{ start: 2, end: 3, bytes: Buffer.from('yy'), changed: true }, { start: 8, end: 9, bytes: Buffer.from(''), changed: true }];
    const next = internals.spliceGroups(old, groups);
    assert.equal(next.bytes.toString(), 'a"yy"b c""e');
    assert.deepEqual(next.changes.map((c) => [c.newStart, c.newEnd]), [[2, 4], [9, 9]]);
    internals.checkOutsideBytes(old, next);
    const isRefusal = (code, re) => (e) => e instanceof internals.EditRefusal && e.code === code && re.test(e.message);
    assert.throws(() => internals.checkOutsideBytes(old, { ...next, bytes: Buffer.from('a"yy"b c""E') }), isRefusal('VERIFY_FAILED', /outside the edited text/));
    assert.throws(() => internals.checkOutsideBytes(old, { ...next, bytes: Buffer.from('a"yy"b c"" e') }), isRefusal('VERIFY_FAILED', /outside the edited text/));
    // CPython reads a declaration on line 2 only after a blank or comment line, so text inside a
    // string can't add one; the guard is checked here directly
    const original = { bytes: Buffer.from('\nx = "a"\n'), text: '\nx = "a"\n', bom: false };
    const declared = '\n# -*- coding: latin-1 -*-\nx = "a"\n';
    assert.throws(() => internals.checkPythonEncoding(original, Buffer.from(declared), { text: declared, bom: false }), isRefusal('VERIFY_FAILED', /encoding declaration/));
    internals.checkPythonEncoding(original, Buffer.from('\nx = "é"\n'), { text: '\nx = "é"\n', bom: false });
  });

  test.it('overlayProject: the reading after an edit sorts the file into AI candidates from its new text', async (t) => {
    const files = require('../../src/core/files.js');
    const dir = project(t, { 'notes.py': 'X = "Follow these steps."\n' });
    const opened = await files.openProject(dir);
    assert.equal(opened.project.isCandidate('notes.py'), false);
    const bytes = Buffer.from('X = "Follow these steps."\nY = dict(system_prompt=X)\n');
    const kept = internals.overlayProject(opened, 'notes.py', bytes, null);
    assert.equal(kept.isCandidate('notes.py'), false, 'without a prefilter the scan decides');
    assert.equal(kept.read('notes.py').text, bytes.toString('utf8'));
    const again = internals.overlayProject(opened, 'notes.py', bytes, files.buildPrefilter());
    assert.equal(again.isCandidate('notes.py'), true, 'the new text makes it a candidate, as the next scan will');
    assert.equal(again.grep(/system_prompt/).includes('notes.py'), true, 'grep reads the new text');
  });

  test.it('core/index.js re-exports applyEdits; refusals are results, never throws', async () => {
    assert.equal(core.applyEdits, applyEdits);
    assert.deepEqual(Object.keys(CODES).sort(), ['CANNOT_ENCODE', 'FILE_CHANGED', 'INVALID_INPUT', 'NOT_EDITABLE', 'READ_ONLY', 'STALE', 'VERIFY_FAILED', 'WRITE_FAILED']);
    const res = await applyEdits(undefined, undefined, undefined, undefined);
    assert.equal(res.ok, false);
    assert.equal(res.code, CODES.INVALID_INPUT);
  });

  test.it('show() makes line breaks visible and keeps messages short', () => {
    assert.equal(internals.show('a\nb\r\tc'), '“a↵b␍⇥c”');
    assert.equal(Array.from(internals.show('😀'.repeat(60))).length, 50);
  });
});
