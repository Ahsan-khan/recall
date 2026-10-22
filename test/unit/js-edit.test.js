'use strict';

/**
 * Edit round trips through the helpers core/edit.js uses (SPEC 7): for every JS literal kind, encode
 * tricky values, splice the bytes, re-parse and re-read; the value must come back exactly, no byte
 * outside the content range may change, and refusals are CANNOT_ENCODE. Temp data only, in memory.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzeJs } = require('../../src/core/js');
const { renderPrompt } = require('../../src/core/model');

// ---------------------------------------------------------------------------------------------
// A local catalog (SPEC 3 shape) and an in-memory project (SPEC 4.4 shape)

const CATALOG = {
  version: 1,
  python: [],
  javascript: [
    {
      id: 't.messages', provider: 'anthropic', kind: 'sdk', label: 'Test message', packages: ['@anthropic-ai/sdk'],
      match: { methodChain: ['messages', 'create'] }, alsoMatch: [{ methodChain: ['messages', 'stream'] }],
      slots: [{ arg: 'system', role: 'system', shape: 'text-or-blocks' }, { arg: 'messages', role: '*', shape: 'messages' }],
      modelArg: 'model',
    },
    {
      id: 't.responses', provider: 'openai', kind: 'sdk', label: 'Test response', packages: ['openai'],
      match: { methodChain: ['responses', 'create'] }, alsoMatch: [{ methodChain: ['responses', 'update'], objectArg: 1 }],
      slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }, { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' }],
      modelArg: 'model',
    },
    {
      id: 't.generate', provider: 'vercel-ai', kind: 'framework', label: 'Test generate', packages: ['ai'],
      match: { callee: 'generateText' },
      slots: [{ arg: 'system', role: 'system', shape: 'text-or-blocks' }, { arg: 'prompt', role: '*', shape: 'text-or-messages', textRole: 'user' }],
    },
    {
      id: 't.agent', provider: 'mastra', kind: 'framework', label: 'Test agent', packages: ['@mastra/core'],
      match: { construct: 'Agent' }, slots: [{ arg: 'instructions', role: 'instructions', shape: 'text-or-list' }],
    },
    {
      id: 't.template', provider: 'langchain', kind: 'framework', label: 'Test template', packages: ['@langchain/core'],
      match: { callee: 'PromptTemplate.fromTemplate' },
      slots: [{ arg: 0, role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: '1.templateFormat' }],
    },
    {
      id: 't.human', provider: 'langchain', kind: 'framework', label: 'Test human message', packages: ['@langchain/core'],
      match: { construct: 'HumanMessage' }, nestable: true,
      slots: [{ arg: 0, role: 'user', shape: 'text-or-blocks' }, { arg: 'content', role: 'user', shape: 'text-or-blocks' }],
    },
    {
      id: 't.invoke', provider: 'langchain', kind: 'framework', label: 'Test model call', packages: ['@langchain/*'],
      match: { methodChain: ['invoke'] }, receiverFrom: ['ChatOpenAI'], requiresPackage: true,
      slots: [{ arg: 0, role: '*', shape: 'text-or-messages', textRole: 'user' }],
    },
    {
      id: 't.gemini', provider: 'google', kind: 'sdk', label: 'Test Gemini', packages: ['@google/genai'],
      match: { methodChain: ['models', 'generateContent'] },
      slots: [
        { arg: 'config.systemInstruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
        { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
      ],
    },
    {
      id: 't.session', provider: 'openai', kind: 'event', label: 'Test session update', packages: ['openai'],
      match: { eventObject: { key: 'type', value: 'session.update' } }, slots: [{ arg: 'session.instructions', role: 'instructions', shape: 'text' }],
    },
    {
      id: 't.http', provider: 'anthropic', kind: 'http', label: 'Test HTTP', packages: [],
      match: { httpHosts: ['api.anthropic.com'] },
      slots: [{ arg: 'body.system', role: 'system', shape: 'text-or-blocks' }, { arg: 'body.messages', role: '*', shape: 'messages' }],
      modelArg: 'body.model',
    },
  ],
  http: {
    python: [],
    javascript: [
      { callee: 'fetch', global: true, packages: ['node-fetch'], url: 0, body: [{ arg: '1.body', encoding: 'json-string' }] },
      { callee: 'axios.post', packages: ['axios'], url: 0, body: [{ arg: 1, encoding: 'object' }] },
    ],
  },
  remoteSources: { python: [], javascript: [{ callee: 'pull', packages: ['langchain'], reason: 'fetched from the LangSmith prompt hub' }] },
  blockTypes: { text: ['text'], image: ['image'], file: ['document'], toolResult: ['tool_result'] },
  roleAliases: { human: 'user', ai: 'assistant' },
};

const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;

/**
 * An in-memory project: read() gives { bytes, text (no BOM), bom, newline, sha256 } like files.js.
 * @param {Record<string, string|Buffer>} files
 * @returns {object}
 */
function makeProject(files) {
  const bytesOf = new Map(Object.entries(files).map(([rel, c]) => [rel, Buffer.isBuffer(c) ? c : Buffer.from(c, 'utf8')]));
  const decode = (b) => {
    const bom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
    const text = b.subarray(bom ? 3 : 0).toString('utf8');
    const crlf = (text.match(/\r\n/g) || []).length;
    const lf = (text.match(/\n/g) || []).length - crlf;
    return { bom, text, newline: crlf > lf ? '\r\n' : '\n' };
  };
  const list = [...bytesOf.keys()].filter((r) => SOURCE.test(r)).sort();
  return {
    root: '/project',
    files: list.map((p) => ({ path: p })),
    list: () => list.slice(),
    language: (rel) => (/\.(ts|tsx|mts|cts)$/.test(rel) ? 'typescript' : 'javascript'),
    isCandidate: () => true,
    exists: (rel) => bytesOf.has(rel),
    read(rel) {
      if (!bytesOf.has(rel)) throw Object.assign(new Error(`${rel} is missing`), { code: 'NOT_FOUND' });
      const b = bytesOf.get(rel);
      const d = decode(b);
      return { path: rel, bytes: b, text: d.text, bom: d.bom, newline: d.newline, size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') };
    },
    grep(re) {
      const r = new RegExp(re.source || re, String(re.flags || '').replace('g', ''));
      return list.filter((rel) => r.test(decode(bytesOf.get(rel)).text));
    },
  };
}

/**
 * Analyzes an in-memory project with the local catalog.
 * @param {Record<string, string|Buffer>} files
 * @param {object} [catalog]
 * @returns {Promise<{calls: object[], issues: object[], filesAnalyzed: number, project: object}>}
 */
async function scan(files, catalog = CATALOG) {
  const project = makeProject(files);
  const out = await analyzeJs(project, structuredClone(catalog), {});
  out.calls.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));
  return { ...out, project };
}

/**
 * The one call a scan found (fails otherwise).
 * @param {{calls: object[]}} r
 * @returns {object}
 */
function only(r) {
  assert.equal(r.calls.length, 1, `expected one call, got ${r.calls.length}: ${r.calls.map((c) => c.api.id + '@' + c.line).join(', ')}`);
  return r.calls[0];
}

/** Every text segment of a call. @param {object} call @returns {object[]} */
const texts = (call) => call.prompt.parts.flatMap((p) => p.segments.filter((s) => s.type === 'text'));

const HEAD = "import Anthropic from '@anthropic-ai/sdk';\nconst client = new Anthropic();\n";
/** A messages.create call with this system expression, after `pre` lines. */
const sys = (expr, pre = '') => `${HEAD}${pre}\nclient.messages.create({ model: 'm', system: ${expr}, messages: [] });\n`;

const js = require('../../src/core/js');

/**
 * Applies edits (one per literal: { literal, content }) to file bytes, from the highest offset
 * down, and returns the new bytes with each literal's new byte range.
 * @param {Buffer} bytes
 * @param {Array<{literal: object, content: string}>} edits
 * @returns {{bytes: Buffer, literals: object[]}}
 */
function splice(bytes, edits) {
  const order = edits.map((e, i) => ({ ...e, i })).sort((a, b) => b.literal.contentStart - a.literal.contentStart);
  let out = bytes;
  const deltas = [];
  for (const e of order) {
    const nb = Buffer.from(e.content, 'utf8');
    out = Buffer.concat([out.subarray(0, e.literal.contentStart), nb, out.subarray(e.literal.contentEnd)]);
    deltas.push({ at: e.literal.contentStart, d: nb.length - (e.literal.contentEnd - e.literal.contentStart), i: e.i, len: nb.length });
  }
  const literals = edits.map((e, i) => {
    const shift = deltas.filter((x) => x.at < e.literal.contentStart).reduce((n, x) => n + x.d, 0);
    const own = deltas.find((x) => x.i === i);
    return { ...e.literal, contentStart: e.literal.contentStart + shift, contentEnd: e.literal.contentStart + shift + own.len };
  });
  return { bytes: out, literals };
}

/** Text without a BOM, and whether there was one. */
const decodeFile = (b) => {
  const bom = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
  return { bom, text: b.subarray(bom ? 3 : 0).toString('utf8') };
};

const VALUES = [
  'Plain new text.', "Quote ' and \" and ` here.", 'Back\\slash and \\n literal.', 'Two\nlines\nhere', 'CR\rinside', 'Tab\there',
  'Braces {x} {{y}} and ${z} and $ end$', 'Emoji 😀 中文 é', '', 'NUL' + String.fromCharCode(0) + 'x', 'LS' + String.fromCharCode(0x2028) + 'PS',
];

/**
 * Edits every editable text segment of every call to each value, one edit at a time, and checks
 * the SPEC 7 guarantees: the literal decodes to exactly the new value, no byte outside the content
 * range changes, and the syntax error count does not grow. Refusals must say CANNOT_ENCODE.
 * @param {Record<string, string|Buffer>} files
 * @returns {Promise<{edited: number, refused: number}>}
 */
async function roundTrip(files) {
  const { calls, project } = await scan(files);
  let edited = 0;
  let refused = 0;
  for (const call of calls) {
    for (const seg of texts(call).filter((s) => s.editable)) {
      const lit = seg.source.literal;
      const rel = seg.source.file;
      const bytes = project.read(rel).bytes;
      const before = decodeFile(bytes);
      const errorsBefore = /\.(m|c)?(j|t)sx?$/.test(rel) ? js.countJsErrors(js.parseJs(before.text, rel)) : 0;
      for (const value of VALUES) {
        const enc = js.encodeContent(value, lit);
        if (!enc.ok) {
          assert.equal(enc.code, 'CANNOT_ENCODE');
          assert.ok(enc.message);
          refused++;
          continue;
        }
        const { bytes: after, literals: [newLit] } = splice(bytes, [{ literal: lit, content: enc.content }]);
        assert.deepEqual(after.subarray(0, lit.contentStart), bytes.subarray(0, lit.contentStart), 'bytes before the literal');
        assert.deepEqual(after.subarray(newLit.contentEnd), bytes.subarray(lit.contentEnd), 'bytes after the literal');
        const f = decodeFile(after);
        if (lit.kind !== 'file') {
          assert.ok(js.countJsErrors(js.parseJs(f.text, rel)) <= errorsBefore, `no new syntax error: ${JSON.stringify(value)} in ${JSON.stringify(seg.value)}`);
        }
        const back = js.literalValue({ text: f.text, bom: f.bom, fileName: rel, literal: newLit });
        assert.equal(back.ok, true, `${JSON.stringify(value)} into ${JSON.stringify(seg.value)} (${lit.kind}): ${back.reason}`);
        assert.equal(back.value, value, `${JSON.stringify(value)} into ${JSON.stringify(seg.value)} (${lit.kind})`);
        edited++;
      }
    }
  }
  return { edited, refused };
}

test('round trip: string literals in both quote styles, in LF, CRLF and BOM files', async () => {
  const body = sys("'Single quoted.' + \"Double quoted.\"");
  const r1 = await roundTrip({ 'a.ts': body });
  assert.equal(r1.refused, 0);
  assert.equal(r1.edited, 2 * VALUES.length);
  const crlf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body.replace(/\n/g, '\r\n'), 'utf8')]);
  const r2 = await roundTrip({ 'a.js': crlf });
  assert.equal(r2.edited, 2 * VALUES.length);
});

test('round trip: template chunks (whole, head, middle, tail) with LF and CRLF newlines', async () => {
  const body = sys('`Whole template.` + `Head ${a} middle ${b} tail.`', 'declare const a: any, b: any;');
  const r1 = await roundTrip({ 'a.ts': body });
  assert.equal(r1.refused, 0);
  assert.equal(r1.edited, 4 * VALUES.length);
  const r2 = await roundTrip({ 'a.ts': body.replace(/\n/g, '\r\n') });
  assert.equal(r2.edited, 4 * VALUES.length);
});

test('round trip: String.raw chunks refuse what a raw template cannot hold', async () => {
  const r = await roundTrip({ 'a.ts': sys('String.raw`C:\\dir\\file ${x} tail`', 'declare const x: any;') });
  assert.ok(r.edited > 0);
  assert.ok(r.refused > 0, 'a backtick, ${, a CR or a trailing backslash cannot be written raw');
});

test('round trip: dedent, ts-dedent, outdent and common-tags chunks re-indent and come back exactly or are refused', async () => {
  const src = [
    "import dedent from 'dedent';", "import { dedent as td } from 'ts-dedent';", "import outdent from 'outdent';", "import { stripIndent } from 'common-tags';",
    HEAD,
    'client.messages.create({ system: dedent`\n  First line.\n    Indented.\n  Last.\n`, messages: [',
    "  { role: 'user', content: td`\n    Ts dedent text.\n  ` },",
    "  { role: 'user', content: outdent`\n    Outdent text.\n  ` },",
    "  { role: 'user', content: stripIndent`\n    Strip indent text.\n  ` },",
    '] });',
  ].join('\n');
  const r = await roundTrip({ 'a.ts': src });
  assert.ok(r.edited >= 20, `edited ${r.edited}`);
});

test('round trip: trimmed literals, LangChain template text between variables, and whole text files', async () => {
  const trimmed = await roundTrip({ 'a.ts': sys("'  Padded.  '.trim()") });
  assert.equal(trimmed.edited, VALUES.length);
  const seg = texts(only(await scan({ 'a.ts': sys("'  Padded.  '.trim()") })))[0];
  assert.equal(js.encodeContent(' edge ', seg.source.literal).ok, false, 'values with edge whitespace cannot survive trim()');
  const lc = "import { PromptTemplate } from '@langchain/core/prompts';\nPromptTemplate.fromTemplate('Answer {question} briefly.');\n";
  const vars = await roundTrip({ 'a.ts': lc });
  assert.ok(vars.edited > 0);
  const file = await roundTrip({ 'a.ts': `import fs from 'fs';\n${sys("fs.readFileSync('p.md', 'utf8')")}`, 'p.md': 'Prompt file.\n' });
  assert.equal(file.edited, VALUES.length);
});

test('scanProject inventory: every editable JS text decodes from the file bytes and its literal info to its value', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { scanProject } = require('../../src/core/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-js-inv-'));
  try {
    const files = {
      'package.json': JSON.stringify({ dependencies: { dedent: '^1.5.0', 'common-tags': '1.8.2' } }),
      'src/a.ts': [
        "import Anthropic from '@anthropic-ai/sdk';", "import dedent from 'dedent';", "import { stripIndent } from 'common-tags';",
        "import fs from 'fs';", "import path from 'path';", 'const client = new Anthropic();', "const SEP = '\\n';",
        'export async function ask(topic: string) {',
        '  return client.messages.create({ model: "m", max_tokens: 9,',
        '    system: dedent`\n    You are a tutor 😀.\n      Indented.\n    Topic: ${topic}\n  ` + SEP + stripIndent`\n      Strip.\n    `,',
        "    messages: [{ role: 'user', content: ['One', `Two ${topic}`].join(SEP) + '  pad  '.trim() + fs.readFileSync(path.join(__dirname, 'p.md'), 'utf8') }],",
        '  });', '}',
      ].join('\r\n'),
      'src/p.md': 'File prompt.\n',
    };
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    const inv = await scanProject(dir);
    const call = inv.calls.find((c) => c.file === 'src/a.ts');
    const segs = call.prompt.parts.flatMap((p) => p.segments).filter((s) => s.type === 'text' && s.editable);
    assert.ok(segs.length >= 8, `${segs.length} editable segments`);
    for (const s of segs) {
      const bytes = fs.readFileSync(path.join(dir, s.source.file));
      const content = bytes.subarray(s.source.literal.contentStart, s.source.literal.contentEnd).toString('utf8');
      assert.deepEqual(js.decodeLiteral(content, s.source.literal), { ok: true, value: s.value }, JSON.stringify(s.value));
    }
    assert.ok(segs.some((s) => s.source.literal.transforms.includes('dedent')));
    assert.ok(segs.some((s) => s.source.literal.kind === 'file'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two edits in one dedent template that together change the common indent are caught on re-reading', async () => {
  const src = "import dedent from 'dedent';\n" + sys('dedent`\n  A line ${x}\n    deeper ${y}\n  B line\n`', 'declare const x: any, y: any;');
  const { calls, project } = await scan({ 'a.ts': src, 'package.json': JSON.stringify({ dependencies: { dedent: '1.7.2' } }) });
  const segs = texts(only({ calls }));
  assert.deepEqual(segs.map((s) => s.value), ['A line ', '\n  deeper ', '\nB line']);
  const bytes = project.read('a.ts').bytes;
  // each edit alone keeps the 2-space common indent; together they remove every 2-space line
  const e1 = js.encodeContent('A line ', segs[0].source.literal);
  const e3 = js.encodeContent('\nB line', segs[2].source.literal);
  assert.equal(e1.ok && e3.ok, true);
  const deeper = (c) => c.replace(/\n {2}(?=\S)/g, '\n      ');
  const { bytes: after, literals } = splice(bytes, [
    { literal: segs[0].source.literal, content: deeper(e1.content) },
    { literal: segs[2].source.literal, content: deeper(e3.content) },
  ]);
  const f = decodeFile(after);
  const reads = literals.map((lit) => js.literalValue({ text: f.text, bom: f.bom, fileName: 'a.ts', literal: lit }));
  // the middle chunk was not edited, but its text would change: that must be reported
  assert.ok(reads.some((r) => !r.ok), 'a re-read refuses, because the unedited middle text would change');
});
