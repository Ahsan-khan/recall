'use strict';

/**
 * JS literal decoding and encoding (src/core/js/escapes.js, strings.js): every escape of SPEC 5
 * against what V8 itself gives, the template cooked/raw rules (CRLF to LF, \`, \$, \${), the
 * encoders' round trips, and the helpers core/edit.js uses (both argument orders).
 *
 * Literal-only test strings are evaluated with new Function to get V8's own reading; no project
 * code is ever run.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const esc = require('../../src/core/js/escapes');
const strings = require('../../src/core/js/strings');
const js = require('../../src/core/js');

const BS = '\\';
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

/**
 * V8's value of a sloppy-mode string literal with this content.
 * @param {string} content
 * @param {string} quote
 * @returns {string}
 */
function v8String(content, quote = "'") {
  // eslint-disable-next-line no-new-func
  return new Function(`return ${quote}${content}${quote};`)();
}

/**
 * V8's cooked (undefined when invalid) and raw strings of a one-chunk tagged template.
 * @param {string} content
 * @returns {{cooked: string|undefined, raw: string}}
 */
function v8Template(content) {
  // eslint-disable-next-line no-new-func
  return new Function('return ((s) => ({ cooked: s[0], raw: s.raw[0] }))`' + content + '`;')();
}

// ---------------------------------------------------------------------------------------------
// String literals

test('string escapes decode exactly as V8 reads them', () => {
  const cases = [
    'plain', 'a' + BS + 'nb', BS + 'r' + BS + 't' + BS + 'b' + BS + 'f' + BS + 'v', BS + '0', BS + "'" + BS + '"' + BS + BS,
    BS + 'x41' + BS + 'x7e', BS + 'u0041' + BS + 'u00e9', BS + 'u{1F600}' + BS + 'u{41}', BS + 'uD83D' + BS + 'uDE00',
    'line' + BS + '\ncontinued', 'crlf' + BS + '\r\ncontinued', 'cr' + BS + '\rcontinued', 'ls' + BS + LS + 'x', 'ps' + BS + PS + 'x',
    BS + 'q' + BS + 'k' + BS + 'z', 'raw ' + LS + ' and ' + PS, 'emoji 😀 中文 é', BS + '😀',
  ];
  for (const c of cases) {
    const d = esc.decodeStringContent(c);
    assert.equal(d.error, null, c);
    assert.equal(d.legacyOctal, false, c);
    assert.equal(d.value, v8String(c), JSON.stringify(c));
    assert.equal(d.value, v8String(c, '"'), JSON.stringify(c));
  }
});

test('legacy octal and \\8 \\9 decode as sloppy JavaScript does and are flagged', () => {
  for (const c of [BS + '101', BS + '01', BS + '8', BS + '9', BS + '08', BS + '377', BS + '400', BS + '7' + '7' + '7', 'a' + BS + '1b']) {
    const d = esc.decodeStringContent(c);
    assert.equal(d.legacyOctal, true, c);
    assert.equal(d.value, v8String(c), JSON.stringify(c));
  }
  assert.equal(esc.decodeStringContent(BS + '0').legacyOctal, false, '\\0 alone is not legacy');
  assert.equal(esc.decodeStringContent(BS + '0a').legacyOctal, false);
});

test('malformed string escapes are errors, not guesses', () => {
  for (const c of [BS + 'x4', BS + 'xZZ', BS + 'u004', BS + 'u{}', BS + 'u{110000}', BS + 'u{12', 'end' + BS]) {
    assert.ok(esc.decodeStringContent(c).error, c);
  }
});

test('the decode map points each value unit at its source, and isBoundary refuses splits inside one escape', () => {
  const d = esc.decodeStringContent('a' + BS + 'nb' + BS + 'u{1F600}c');
  assert.equal(d.value, 'a\nb😀c');
  assert.deepEqual(d.map, [0, 1, 3, 4, 4, 13, 14]);
  assert.equal(esc.isBoundary(d, 1), true);
  assert.equal(esc.isBoundary(d, 2), true);
  assert.equal(esc.isBoundary(d, 4), false, 'between the two halves of one escape');
  assert.equal(esc.isBoundary(d, 5), true);
  const pair = esc.decodeStringContent('😀');
  assert.equal(esc.isBoundary(pair, 1), false, 'inside a surrogate pair');
});

// ---------------------------------------------------------------------------------------------
// Templates

test('template chunks: cooked and raw values match V8, CRLF and CR become LF', () => {
  const cases = [
    'plain', 'a' + BS + 'nb', 'tick ' + BS + '` dollar ' + BS + '$ open ' + BS + '${x} brace ' + BS + '{', 'real\nnewline',
    'win\r\nline', 'old\rmac', 'cont' + BS + '\nx', 'cont' + BS + '\r\nx', BS + 'u{1F600}' + BS + 'x41', '$ alone and { alone',
    BS + '0', 'emoji 😀 中文', LS + PS, BS + '\r\n',
  ];
  for (const c of cases) {
    const v = v8Template(c);
    const cooked = esc.decodeTemplateCooked(c);
    assert.equal(cooked.invalid, null, c);
    assert.equal(cooked.value, v.cooked, JSON.stringify(c));
    assert.equal(esc.decodeTemplateRaw(c).value, v.raw, JSON.stringify(c));
  }
});

test('a NotEscapeSequence leaves the cooked value undefined (marked invalid); raw stays readable', () => {
  for (const c of [BS + '1', BS + '01', BS + 'x4', BS + 'u{', BS + 'u00', BS + '8', BS + '0' + '1']) {
    const v = v8Template(c);
    assert.equal(v.cooked, undefined, c);
    assert.ok(esc.decodeTemplateCooked(c).invalid, c);
    assert.equal(esc.decodeTemplateRaw(c).value, v.raw, c);
  }
});

test('differential: random template chunks decode like V8', () => {
  const tokens = ['a', ' ', '\n', '\r\n', '\r', BS + 'n', BS + 't', BS + BS, BS + '`', BS + '$', BS + '{', '$', '{', '}', BS + 'u0041',
    BS + 'x41', BS + 'u{1F600}', BS + '0', 'é', '😀', '中', BS + '\n', BS + '\r\n', BS + 'q', BS + 'v', LS];
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let it = 0; it < 2000; it++) {
    let c = '';
    const n = Math.floor(rand() * 8);
    for (let i = 0; i < n; i++) c += tokens[Math.floor(rand() * tokens.length)];
    if (/(^|[^\\])(\\\\)*\$\{/.test(c) || c.endsWith('$')) continue;
    const v = v8Template(c);
    assert.equal(esc.decodeTemplateCooked(c).value, v.cooked, JSON.stringify(c));
    assert.equal(esc.decodeTemplateRaw(c).value, v.raw, JSON.stringify(c));
  }
});

// ---------------------------------------------------------------------------------------------
// Encoders

const TRICKY = [
  '', 'plain', "it's", 'say "hi"', 'back' + BS + 'slash', BS, 'two\nlines', 'cr\rhere', 'tab\there', 'nul' + String.fromCharCode(0) + 'x',
  'bell' + String.fromCharCode(7), 'ls' + LS + 'ps' + PS, 'emoji 😀 and 中文', 'tick ` here', 'dollar ${x} here', 'end$', '{braces}',
  BS + 'n literal', String.fromCharCode(0xd83d) + ' lone high', 'lone low ' + String.fromCharCode(0xde00), 'é' + String.fromCharCode(0x301),
  String.fromCharCode(0x7f) + ' del', String.fromCharCode(0x0b) + String.fromCharCode(0x0c) + String.fromCharCode(0x08),
];

test('encodeStringContent: every value comes back exactly from both quote styles', () => {
  for (const value of TRICKY) {
    for (const quote of ["'", '"']) {
      const content = esc.encodeStringContent(value, quote);
      assert.ok(!/[\n\r]/.test(content), 'no raw line breaks in a string literal');
      assert.equal(v8String(content, quote), value, JSON.stringify([value, quote]));
      assert.equal(esc.decodeStringContent(content).value, value);
    }
  }
});

test('encodeTemplateContent: every value comes back exactly as the cooked text, with LF or CRLF newlines', () => {
  for (const value of TRICKY) {
    for (const newline of ['\n', '\r\n']) {
      const content = esc.encodeTemplateContent(value, newline);
      if (newline === '\r\n') assert.ok(!/(^|[^\r])\n/.test(content), 'every LF written as CRLF');
      assert.equal(v8Template(content).cooked, value, JSON.stringify([value, newline]));
      assert.equal(esc.decodeTemplateCooked(content).value, value);
    }
  }
});

test('encodeRawTemplateContent: exact when String.raw can hold the value, refused otherwise', () => {
  const ok = ['plain', 'C:' + BS + 'Users' + BS + 'me', BS + 'd+' + BS + '.' + BS + 'w', 'two\nlines', 'tick ' + BS + '` kept', BS + '${x}', '😀 中文'];
  for (const value of ok) {
    const r = esc.encodeRawTemplateContent(value, '\n');
    assert.equal(r.ok, true, value);
    assert.equal(v8Template(r.content).raw, value);
  }
  const refused = ['tick ` alone', 'open ${x}', 'ends with ' + BS, 'cr\rhere', String.fromCharCode(0xd83d)];
  for (const value of refused) assert.equal(esc.encodeRawTemplateContent(value, '\n').ok, false, JSON.stringify(value));
  const crlf = esc.encodeRawTemplateContent('a\nb', '\r\n');
  assert.equal(crlf.content, 'a\r\nb');
  assert.equal(v8Template(crlf.content).raw, 'a\nb', 'raw normalises CRLF too');
});

// ---------------------------------------------------------------------------------------------
// Tokens and the helpers for core/edit.js

/**
 * Parses text and returns the first token of each kind the visitor meets.
 * @param {string} text
 * @param {string} [file]
 * @returns {object[]} [{ kind, range }]
 */
function tokens(text, file = 'x.ts') {
  const sf = js.parseJs(text, file);
  const ts = require('typescript');
  const out = [];
  const visit = (n) => {
    const r = strings.tokenContentRange(n, sf);
    if (r) out.push({ node: n, range: r, content: text.slice(r.start, r.end) });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { sf, list: out };
}

test('tokenContentRange: the exact text between the delimiters of every literal and chunk', () => {
  const text = "const a = 'single'; const b = \"double\"; const c = `whole`; const d = `head ${1} middle ${2} tail`;";
  const { list } = tokens(text);
  assert.deepEqual(list.map((t) => [t.range.chunk, t.range.quote, t.content]), [
    ['whole', "'", 'single'], ['whole', '"', 'double'], ['whole', '`', 'whole'],
    ['head', '`', 'head '], ['middle', '`', ' middle '], ['tail', '`', ' tail'],
  ]);
});

test('findLiteralAt: UTF-16 form and file-byte form (BOM, emoji, CJK before the literal)', () => {
  const text = "const e = '😀中'; const s = `x ${y} 你好 tail`;";
  const sf = js.parseJs(text, 'f.ts');
  const at = text.indexOf('你好');
  const u = js.findLiteralAt(sf, at, at + 2);
  assert.equal(u.chunk, 'tail');
  assert.equal(u.kind, 'template-chunk');
  assert.equal(text.slice(u.contentStart, u.contentEnd), ' 你好 tail');
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
  const b0 = 3 + Buffer.byteLength(text.slice(0, at), 'utf8');
  const b = js.findLiteralAt(sf, text, b0, b0 + Buffer.byteLength('你好', 'utf8'), true);
  assert.equal(b.start, at);
  assert.equal(b.end, at + 2);
  assert.equal(bytes.subarray(b.contentStartByte, b.contentEndByte).toString('utf8'), ' 你好 tail');
  assert.equal(js.findLiteralAt(sf, text, 5, 6, true), null, 'not inside a literal');
  assert.equal(js.findLiteralAt(sf, text, 1, 2, true), null, 'inside the BOM');
});

test('decodeLiteral and encodeContent take (content, literal) or (literal, content)', () => {
  const literal = { lang: 'js', kind: 'string', prefix: '', quote: "'", transforms: [], newline: '\n', js: { base: 'string', chunk: 'whole', steps: [] } };
  assert.deepEqual(js.decodeLiteral('a' + BS + 'nb', literal), { ok: true, value: 'a\nb' });
  assert.deepEqual(js.decodeLiteral(literal, 'a' + BS + 'nb'), { ok: true, value: 'a\nb' });
  assert.deepEqual(js.encodeContent("it's\n", literal), { ok: true, content: 'it' + BS + "'s" + BS + 'n' });
  assert.deepEqual(js.encodeContent(literal, "it's\n"), { ok: true, content: 'it' + BS + "'s" + BS + 'n' });
  const raw = { ...literal, kind: 'template-chunk', quote: '`', js: { base: 'raw', chunk: 'whole', steps: [] } };
  const refused = js.encodeContent('a ` b', raw);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'CANNOT_ENCODE');
  assert.equal(refused.reason, refused.message);
  const file = { lang: 'js', kind: 'file', quote: '', transforms: [], newline: '\n', js: { base: 'file' } };
  assert.deepEqual(js.decodeLiteral('whole file\n', file), { ok: true, value: 'whole file\n' });
});

test('a trimmed literal keeps its edges: an edit that adds edge whitespace cannot be encoded', () => {
  const literal = { kind: 'string', quote: "'", newline: '\n', transforms: ['trim'], js: { base: 'string', chunk: 'whole', sub: true, steps: [{ t: 'trim', side: 'both' }] } };
  assert.deepEqual(js.encodeContent('Hi there', literal), { ok: true, content: 'Hi there' });
  assert.equal(js.encodeContent(' leading', literal).ok, false);
});

test('LangChain f-string text: braces are doubled on write and a lone brace never decodes', () => {
  const literal = { kind: 'string', quote: "'", newline: '\n', transforms: ['template-vars'], js: { base: 'string', chunk: 'whole', sub: true, steps: [{ t: 'vars', format: 'f-string' }] } };
  assert.deepEqual(js.encodeContent('use {json}', literal), { ok: true, content: 'use {{json}}' });
  assert.deepEqual(js.decodeLiteral('use {{json}}', literal), { ok: true, value: 'use {json}' });
  assert.equal(js.decodeLiteral('a { b', literal).ok, false);
  const mustache = { ...literal, js: { ...literal.js, steps: [{ t: 'vars', format: 'mustache' }] } };
  assert.equal(js.encodeContent('a {{b}}', mustache).ok, false, 'text cannot hold a mustache variable');
});

test('literalValue re-reads an edited literal (object form and handle form) and refuses changed shapes', () => {
  const text = "const a = 'old text'; const b = `x ${y} tail`;";
  const sf = js.parseJs(text, 'f.ts');
  const tok = js.findLiteralAt(sf, text.indexOf('old'), text.indexOf('old'));
  const literal = {
    lang: 'js', kind: 'string', prefix: '', quote: "'", transforms: [], newline: '\n',
    contentStart: tok.contentStartByte, contentEnd: tok.contentEndByte, js: { base: 'string', chunk: 'whole', steps: [] },
  };
  const enc = js.encodeContent('new "text" 😀', literal);
  const edited = text.slice(0, tok.contentStart) + enc.content + text.slice(tok.contentEnd);
  const newLiteral = { ...literal, contentEnd: literal.contentStart + Buffer.byteLength(enc.content, 'utf8') };
  assert.deepEqual(js.literalValue({ text: edited, fileName: 'f.ts', literal: newLiteral }), { ok: true, value: 'new "text" 😀', editable: true });
  const sf2 = js.parseJs(edited, 'f.ts');
  const handle = js.findLiteralAt(sf2, edited, newLiteral.contentStart, newLiteral.contentEnd);
  assert.equal(js.literalValue(handle, edited, newLiteral).value, 'new "text" 😀');
  const moved = js.literalValue({ text: edited, fileName: 'f.ts', literal: { ...newLiteral, contentStart: newLiteral.contentStart + 1 } });
  assert.equal(moved.ok, false);
  assert.match(moved.reason, /boundaries moved/);
  const inside = js.literalValue({ text: edited, fileName: 'f.ts', literal: { ...newLiteral, contentEnd: newLiteral.contentEnd - 1 } });
  assert.match(inside.reason, /inside a character/, 'an offset inside the emoji is refused');
  const kind = js.literalValue({ text: text.replace("'old text'", '"old text"'), fileName: 'f.ts', literal });
  assert.match(kind.reason, /changed kind/);
  const tailTok = js.findLiteralAt(sf, text.indexOf('tail'), text.indexOf('tail'));
  const tailLit = { kind: 'template-chunk', quote: '`', newline: '\n', transforms: [], contentStart: tailTok.contentStartByte, contentEnd: tailTok.contentEndByte, js: { base: 'cooked', chunk: 'head', steps: [] } };
  assert.match(js.literalValue({ text, fileName: 'f.ts', literal: tailLit }).reason, /changed shape/);
});
