'use strict';

/**
 * analyzeJs end to end (SPEC sections 3 and 5) on in-memory projects with a small local catalog:
 * one test per reading rule, plus byte offsets with emoji, CJK, CRLF and a BOM.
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

// ---------------------------------------------------------------------------------------------
// Literals

test('a string literal is one editable text segment with its exact literal info', async () => {
  const src = sys("'You are ' + \"terse.\"");
  const r = await scan({ 'a.ts': src });
  const call = only(r);
  assert.equal(call.api.id, 't.messages');
  assert.equal(call.api.kind, 'sdk');
  assert.equal(call.language, 'typescript');
  assert.equal(call.model.value, 'm');
  assert.equal(renderPrompt(call.prompt), '[system|system]\nYou are terse.');
  const [a, b] = texts(call);
  for (const [seg, value, quote] of [[a, 'You are ', "'"], [b, 'terse.', '"']]) {
    assert.equal(seg.value, value);
    assert.equal(seg.editable, true);
    const lit = seg.source.literal;
    assert.equal(lit.lang, 'js');
    assert.equal(lit.kind, 'string');
    assert.equal(lit.quote, quote);
    assert.equal(lit.prefix, '');
    assert.deepEqual(lit.transforms, []);
    assert.equal(lit.newline, '\n');
    assert.equal(Buffer.from(src).subarray(lit.contentStart, lit.contentEnd).toString(), value);
    assert.equal(Buffer.from(src).subarray(seg.source.start, seg.source.end).toString(), quote + value + quote);
  }
});

test('escapes are decoded in the value; a legacy octal escape makes the text read-only', async () => {
  const r = await scan({ 'a.js': sys("'Tab\\there\\n\\u{1F600} \\x41'") });
  assert.equal(texts(only(r))[0].value, 'Tab\there\n😀 A');
  const o = await scan({ 'a.js': sys("'old \\101 octal'") });
  const seg = texts(only(o))[0];
  assert.equal(seg.value, 'old A octal');
  assert.equal(seg.editable, false);
  assert.match(seg.readonlyReason, /octal/);
});

test('a template literal: each chunk is text with its own byte range, each ${expr} a placeholder with its exact text', async () => {
  const src = sys('`Hello ${user.name}, today is ${days[0]} and ${fmt(n, "x")}.`', 'declare const user: any, days: any, n: any; declare function fmt(a: any, b: any): string;');
  const r = await scan({ 'a.ts': src });
  const call = only(r);
  assert.equal(renderPrompt(call.prompt), '[system|system]\nHello {{user.name}}, today is {{days[0]}} and {{fmt(n, "x")}}.');
  const segs = call.prompt.parts[0].segments;
  assert.deepEqual(segs.map((s) => s.type), ['text', 'placeholder', 'text', 'placeholder', 'text', 'placeholder', 'text']);
  assert.equal(segs[1].origin, 'template');
  assert.equal(segs[1].label, 'user name');
  const bytes = Buffer.from(src);
  for (const s of segs.filter((x) => x.type === 'text')) {
    assert.equal(s.source.literal.kind, 'template-chunk');
    assert.equal(s.source.literal.quote, '`');
    assert.equal(bytes.subarray(s.source.literal.contentStart, s.source.literal.contentEnd).toString(), s.value);
  }
  assert.deepEqual(segs.filter((s) => s.type === 'text').map((s) => s.source.literal.js.chunk), ['head', 'middle', 'middle', 'tail']);
});

test('a ${} holding a known constant is still a placeholder (SPEC 5), and \\${ is text', async () => {
  const r = await scan({ 'a.ts': sys('`Speak ${LANG}. Write \\${price} and \\`code\\`.`', "const LANG = 'French';") });
  assert.equal(renderPrompt(only(r).prompt), '[system|system]\nSpeak {{LANG}}. Write ${price} and `code`.');
});

test('template line breaks: CRLF and CR in the source are LF in the value', async () => {
  const src = Buffer.from(sys('`one\r\ntwo\rthree`'), 'utf8');
  const r = await scan({ 'a.js': src });
  assert.equal(texts(only(r))[0].value, 'one\ntwo\nthree');
});

test('String.raw keeps backslashes; its ${} follow the template rule', async () => {
  const r = await scan({ 'a.ts': sys('String.raw`C:\\new\\table ${dir}\\*.log`', 'declare const dir: string;') });
  const call = only(r);
  assert.equal(renderPrompt(call.prompt), '[system|system]\nC:\\new\\table {{dir}}\\*.log');
  const seg = texts(call)[0];
  assert.deepEqual(seg.source.literal.transforms, ['String.raw']);
  assert.equal(seg.source.literal.js.base, 'raw');
});

test('concatenation with + and concat(), numbers and booleans as read-only text', async () => {
  const r = await scan({ 'a.ts': sys("'Count: ' + 3 + ', ok: ' + true + ' ' + 'x'.concat('-', 'y')") });
  const call = only(r);
  assert.equal(renderPrompt(call.prompt), '[system|system]\nCount: 3, ok: true x-y');
  const num = texts(call).find((s) => s.value === '3');
  assert.equal(num.editable, false);
  assert.match(num.readonlyReason, /number/);
});

test('+ with an unknown operand that is not certainly a string is one dynamic piece', async () => {
  const r = await scan({ 'a.ts': sys('a + b', 'declare const a: any, b: any;') });
  const seg = only(r).prompt.parts[0].segments;
  assert.equal(seg.length, 1);
  assert.equal(seg[0].type, 'dynamic');
});

test('values certainly strings (String(x), readFileSync with an encoding) make + a concatenation', async () => {
  const src = "import fs from 'fs';\n" + sys("String(x) + ' and ' + fs.readFileSync(p, 'utf8') + q", 'declare const x: any, p: any, q: any;');
  const r = await scan({ 'a.ts': src });
  assert.equal(renderPrompt(only(r).prompt).replace(/⟦[^:]+: /g, '⟦'), '[system|system]\n⟦String(x)⟧ and ⟦fs.readFileSync(p, \'utf8\')⟧⟦q⟧');
});

test('join: a literal array interleaves its items with the separator, which is its own editable text', async () => {
  const r = await scan({ 'a.ts': sys("['Be brief.', 'Be kind.'].join(SEP)", "const SEP = '\\n';") });
  const call = only(r);
  assert.equal(renderPrompt(call.prompt), '[system|system]\nBe brief.\nBe kind.');
  const sep = texts(call)[1];
  assert.equal(sep.value, '\n');
  assert.equal(sep.editable, true);
  const d = await scan({ 'a.ts': sys("rules.join('\\n')", 'declare const rules: string[];') });
  assert.equal(only(d).prompt.parts[0].segments[0].type, 'dynamic', 'a list that is not a literal');
  const c = await scan({ 'a.ts': sys("['a', 'b'].join()") });
  const comma = texts(only(c))[1];
  assert.equal(comma.value, ',');
  assert.equal(comma.editable, false);
});

test('.trim() on a literal narrows the text to the trimmed range and records the step', async () => {
  const src = sys('`\n  Be brief.\n`.trim()');
  const r = await scan({ 'a.ts': src });
  const seg = texts(only(r))[0];
  assert.equal(seg.value, 'Be brief.');
  assert.equal(seg.editable, true);
  assert.deepEqual(seg.source.literal.transforms, ['trim']);
  assert.equal(Buffer.from(src).subarray(seg.source.literal.contentStart, seg.source.literal.contentEnd).toString(), 'Be brief.');
});

test('dedent tag: the value is what the newest release gives when the project names no version', async () => {
  const src = "import dedent from 'dedent';\n" + sys('dedent`\n  You are a tutor.\n    Indented.\n  ${topic} today.\n`', 'declare const topic: string;');
  const r = await scan({ 'a.ts': src });
  const call = only(r);
  assert.equal(renderPrompt(call.prompt), '[system|system]\nYou are a tutor.\n  Indented.\n{{topic}} today.');
  const seg = texts(call)[0];
  assert.deepEqual(seg.source.literal.transforms, ['dedent']);
  const step = seg.source.literal.js.steps[0];
  assert.equal(step.versionSource, 'newest');
  assert.deepEqual(step.versions, ['1.7.2']);
});

test('dedent tag: versions that read the text differently make it dynamic, with the reason', async () => {
  const src = "import dedent from 'dedent';\n" + sys('dedent`\n  Tab:\\tend\n`');
  const pkg = JSON.stringify({ dependencies: { dedent: '>=1.5.0' } });
  const r = await scan({ 'a.ts': src, 'package.json': pkg });
  const seg = only(r).prompt.parts[0].segments[0];
  assert.equal(seg.type, 'dynamic');
  assert.match(seg.reason, /depends on which version of dedent/);
  const pinned = await scan({ 'a.ts': src, 'package.json': JSON.stringify({ dependencies: { dedent: '1.7.2' } }) });
  assert.equal(texts(only(pinned))[0].value, 'Tab:\tend');
  const old = await scan({ 'a.ts': src, 'package.json': JSON.stringify({ dependencies: { dedent: '1.5.3' } }) });
  assert.equal(texts(only(old))[0].value, 'Tab:\\tend');
});

test('dedent tag: a known constant with a line break inside a ${} is reshaped together with the text: dynamic', async () => {
  const src = "import dedent from 'dedent';\n" + sys('dedent`\n  Rules:\n  ${RULES}\n`', "const RULES = 'one\\ntwo';");
  const seg = only(await scan({ 'a.ts': src })).prompt.parts[0].segments[0];
  assert.equal(seg.type, 'dynamic');
});

test('ts-dedent, outdent and common-tags tags', async () => {
  const src = [
    "import { dedent as d } from 'ts-dedent';", "import outdent from 'outdent';", "import { oneLine, stripIndent } from 'common-tags';",
    HEAD,
    "client.messages.create({ system: d`\n    A\n      B\n  `, messages: [{ role: 'user', content: oneLine`\n    one\n    line\n  ` }, { role: 'assistant', content: stripIndent`\n      x\n        y\n    ` }, { role: 'user', content: outdent`\n    ${outdent}\n    kept\n      deeper\n  ` }] });",
  ].join('\n');
  const call = only(await scan({ 'a.ts': src }));
  assert.equal(renderPrompt(call.prompt), [
    '[system|system]', 'A\n  B', '---', '[user|messages[0].content]', 'one line', '---',
    '[assistant|messages[1].content]', 'x\n  y', '---', '[user|messages[2].content]', 'kept\n  deeper',
  ].join('\n'));
  // ${outdent} not alone on its line: outdent would print its own code, so the text is dynamic
  const self = only(await scan({ 'a.ts': `import outdent from 'outdent';\n${HEAD}client.messages.create({ system: outdent\`text \${outdent}\`, messages: [] });\n` }));
  assert.equal(self.prompt.parts[0].segments[0].type, 'dynamic');
});

test('an unknown tag function is dynamic', async () => {
  const seg = only(await scan({ 'a.ts': sys('myTag`Hello`', 'declare function myTag(s: any): string;') })).prompt.parts[0].segments[0];
  assert.equal(seg.type, 'dynamic');
  assert.match(seg.reason, /tag function/);
});

// ---------------------------------------------------------------------------------------------
// Names

test('names: const, an unchanged let, an object member (dot and bracket), a class static and field, an enum', async () => {
  const pre = [
    "const A = 'a';", "let B = 'b';", "const P = { greet: 'hi', 'two words': 'tw' };",
    "class K { static S = 's'; f = 'f'; m() { return this.f; } }", "enum E { X = 'x' }",
  ].join('\n');
  const r = await scan({ 'a.ts': sys("A + B + P.greet + P['two words'] + K.S + new K().f + E.X", pre) });
  assert.equal(renderPrompt(only(r).prompt), '[system|system]\nabhitwsfx');
});

test('names: straight-line += with literals is followed; a second plain assignment is not', async () => {
  const ok = await scan({ 'a.ts': `${HEAD}function f() {\n  let p = 'One.';\n  p += ' Two.';\n  p += ' Three.';\n  return client.messages.create({ system: p, messages: [] });\n}\n` });
  assert.equal(renderPrompt(only(ok).prompt), '[system|system]\nOne. Two. Three.');
  const bad = await scan({ 'a.ts': `${HEAD}function f() {\n  let p = 'One.';\n  p = 'Other.';\n  return client.messages.create({ system: p, messages: [] });\n}\n` });
  const seg = only(bad).prompt.parts[0].segments[0];
  assert.equal(seg.type, 'dynamic');
  assert.equal(seg.reason, 'assigned in more than one place');
});

test('names: an assignment under a condition, or after the use in a closure, is dynamic', async () => {
  const cond = await scan({ 'a.ts': `${HEAD}function f(x: boolean) {\n  let p = 'a';\n  if (x) p = 'b';\n  return client.messages.create({ system: p, messages: [] });\n}\n` });
  assert.equal(only(cond).prompt.parts[0].segments[0].type, 'dynamic');
  const later = await scan({ 'a.ts': `${HEAD}let p = 'a';\nexport const run = () => client.messages.create({ system: p, messages: [] });\np += 'b';\n` });
  assert.equal(only(later).prompt.parts[0].segments[0].type, 'dynamic');
});

test('names: a member of an object the code changes is dynamic; a computed key is dynamic', async () => {
  const mutated = await scan({ 'a.ts': sys('P.a', "const P = { a: 'x' };\nP.a = 'y';") });
  assert.equal(only(mutated).prompt.parts[0].segments[0].reason, 'changed after it was created');
  const computed = await scan({ 'a.ts': sys('P[k]', "const P = { a: 'x' };\ndeclare const k: string;") });
  assert.equal(only(computed).prompt.parts[0].segments[0].type, 'dynamic');
});

test('names are followed 12 steps deep (SPEC 5); expression length has no such limit; a cycle is dynamic', async () => {
  const chain = (n) => [`const C0 = 'base';`, ...Array.from({ length: n }, (_, i) => `const C${i + 1} = C${i};`)].join('\n');
  assert.equal(renderPrompt(only(await scan({ 'a.ts': sys('C11', chain(11)) })).prompt), '[system|system]\nbase', '12 names');
  const deep = only(await scan({ 'a.ts': sys('C12', chain(12)) })).prompt.parts[0].segments[0];
  assert.equal(deep.type, 'dynamic');
  assert.equal(deep.reason, 'too many steps to follow');
  assert.equal(deep.expr, 'C0', 'the name where the reading stopped');
  const long = Array.from({ length: 300 }, (_, i) => `'L${i} '`).join(' +\n  ');
  const all = only(await scan({ 'a.ts': sys(long) }));
  assert.equal(texts(all).length, 300);
  assert.ok(texts(all).every((s) => s.editable));
  const members = only(await scan({ 'a.ts': sys('m.a.b.c.d.e.f.g', "const m = { a: { b: { c: { d: { e: { f: { g: 'deep' } } } } } } };") }));
  assert.equal(texts(members)[0].value, 'deep');
  const cycle = only(await scan({ 'a.ts': sys('A', "const A: string = B + 'x';\nconst B: string = A + 'y';") }));
  assert.equal(cycle.prompt.parts[0].segments[0].reason, 'refers back to itself');
});

test('a function parameter is a placeholder with origin param', async () => {
  const r = await scan({ 'a.ts': `${HEAD}export function never(system: string) {\n  return client.messages.create({ system, messages: [] });\n}\n` });
  const seg = only(r).prompt.parts[0].segments[0];
  assert.equal(seg.type, 'placeholder');
  assert.equal(seg.origin, 'param');
  assert.equal(seg.expr, 'system');
});

test('runtime values: the environment, a condition, an unknown call', async () => {
  const r = await scan({ 'a.ts': sys("process.env.SYSTEM_PROMPT + (flag ? 'a' : 'b') + load()", 'declare const flag: boolean; declare function load(): string;') });
  const segs = only(r).prompt.parts[0].segments;
  assert.ok(segs.every((s) => s.type === 'dynamic'));
});

// ---------------------------------------------------------------------------------------------
// Byte offsets

test('byte offsets and columns are exact with a BOM, CRLF line ends, emoji and CJK before the literal', async () => {
  const text = "// 😀 中文 comment\r\nimport Anthropic from '@anthropic-ai/sdk';\r\nconst client = new Anthropic();\r\n"
    + "const PRE = '前置 😀';\r\nclient.messages.create({ system: PRE + `第二 ${x}\r\n😀 tail`, messages: [] });\r\n";
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
  const call = only(await scan({ 'a.ts': bytes }));
  assert.equal(call.line, 5);
  assert.equal(call.column, 1);
  const segs = texts(call);
  assert.deepEqual(segs.map((s) => s.value), ['前置 😀', '第二 ', '\n😀 tail']);
  for (const s of segs) {
    const lit = s.source.literal;
    assert.equal(lit.newline, '\r\n');
    const raw = bytes.subarray(lit.contentStart, lit.contentEnd).toString('utf8');
    assert.equal(raw.replace(/\r\n/g, '\n'), s.value, 'the byte range holds exactly the literal content');
  }
  const pre = segs[0].source;
  assert.equal(pre.line, 4);
  assert.equal(pre.column, 13, 'columns count characters');
  assert.equal(bytes.subarray(pre.start, pre.end).toString('utf8'), "'前置 😀'");
});
