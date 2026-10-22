'use strict';

// Adversarial tests for saving a prompt (src/core/edit.js and the literal encoders), task
// edit-safety. Every test works on copies in a fresh temp folder, never on the corpus or a real
// project, and nothing here runs a scanned project's code.
//
// Part A, independent readers (these pass): each save is checked by a reader that shares no
// code with the scanner. Node itself evaluates the saved JS literal, and a small port of
// CPython's string tokenizer (below) evaluates the saved Python literal. A refusal must leave
// the file byte for byte as it was, and no temporary file may be left.
//
// Part B, findings (these fail until the finding is fixed): each test is the evidence for one
// finding in notes/edit-safety.md. A fix may go either way: refuse the save and write nothing,
// or write text whose runtime value is exactly what was typed. The tests accept both.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { scanProject } = require('../../src/core/index.js');
const { applyEdits, CODES } = require('../../src/core/edit.js');
const { sha256 } = require('../../src/core/model.js');
const ui = require('../../src/renderer/app.js');

// ---------------------------------------------------------------------------------------------
// Helpers

/**
 * A fresh temp folder holding `tree`, removed after the test.
 * @param {object} t  the node:test context
 * @param {Record<string, string|Buffer>} tree
 * @returns {string}
 */
function project(t, tree) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-adv-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(tree)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

/**
 * Every text segment of an inventory.
 * @param {object} inv
 * @returns {object[]}
 */
function texts(inv) {
  const out = [];
  for (const call of inv.calls) {
    for (const part of call.prompt.parts) {
      for (const seg of part.segments) if (seg.type === 'text') out.push(seg);
    }
  }
  return out;
}

/**
 * The one editable text segment that reads `value`.
 * @param {object} inv
 * @param {string} value
 * @returns {object}
 */
function editableSegment(inv, value) {
  const hits = texts(inv).filter((s) => s.value === value && s.editable);
  assert.equal(hits.length, 1, `one editable segment reads ${JSON.stringify(value)}, found ${hits.length}`);
  return hits[0];
}

/**
 * Every temporary file a save left in the folder.
 * @param {string} dir
 * @returns {string[]}
 */
function tempFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (/\.rc-tmp-/.test(e.name)) out.push(path.relative(dir, abs));
    }
  };
  walk(dir);
  return out;
}

/**
 * applyEdits with the file's current hash.
 * @param {string} dir
 * @param {string} file
 * @param {object[]} edits
 * @param {object} [extra]
 * @returns {Promise<object>}
 */
function save(dir, file, edits, extra = {}) {
  const expectedSha256 = sha256(fs.readFileSync(path.join(dir, file)));
  return applyEdits(dir, file, edits, { ...extra, expectedSha256 });
}

/**
 * Saves `value` into `seg` on the file as it is, checks the refusal or reads the saved file,
 * then puts the original bytes back (the same SourceRef then fits again).
 * @param {string} dir
 * @param {string} file
 * @param {object} seg
 * @param {string} value
 * @param {(text: string) => string} runtime  the runtime value of the slot in the saved text
 * @param {string} want  what the slot must read at runtime
 * @returns {Promise<string|null>}  a problem, or null
 */
async function saveAndCheck(dir, file, seg, value, runtime, want) {
  const abs = path.join(dir, file);
  const before = fs.readFileSync(abs);
  try {
    const res = await save(dir, file, [{ source: seg.source, newValue: value }]);
    if (tempFiles(dir).length) return `temporary file left: ${tempFiles(dir).join(', ')}`;
    const after = fs.readFileSync(abs);
    if (!res.ok) return before.equals(after) ? null : `refused (${res.code}) but the file changed`;
    let got;
    try {
      got = runtime(after.toString('utf8'));
    } catch (err) {
      return `the saved file does not evaluate: ${err.message}`;
    }
    return got === want ? null : `runtime ${JSON.stringify(got)} instead of ${JSON.stringify(want)}`;
  } finally {
    fs.writeFileSync(abs, before);
  }
}

// ---------------------------------------------------------------------------------------------
// An independent Python reader: CPython 3.12's rules for string literal tokens (implicit
// concatenation, prefixes r u f, single and triple quotes) and f-string fields that are names.
// The source's line endings are normalised first, as CPython reads source with universal
// newlines; a backslash always takes the next character when finding the end of a token; in an
// f-string {{ and }} are literal braces and a backslash before a brace stays a backslash.

const PY_SIMPLE = { '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };

/**
 * Python escape decoding of a non-raw literal piece.
 * @param {string} s
 * @returns {string}
 */
function pyDecodeEscapes(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '\\' || i + 1 >= s.length) { out += c; continue; }
    const d = s[i + 1];
    if (d === '\n') { i++; continue; }
    if (PY_SIMPLE[d] !== undefined) { out += PY_SIMPLE[d]; i++; continue; }
    if (d >= '0' && d <= '7') {
      let j = i + 1;
      let v = 0;
      while (j < s.length && j < i + 4 && s[j] >= '0' && s[j] <= '7') { v = v * 8 + (s.charCodeAt(j) - 48); j++; }
      out += String.fromCharCode(v);
      i = j - 1;
      continue;
    }
    if (d === 'x' || d === 'u' || d === 'U') {
      const n = d === 'x' ? 2 : d === 'u' ? 4 : 8;
      const h = s.slice(i + 2, i + 2 + n);
      if (h.length !== n || !/^[0-9a-fA-F]+$/.test(h)) throw new Error('truncated \\' + d + ' escape');
      const cp = parseInt(h, 16);
      out += cp >= 0xd800 && cp <= 0xdfff ? String.fromCharCode(cp) : String.fromCodePoint(cp);
      i += 1 + n;
      continue;
    }
    if (d === 'N') throw new Error('the reader does not do \\N{...}');
    out += c; // an unknown escape keeps its backslash
  }
  return out;
}

/**
 * Evaluates a Python expression made only of string literals (and f-string name fields).
 * @param {string} src
 * @param {Record<string, string>} env  values of f-string field names
 * @returns {string}
 */
function pyEvalStrings(src, env = {}) {
  const text = src.replace(/\r\n?/g, '\n');
  let i = 0;
  let out = '';
  for (;;) {
    while (i < text.length && /[ \t\n]/.test(text[i])) i++;
    if (i >= text.length) return out;
    const prefix = /^[rRuUfF]{0,2}/.exec(text.slice(i))[0];
    i += prefix.length;
    const q = text.startsWith('"""', i) ? '"""' : text.startsWith("'''", i) ? "'''" : text[i];
    if (!['"', "'", '"""', "'''"].includes(q)) throw new Error(`not a string literal at ${JSON.stringify(text.slice(i, i + 12))}`);
    i += q.length;
    const raw = /r/i.test(prefix);
    const f = /f/i.test(prefix);
    let cur = '';
    const flush = () => { out += raw ? cur : pyDecodeEscapes(cur); cur = ''; };
    for (;;) {
      if (i >= text.length) throw new Error('unterminated string');
      if (text.startsWith(q, i)) { i += q.length; break; }
      const c = text[i];
      if (c === '\n' && q.length === 1) throw new Error('a line break ends a one-line string');
      if (c === '\\') {
        if (i + 1 >= text.length) throw new Error('unterminated string');
        if (f && (text[i + 1] === '{' || text[i + 1] === '}')) { cur += c; i++; continue; }
        cur += c + text[i + 1];
        i += 2;
        continue;
      }
      if (f && (c === '{' || c === '}')) {
        if (text[i + 1] === c) { cur += c; i += 2; continue; }
        if (c === '}') throw new Error("a single '}' in an f-string");
        const close = text.indexOf('}', i);
        const name = text.slice(i + 1, close).trim();
        if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error(`the reader only fills name fields, not ${name}`);
        flush();
        out += String(env[name]);
        i = close + 1;
        continue;
      }
      cur += c;
      i++;
    }
    flush();
  }
}

// CPython's whitespace (str.isspace) and the two textwrap.dedent algorithms, ported directly.
const PY_WS = '\t\n\x0b\x0c\r\x1c\x1d\x1e\x1f \x85\xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000';
const pyIsSpace = (s) => s.length > 0 && [...s].every((c) => PY_WS.includes(c));

/** textwrap.dedent of Python 3.13 and earlier (the regex version). */
function dedentUpTo313(input) {
  const text = input.split('\n').map((l) => (/^[ \t]+$/.test(l) ? '' : l)).join('\n');
  let margin = null;
  for (const line of text.split('\n')) {
    const m = /^([ \t]*)[^ \t\n]/.exec(line);
    if (!m) continue;
    if (margin === null || margin.startsWith(m[1])) margin = m[1];
    else if (!m[1].startsWith(margin)) {
      let k = 0;
      while (k < margin.length && margin[k] === m[1][k]) k++;
      margin = margin.slice(0, k);
    }
  }
  return margin ? text.split('\n').map((l) => (l.startsWith(margin) ? l.slice(margin.length) : l)).join('\n') : text;
}

/** textwrap.dedent of Python 3.14 and later (split, min/max common prefix of ' \t'). */
function dedentFrom314(text) {
  const lines = text.split('\n');
  const nonBlank = lines.filter((l) => l && !pyIsSpace(l));
  const byCodePoint = (a, b) => {
    const A = [...a];
    const B = [...b];
    for (let k = 0; k < Math.min(A.length, B.length); k++) if (A[k] !== B[k]) return A[k].codePointAt(0) - B[k].codePointAt(0);
    return A.length - B.length;
  };
  const sorted = nonBlank.slice().sort(byCodePoint);
  const l1 = [...(sorted[0] || '')];
  const l2 = [...(sorted[sorted.length - 1] || '')];
  let margin = 0;
  while (margin < l1.length && l1[margin] === l2[margin] && (l1[margin] === ' ' || l1[margin] === '\t')) margin++;
  return lines.map((l) => (pyIsSpace(l) ? '' : [...l].slice(margin).join(''))).join('\n');
}

/** str.strip() with Python's whitespace. */
function pyStrip(s) {
  const a = [...s];
  let i = 0;
  let j = a.length;
  while (i < j && PY_WS.includes(a[i])) i++;
  while (j > i && PY_WS.includes(a[j - 1])) j--;
  return a.slice(i, j).join('');
}

/**
 * The source text of `P = ...` in a saved Python file (up to the next line that starts a statement).
 * @param {string} text
 * @returns {string}
 */
function pyAssigned(text) {
  const a = text.indexOf('P = ') + 4;
  const m = /\r?\n(c\.messages|def run)/.exec(text.slice(a));
  return text.slice(a, a + m.index);
}

/**
 * The source text of the initializer of `const P = ...` in a saved JS/TS file.
 * @param {string} text
 * @returns {string}
 */
function jsAssigned(text) {
  const sf = ts.createSourceFile('a.ts', text.replace(/^\ufeff/, ''), ts.ScriptTarget.Latest, true);
  let out = null;
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === 'P') out = n.initializer.getText(sf);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Part A: independent readers

const JS_VALUES = [
  '', 'Back\\slash and an end\\', 'Quotes \' " ` here', 'Dollar ${z}, $ and $', 'Ends with $',
  'L1\nL2\r\nL3\rend', 'Tab\there \u2028 \u2029', 'Controls \0 \x01 \x7f \b \f \v', 'Emoji 😀 中文 é \ufeff',
  'Lone \ud800 and \udc00', '\\u{41} \\x41 \\0 \\` \\${', '\\\nafter a backslash-newline',
];

const JS_KINDS = [
  { lit: "'abc'", pick: 'abc', want: (v) => v },
  { lit: '"abc"', pick: 'abc', want: (v) => v },
  { lit: '`abc`', pick: 'abc', want: (v) => v },
  { lit: '`abc${n}def${n}ghi`', pick: 'abc', want: (v) => `${v}NdefNghi` },
  { lit: '`abc${n}def${n}ghi`', pick: 'def', want: (v) => `abcN${v}Nghi` },
  { lit: '`abc${n}def${n}ghi`', pick: 'ghi', want: (v) => `abcNdefN${v}` },
  { lit: 'String.raw`abc`', pick: 'abc', want: (v) => v },
  { lit: 'String.raw`abc${n}def`', pick: 'abc', want: (v) => `${v}Ndef` },
];

// The CRLF + BOM run keeps to the kinds whose line breaks and offsets it changes: template text.
for (const variant of [{ nl: '\n', bom: '', kinds: JS_KINDS }, { nl: '\r\n', bom: '\ufeff', kinds: JS_KINDS.filter((k) => k.lit.includes('`')) }]) {
  const label = variant.nl === '\n' ? 'LF' : 'CRLF + BOM';
  test(`A1. JS: every saved literal evaluates in Node to exactly the typed text (${label})`, async (t) => {
    const problems = [];
    for (const kind of variant.kinds) {
      const src = variant.bom + ["import OpenAI from 'openai';", 'const c = new OpenAI();', "const n = 'N';", `const P = ${kind.lit};`,
        "c.chat.completions.create({ model: 'm', messages: [{ role: 'user', content: P }] });", ''].join(variant.nl);
      const dir = project(t, { 'a.ts': src });
      const seg = editableSegment(await scanProject(dir), kind.pick);
      for (const value of JS_VALUES) {
        const runtime = (text) => vm.runInNewContext(`(${jsAssigned(text)})`, { n: 'N' });
        const problem = await saveAndCheck(dir, 'a.ts', seg, value, runtime, kind.want(value));
        if (problem) problems.push(`${kind.lit} <- ${JSON.stringify(value)}: ${problem}`);
      }
    }
    assert.deepEqual(problems, []);
  });
}

const PY_VALUES = [
  '', 'Back\\slash and an end\\', 'Quotes \' " here', 'Ends with "', "Ends with '", '"""', "'''", 'Q""""Q',
  'Braces {x} {{y}} }{', 'L1\nL2\r\nL3\rend', 'Tab\there \x0c \x85 \u2028', 'Controls \x01 \x7f', 'Emoji 😀 中文 é \ufeff',
  '\\N{DASH} \\x41 \\u0041', '\\\nafter a backslash-newline',
];

const PY_KINDS = [
  { lit: "'abc'", pick: 'abc', want: (v) => v },
  { lit: '"abc"', pick: 'abc', want: (v) => v },
  { lit: "'''abc'''", pick: 'abc', want: (v) => v },
  { lit: '"""abc"""', pick: 'abc', want: (v) => v },
  { lit: '"""\nabc\n"""', pick: '\nabc\n', want: (v) => v },
  { lit: "r'abc'", pick: 'abc', want: (v) => v },
  { lit: 'R"""abc"""', pick: 'abc', want: (v) => v },
  { lit: "f'abc{n}def'", pick: 'abc', want: (v) => `${v}Ndef` },
  { lit: 'f"""abc{n}def"""', pick: 'def', want: (v) => `abcN${v}` },
  { lit: "rf'abc{n}def'", pick: 'abc', want: (v) => `${v}Ndef` },
  { lit: 'Rf"""abc{n}def"""', pick: 'def', want: (v) => `abcN${v}` },
  { lit: "u'abc'", pick: 'abc', want: (v) => v },
  { lit: "'abc''xyz'", pick: 'abc', want: (v) => `${v}xyz` },
  { lit: "'xyz' \"abc\"", pick: 'abc', want: (v) => `xyz${v}` },
];

// The CRLF + BOM run keeps to the triple-quoted kinds, where line breaks are written as the file's.
const PY_TRIPLE = PY_KINDS.filter((k) => /"""|'''/.test(k.lit));
for (const variant of [{ nl: '\n', bom: '', kinds: PY_KINDS }, { nl: '\r\n', bom: '\ufeff', kinds: PY_TRIPLE }]) {
  const label = variant.nl === '\n' ? 'LF' : 'CRLF + BOM';
  test(`A2. Python: every saved literal reads, by CPython's tokenizer rules, exactly the typed text (${label})`, async (t) => {
    const problems = [];
    for (const kind of variant.kinds) {
      const lit = kind.lit.replace(/\n/g, variant.nl);
      const src = variant.bom + ['import anthropic', 'c = anthropic.Anthropic()', 'n = "N"', `P = ${lit}`,
        'c.messages.create(model="m", system=P, messages=[])', ''].join(variant.nl);
      const dir = project(t, { 'app.py': src });
      const seg = editableSegment(await scanProject(dir), kind.pick);
      for (const value of PY_VALUES) {
        const runtime = (text) => pyEvalStrings(pyAssigned(text), { n: 'N' });
        const problem = await saveAndCheck(dir, 'app.py', seg, value, runtime, kind.want(value));
        if (problem) problems.push(`${kind.lit} <- ${JSON.stringify(value)}: ${problem}`);
      }
    }
    assert.deepEqual(problems, []);
  });
}

test('A3. Python: a saved dedent or strip edit gives the typed text on every CPython version', async (t) => {
  const both = (fn) => (s) => {
    const a = fn(s, dedentUpTo313);
    const b = fn(s, dedentFrom314);
    if (a !== b) throw new Error(`Python 3.13 gives ${JSON.stringify(a)}, 3.14 gives ${JSON.stringify(b)}`);
    return a;
  };
  const cases = [
    { lit: '"""\n    Line one\n      indented\n    Line three\n"""', slot: 'textwrap.dedent(P)', run: both((s, d) => d(s)) },
    { lit: '"""\\\n    Line one\n    Line two\n    """', slot: 'textwrap.dedent(P)', run: both((s, d) => d(s)) },
    { lit: '"""\n    Line one\n      indented\n    """', slot: 'textwrap.dedent(P).strip()', run: both((s, d) => pyStrip(d(s))) },
    { lit: '"""\n   Hello there\n   """', slot: 'P.strip()', run: (s) => pyStrip(s) },
  ];
  const values = ['Plain', '\nNew first\n  two\nthree\n', '  lead and trail  ', '\n\u3000ideographic\n', '\n\x0c\n', 'a\n\tb\n \n',
    '\nQ "quote" and \\ back\n'];
  const problems = [];
  for (const c of cases) {
    const src = ['import anthropic, textwrap', 'c = anthropic.Anthropic()', `P = ${c.lit}`, 'def run():',
      `    c.messages.create(model="m", system=${c.slot}, messages=[])`, ''].join('\n');
    const dir = project(t, { 'app.py': src });
    const inv = await scanProject(dir);
    const seg = texts(inv).find((s) => s.editable);
    assert.ok(seg, `an editable text in ${c.slot}`);
    for (const value of values) {
      const problem = await saveAndCheck(dir, 'app.py', seg, value, (text) => c.run(pyEvalStrings(pyAssigned(text))), value);
      if (problem) problems.push(`${c.slot} <- ${JSON.stringify(value)}: ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
});

// ---------------------------------------------------------------------------------------------
// Part B: findings

// B1 (notes/edit-safety.md, finding 1). Google ADK fills an instruction in with
// google.adk.utils.instructions_utils.inject_session_state: re.sub(r'{+[^{}]*}+', ...) where a
// match whose inner text (braces stripped) is not a state name is kept as it is, braces and all,
// and a state name is replaced, braces and all. So {{ is not an escape: ADK sends "{{...}}" for
// JSON and looks up {{name}} as the state variable `name`. The catalog marks ADK instructions
// templateVars 'braces' (LangChain's f-string rules), so typed braces are doubled on Save.

/**
 * ADK's session-state injection (Python), ported from inject_session_state.
 * @param {string} template
 * @param {Record<string, string>} state
 * @returns {string}
 */
function adkInject(template, state) {
  return template.replace(/\{+[^{}]*\}+/g, (m) => {
    let name = m.replace(/^\{+/, '').replace(/\}+$/, '').trim();
    const optional = name.endsWith('?');
    if (optional) name = name.slice(0, -1);
    const valid = /^[A-Za-z_]\w*$/.test(name) || /^(app|user|temp):[A-Za-z_]\w*$/.test(name);
    if (!valid) return m;
    if (Object.prototype.hasOwnProperty.call(state, name)) return String(state[name]);
    if (optional) return '';
    throw new Error(`Context variable not found: \`${name}\`.`);
  });
}

test('B1. Google ADK instruction: typed braces must reach the model as typed (ADK does not unescape {{ }})', async (t) => {
  const src = 'from google.adk.agents import LlmAgent\nagent = LlmAgent(name="a", model="gemini-2.5-flash", instruction="Greet {user_name}. Be kind.")\n';
  const dir = project(t, { 'agent.py': src });
  const seg = editableSegment(await scanProject(dir), 'Greet ');
  const typed = "Reply as JSON {'greeting': 'hi'} to ";
  const res = await save(dir, 'agent.py', [{ source: seg.source, newValue: typed }]);
  if (!res.ok) return; // a refusal is a fix
  const saved = fs.readFileSync(path.join(dir, 'agent.py'), 'utf8');
  const literal = /instruction="([^"\\]*)"/.exec(saved)[1]; // no escapes in this text
  assert.equal(adkInject(literal, { user_name: 'Ann' }), `${typed}Ann. Be kind.`, `saved source: ${literal}`);
});

// B2 (finding 2). LlamaIndex PromptTemplate.format() calls
// llama_index.core.prompts.utils.format_string, i.e. SafeFormatter:
// re.sub(r"\{([^{}]+)\}", replace_known_key_or_keep_match, template). It never turns {{ into {.

/**
 * LlamaIndex's SafeFormatter.format, ported.
 * @param {string} template
 * @param {Record<string, string>} vars
 * @returns {string}
 */
function llamaIndexFormat(template, vars) {
  return template.replace(/\{([^{}]+)\}/g, (m, key) => (Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : m));
}

test('B2. LlamaIndex PromptTemplate: typed braces must reach the model as typed (SafeFormatter does not unescape {{ }})', async (t) => {
  const src = 'from llama_index.core import PromptTemplate\ntmpl = PromptTemplate("Write about {topic}. Be brief.")\n';
  const dir = project(t, { 'tmpl.py': src });
  const seg = editableSegment(await scanProject(dir), 'Write about ');
  const typed = "Return {'ok': true} about ";
  const res = await save(dir, 'tmpl.py', [{ source: seg.source, newValue: typed }]);
  if (!res.ok) return;
  const saved = fs.readFileSync(path.join(dir, 'tmpl.py'), 'utf8');
  const literal = /PromptTemplate\("([^"\\]*)"\)/.exec(saved)[1];
  assert.equal(llamaIndexFormat(literal, { topic: 'cats' }), `${typed}cats. Be brief.`, `saved source: ${literal}`);
});

// B3 (finding 3). LangChain JS renders a mustache template with the `mustache` package: a tag
// opens at "{{" and closes at the next "}}", wherever the two braces came from. The JS analyzer
// checks each literal on its own, so a "{" typed at the end of one piece meets a "{" at the start
// of the next piece (or of a value filled in at runtime) and opens a tag.

/**
 * Mustache variable rendering as mustache.js tokenizes it ("{{" to the next "}}"), with
 * LangChain's escape turned off.
 * @param {string} template
 * @param {Record<string, string>} view
 * @returns {string}
 */
function mustacheRender(template, view) {
  let out = '';
  let i = 0;
  for (;;) {
    const open = template.indexOf('{{', i);
    if (open < 0) return out + template.slice(i);
    const close = template.indexOf('}}', open + 2);
    if (close < 0) throw new Error('Unclosed tag');
    const name = template.slice(open + 2, close).trim();
    out += template.slice(i, open) + (Object.prototype.hasOwnProperty.call(view, name) ? view[name] : '');
    i = close + 2;
  }
}

/**
 * The template string a saved `fromTemplate(<expr>, ...)` call builds, evaluated by Node.
 * @param {string} text
 * @param {Record<string, string>} scope
 * @returns {string}
 */
function fromTemplateArg(text, scope) {
  const sf = ts.createSourceFile('m.ts', text, ts.ScriptTarget.Latest, true);
  let arg = null;
  const visit = (n) => {
    if (ts.isCallExpression(n) && /fromTemplate$/.test(n.expression.getText(sf))) arg = n.arguments[0].getText(sf);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return vm.runInNewContext(`(${arg})`, scope);
}

test('B3a. LangChain JS mustache: a brace typed at the end of one literal must not open a tag with the next literal', async (t) => {
  const src = "import { PromptTemplate } from '@langchain/core/prompts';\n"
    + "const p = PromptTemplate.fromTemplate('Hello ' + '{world} {{name}}', { templateFormat: 'mustache' });\n";
  const dir = project(t, { 'm.ts': src });
  const seg = editableSegment(await scanProject(dir), 'Hello ');
  const res = await save(dir, 'm.ts', [{ source: seg.source, newValue: 'Hello {' }]);
  if (!res.ok) return;
  const template = fromTemplateArg(fs.readFileSync(path.join(dir, 'm.ts'), 'utf8'), {});
  assert.equal(mustacheRender(template, { name: 'N' }), 'Hello {{world} N', `template: ${template}`);
});

test('B3b. LangChain JS mustache: a brace typed next to a value filled in at runtime must not open a tag with it', async (t) => {
  const src = "import { PromptTemplate } from '@langchain/core/prompts';\n"
    + 'export function mk(x) {\n  return PromptTemplate.fromTemplate(`Hello ${x}{world} {{name}}`, { templateFormat: \'mustache\' });\n}\n';
  const dir = project(t, { 't.ts': src });
  const inv = await scanProject(dir);
  // fix-core: like the Python analyzer, a value filled in at runtime next to template braces
  // makes the whole template dynamic (the value could hold a brace), so there is nothing to edit
  if (!texts(inv).some((s) => s.value === 'Hello ' && s.editable)) return;
  const seg = editableSegment(inv, 'Hello ');
  const res = await save(dir, 't.ts', [{ source: seg.source, newValue: 'Hello {' }]);
  if (!res.ok) return;
  const template = fromTemplateArg(fs.readFileSync(path.join(dir, 't.ts'), 'utf8'), { x: '' }); // x may be empty
  assert.equal(mustacheRender(template, { name: 'N' }), 'Hello {{world} N', `template: ${template}`);
});

test('B3c. LangChain JS mustache: a tag split across two literals is not shown as plain, editable text', async (t) => {
  const src = "import { PromptTemplate } from '@langchain/core/prompts';\n"
    + "const p = PromptTemplate.fromTemplate('Hello {{' + 'name}}!', { templateFormat: 'mustache' });\n";
  const dir = project(t, { 'c.ts': src });
  const call = (await scanProject(dir)).calls[0];
  const segs = call.prompt.parts[0].segments;
  if (!segs.every((s) => s.type === 'text')) return; // read as a template (or dynamic): a fix
  const shown = segs.map((s) => s.value).join('');
  assert.equal(mustacheRender(shown, { name: 'N' }), shown, `shown as plain text: ${shown}`);
});

// B4 (finding 4). The editor groups segments into pieces by pieceKey (file, range, content range,
// transform names), which leaves out the edit context. One literal read twice under one transform
// can read differently at each place; every place of a piece then shows the first place's text.

test('B4. Editor: every place of a piece shows the text the program sends there', async (t) => {
  const src = 'import anthropic\nc = anthropic.Anthropic()\nA = "  hi  "\nc.messages.create(model="m", system=(A + "|" + A).strip(), messages=[])\n';
  const dir = project(t, { 'app.py': src });
  const inv = await scanProject(dir);
  const call = inv.calls[0];
  const shown = [];
  const runtime = [];
  for (const piece of ui.piecesOf(call).values()) {
    for (const place of piece.places) {
      shown.push(piece.value); // renderSegment shows piece.value at every place
      runtime.push(call.prompt.parts[place.part].segments[place.index].value);
    }
  }
  assert.deepEqual(shown, runtime);
});

// B5 (finding 5). SPEC 7.5: the temporary file never outlives the call. When the rename fails
// and the first delete is refused (an antivirus or indexer holding the new file, EBUSY on
// Windows), removeQuietly gives up and the temporary file stays in the project.

test('B5. A failed write whose first clean-up is refused leaves no temporary file', async (t) => {
  const src = 'import anthropic\nc = anthropic.Anthropic()\nc.messages.create(model="m", system="Hello.", messages=[])\n';
  const dir = project(t, { 'app.py': src });
  const seg = editableSegment(await scanProject(dir), 'Hello.');
  let refusedOnce = false;
  const io = {
    renameSync: () => { throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' }); },
    unlinkSync: (p) => {
      if (!refusedOnce) {
        refusedOnce = true;
        throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' });
      }
      return fs.unlinkSync(p);
    },
  };
  const res = await save(dir, 'app.py', [{ source: seg.source, newValue: 'Bye.' }], { io });
  assert.equal(res.ok, false);
  assert.equal(fs.readFileSync(path.join(dir, 'app.py'), 'utf8'), src, 'the file is as it was');
  assert.deepEqual(tempFiles(dir), [], 'no temporary file is left in the project');
});

// B6 (finding 6). SPEC 9: refused cases return CANNOT_ENCODE. A raw string can't escape NUL and
// CPython rejects source with a NUL byte; the raw encoder writes it anyway and only the
// re-parse stops it, as VERIFY_FAILED "the change would add a syntax error to the file".

test('B6. A NUL typed into a Python raw string is CANNOT_ENCODE', async (t) => {
  const src = 'import anthropic\nc = anthropic.Anthropic()\nc.messages.create(model="m", system=r"Hello", messages=[])\n';
  const dir = project(t, { 'app.py': src });
  const seg = editableSegment(await scanProject(dir), 'Hello');
  const res = await save(dir, 'app.py', [{ source: seg.source, newValue: 'He\0llo' }]);
  assert.equal(res.code, CODES.CANNOT_ENCODE, JSON.stringify(res));
  assert.equal(fs.readFileSync(path.join(dir, 'app.py'), 'utf8'), src);
});
