'use strict';

// Python literal decoding and encoding (src/core/python/strings.js, literals.js): every escape,
// prefix, quote kind, CRLF rule, raw-string rule, f-string chunk and doubled brace, checked
// against values CPython 3.12.15 produced for the same literals (table below).

const test = require('node:test');
const assert = require('node:assert/strict');

const { prefixFlags, decodeContent, contentProblem, encodeStringContent, decodeLiteral, encodeContent } = require('../../src/core/python/strings');
const { readString, decodePiece, fieldText } = require('../../src/core/python/literals');
const { parsePython } = require('../../src/core/python/parse');
const { lookupUnicodeName } = require('../../src/core/python/unicode-names');
const { stripFieldSuffix } = require('../../src/core/python/util');

const B = '\\';

/** Decodes plain (non-raw, non-f) literal content. */
function dec(content, opts) {
  const r = decodeContent(content, opts);
  if (!r.ok) return { error: r.reason };
  return r.holes.length ? { value: r.value, holes: r.holes.map((h) => h.name) } : r.value;
}

// [literal source, value]: value is the str, a list of f-string parts (strings and {expr}),
// '<bytes>' for a bytes literal, or null when CPython 3.12 rejects the literal.
const CPYTHON_312 = [
  ["''",""],
  ["\"\"",""],
  ["'abc'","abc"],
  ["\"abc\"","abc"],
  ["'a\"b'","a\"b"],
  ["\"a\\\"b\"","a\"b"],
  ["'it\\'s'","it's"],
  ["\"it's\"","it's"],
  ["''''''",""],
  ["\"\"\"\"\"\"",""],
  ["'x\\\\y'","x\\y"],
  ["'x\\'y'","x'y"],
  ["'x\\\"y'","x\"y"],
  ["'x\\ay'","x\u0007y"],
  ["'x\\by'","x\by"],
  ["'x\\fy'","x\fy"],
  ["'x\\ny'","x\ny"],
  ["'x\\ry'","x\ry"],
  ["'x\\ty'","x\ty"],
  ["'x\\vy'","x\u000by"],
  ["'[\\0]'","[\u0000]"],
  ["'[\\7]'","[\u0007]"],
  ["'[\\00]'","[\u0000]"],
  ["'[\\101]'","[A]"],
  ["'[\\1010]'","[A0]"],
  ["'[\\777]'","[ǿ]"],
  ["'[\\400]'","[Ā]"],
  ["'[\\377]'","[ÿ]"],
  ["'[\\8]'","[\\8]"],
  ["'[\\9]'","[\\9]"],
  ["'[\\08]'","[\u00008]"],
  ["'[\\18]'","[\u00018]"],
  ["'[\\0000]'","[\u00000]"],
  ["'[\\x41]'","[A]"],
  ["'[\\xff]'","[ÿ]"],
  ["'[\\xFF]'","[ÿ]"],
  ["'[\\x4]'",null],
  ["'[\\x4g]'",null],
  ["'[\\u00e9]'","[é]"],
  ["'[\\u00E9]'","[é]"],
  ["'[\\uD83D]'","[\ud83d]"],
  ["'[\\udc00]'","[\udc00]"],
  ["'[\\u12]'",null],
  ["'[\\U0001F600]'","[😀]"],
  ["'[\\U00000041]'","[A]"],
  ["'[\\U00110000]'",null],
  ["'[\\U0010FFFF]'","[􏿿]"],
  ["'[\\N{EM DASH}]'","[—]"],
  ["'[\\N{em dash}]'","[—]"],
  ["'[\\N{LATIN SMALL LETTER E WITH ACUTE}]'","[é]"],
  ["'[\\N{NBSP}]'","[ ]"],
  ["'[\\N{NO-BREAK SPACE}]'","[ ]"],
  ["'[\\N{BULLET}]'","[•]"],
  ["'[\\N{GRINNING FACE}]'","[😀]"],
  ["'[\\N{NOT A NAME}]'",null],
  ["'[\\N{}]'",null],
  ["'[\\N{LINE FEED}]'","[\n]"],
  ["'[\\N{LF}]'","[\n]"],
  ["'[\\N{zero width space}]'","[​]"],
  ["'[\\N{ZWSP}]'","[​]"],
  ["'[\\q]'","[\\q]"],
  ["'[\\{]'","[\\{]"],
  ["'[\\}]'","[\\}]"],
  ["'[\\ ]'","[\\ ]"],
  ["'[\\é]'","[\\é]"],
  ["'[\\😀]'","[\\😀]"],
  ["'[\\z]'","[\\z]"],
  ["'[\\Q]'","[\\Q]"],
  ["'[\\c]'","[\\c]"],
  ["'[\\d]'","[\\d]"],
  ["'[\\e]'","[\\e]"],
  ["'[\\g]'","[\\g]"],
  ["'[\\X]'","[\\X]"],
  ["'a\\\nb'","ab"],
  ["'a\\\r\nb'","ab"],
  ["'a\\\rb'","ab"],
  ["'''a\nb'''","a\nb"],
  ["'''a\r\nb'''","a\nb"],
  ["'''a\rb'''","a\nb"],
  ["\"\"\"a\\\nb\"\"\"","ab"],
  ["\"\"\"a\\\r\nb\"\"\"","ab"],
  ["\"\"\"\\\n    hi\n\"\"\"","    hi\n"],
  ["r'a\\nb'","a\\nb"],
  ["r'\\''","\\'"],
  ["r\"\\\"\"","\\\""],
  ["r'\\\\'","\\\\"],
  ["r'a\\\nb'","a\\\nb"],
  ["r'a\\\r\nb'","a\\\nb"],
  ["R'x'","x"],
  ["rb'x'","<bytes>"],
  ["br'x'","<bytes>"],
  ["Rb'x'","<bytes>"],
  ["b'x'","<bytes>"],
  ["u'x'","x"],
  ["U'x'","x"],
  ["r'\\N{EM DASH}'","\\N{EM DASH}"],
  ["r'\\x41'","\\x41"],
  ["r\"\"\"a\\\"\"\"b\"\"\"","a\\\"\"\"b"],
  ["r\"\"\"a\r\nb\"\"\"","a\nb"],
  ["'''a'b''c'''","a'b''c"],
  ["\"\"\"a\"b\"\"c\"\"\"","a\"b\"\"c"],
  ["\"\"\"a\\\"\"\"\"","a\""],
  ["\"\"\"a\\\"\\\"\\\"\"\"\"","a\"\"\""],
  ["\"\"\"\"\"\\\"\"\"\"","\"\"\""],
  ["\"\"\"\\\"\"\"\"\"\"","\""],
  ["f'{x}'",[{"expr":"x"}]],
  ["f'a{x}b'",["a",{"expr":"x"},"b"]],
  ["f'{{'",["{"]],
  ["f'}}'",["}"]],
  ["f'{{x}}'",["{x}"]],
  ["f'a{x!r}b'",["a",{"expr":"x"},"b"]],
  ["f'{x:>10}'",[{"expr":"x"}]],
  ["f'{x=}'",["x=",{"expr":"x"}]],
  ["f'{x = }'",["x = ",{"expr":"x"}]],
  ["f'\\{x}'",["\\",{"expr":"x"}]],
  ["f'\\{{x}}'",["\\{x}"]],
  ["f'\\N{EM DASH}{x}'",["—",{"expr":"x"}]],
  ["f'{x}\\n'",[{"expr":"x"},"\n"]],
  ["f'a\\{{b'",["a\\{b"]],
  ["rf'\\{x}'",["\\",{"expr":"x"}]],
  ["rf'\\N{x}'",["\\N",{"expr":"x"}]],
  ["rf'\\n{x}'",["\\n",{"expr":"x"}]],
  ["fr'{{\\x}}'",["{\\x}"]],
  ["Rf'{x}'",[{"expr":"x"}]],
  ["fR'{x}'",[{"expr":"x"}]],
  ["F'{x}'",[{"expr":"x"}]],
  ["FR'{x}'",[{"expr":"x"}]],
  ["f'{\"a\"}'",[{"expr":"\"a\""}]],
  ["f\"{d[\"key\"]}\"",[{"expr":"d[\"key\"]"}]],
  ["f'{x:{w}.{p}}'",[{"expr":"x"}]],
  ["f'{x!r:^{w}}'",[{"expr":"x"}]],
  ["f'''{x}\n'''",[{"expr":"x"},"\n"]],
  ["f\"{f\"{n}\"}\"",[{"expr":"f\"{n}\""}]],
  ["f\"{\"\\n\".join(a)}\"",[{"expr":"\"\\n\".join(a)"}]],
  ["f\"\"\"a\r\n{x}\r\nb\"\"\"",["a\n",{"expr":"x"},"\nb"]],
  ["f\"\"\"{x}\\\ny\"\"\"",[{"expr":"x"},"y"]],
  ["f\"\"\"a{\nx\n}b\"\"\"",["a",{"expr":"x"},"b"]],
  ["f'{{}}'",["{}"]],
  ["f'{x}{y}'",[{"expr":"x"},{"expr":"y"}]],
  ["f'{x}\\\\'",[{"expr":"x"},"\\"]],
  ["'😀 é 中文'","😀 é 中文"],
  ["'😀\\n'","😀\n"],
  ["f'😀{x}é'",["😀",{"expr":"x"},"é"]],
  ["\"a\\r\\nb\"","a\r\nb"],
  ["\"\"\"a\r\nb\"\"\"","a\nb"],
  ["\"\"\"a\rb\"\"\"","a\nb"],
  ["\"x\\\r\ny\"","xy"],
  ["f\"{x}\\\r\ny\"",[{"expr":"x"},"y"]],
  ["f\"\"\"a\r\n{x}\r\nb\"\"\"",["a\n",{"expr":"x"},"\nb"]],
  ["\"😀\\U0001F600\\ud83d\"","😀😀\ud83d"],
  ["\"\\N{LATIN SMALL LETTER E WITH ACUTE}\\N{latin small letter e with acute}\"","éé"],
  ["r\"\\N{x}\"","\\N{x}"],
  ["\"\\1234\"","S4"],
  ["\"\\0\"","\u0000"],
  ["\"\\00\"","\u0000"],
  ["f\"{x!r}{y:>{w}}{z=}\"",[{"expr":"x"},{"expr":"y"},"z=",{"expr":"z"}]],
  ["rb\"\\x\"","<bytes>"],
  ["t\"{x}\"",null],
  ["u\"\\t\"","\t"],
  ["F\"{{{x}}}\"",["{",{"expr":"x"},"}"]]
];

test('prefixFlags reads every prefix in any letter case', () => {
  assert.deepEqual(prefixFlags(''), { raw: false, f: false, t: false, bytes: false, u: false });
  assert.deepEqual(prefixFlags('Rb'), { raw: true, f: false, t: false, bytes: true, u: false });
  assert.deepEqual(prefixFlags('fR'), { raw: true, f: true, t: false, bytes: false, u: false });
  assert.deepEqual(prefixFlags('U'), { raw: false, f: false, t: false, bytes: false, u: true });
  assert.deepEqual(prefixFlags('t'), { raw: false, f: false, t: true, bytes: false, u: false });
});

test('simple escapes decode as CPython does', () => {
  assert.equal(dec('a' + B + B + 'b'), 'a' + B + 'b');
  assert.equal(dec(B + "'" + B + '"'), '\'"');
  assert.equal(dec(B + 'a' + B + 'b' + B + 'f' + B + 'n' + B + 'r' + B + 't' + B + 'v'), '\x07\b\f\n\r\t\v');
});

test('octal escapes take 1 to 3 digits, up to \\777', () => {
  assert.equal(dec(B + '0'), '\0');
  assert.equal(dec(B + '101'), 'A');
  assert.equal(dec(B + '1010'), 'A0');
  assert.equal(dec(B + '777'), 'ǿ');
  assert.equal(dec(B + '8'), B + '8'); // not an octal digit: an unknown escape
  assert.equal(dec(B + '08'), '\x008');
});

test('hex and unicode escapes, and their errors', () => {
  assert.equal(dec(B + 'x41' + B + 'xff' + B + 'xFF'), 'Aÿÿ');
  assert.equal(dec(B + 'u00e9' + B + 'U0001F600'), 'é😀');
  assert.equal(dec(B + 'ud83d'), '\ud83d'); // a lone surrogate stays a lone surrogate
  assert.deepEqual(dec(B + 'x4'), { error: 'a truncated \\x escape' });
  assert.deepEqual(dec(B + 'u12'), { error: 'a truncated \\u escape' });
  assert.deepEqual(dec(B + 'U00110000'), { error: 'an escape above U+10FFFF' });
});

test('named escapes: known names (any case, aliases) resolve, unknown ones are holes', () => {
  assert.equal(dec(B + 'N{EM DASH}'), '—');
  assert.equal(dec(B + 'N{em dash}'), '—');
  assert.equal(dec(B + 'N{NBSP}'), ' ');
  assert.equal(lookupUnicodeName('GRINNING FACE'), '😀');
  assert.equal(lookupUnicodeName('NOT A REAL NAME'), null);
  assert.deepEqual(dec('a' + B + 'N{SOME UNLISTED NAME}b'), { value: 'ab', holes: ['SOME UNLISTED NAME'] });
  assert.deepEqual(dec(B + 'N{}'), { error: 'a malformed \\N escape' });
  assert.deepEqual(dec(B + 'Nx'), { error: 'a malformed \\N escape' });
});

test('unknown escapes keep the backslash', () => {
  for (const c of ['q', '{', '}', ' ', 'é', '😀', 'z']) assert.equal(dec(B + c), B + c);
});

test('backslash-newline is removed (LF, CRLF and CR)', () => {
  assert.equal(dec('a' + B + '\nb'), 'ab');
  assert.equal(dec('a' + B + '\r\nb'), 'ab');
  assert.equal(dec('a' + B + '\rb'), 'ab');
});

test('CRLF and a lone CR in the source become LF', () => {
  assert.equal(dec('a\r\nb\rc\nd'), 'a\nb\nc\nd');
  assert.equal(dec('a\r\nb', { raw: true }), 'a\nb');
});

test('raw strings keep every backslash, including before quotes and newlines', () => {
  assert.equal(dec('C:' + B + 'new' + B + 't', { raw: true }), 'C:' + B + 'new' + B + 't');
  assert.equal(dec(B + '"' + B + "'", { raw: true }), B + '"' + B + "'");
  assert.equal(dec('a' + B + '\nb', { raw: true }), 'a' + B + '\nb');
  assert.equal(dec(B + 'N{EM DASH}', { raw: true }), B + 'N{EM DASH}');
});

test('f-string text: doubled braces decode to one, a single brace is refused', () => {
  assert.equal(dec('a{{b}}c', { fstring: true }), 'a{b}c');
  assert.equal(dec('{{}}', { fstring: true }), '{}');
  assert.deepEqual(dec('a{b', { fstring: true }), { error: 'a single brace inside f-string text' });
  assert.equal(dec(B + 'N{EM DASH}', { fstring: true }), '—'); // the braces of \N{} are not fields
  assert.equal(dec('a{{' + B + 'n', { fstring: true, raw: true }), 'a{' + B + 'n');
});

test('every decoded character maps back to the source it came from', () => {
  const r = decodeContent('a' + B + 'n😀' + B + 'x41\r\nb');
  assert.equal(r.value, 'a\n😀A\nb');
  assert.deepEqual([...r.starts], [0, 1, 3, 3, 5, 9, 11]);
  assert.deepEqual([...r.ends], [1, 3, 5, 5, 9, 11, 12]);
});

/** Decodes a literal the analyzer's way: parse with tree-sitter, read the string node, decode pieces. */
async function analyzerValue(src) {
  const text = 'x = ' + src + '\n';
  const tree = await parsePython(text);
  try {
    const node = tree.rootNode.namedChildren[0].namedChildren[0].childForFieldName('right');
    if (node && node.type === 'concatenated_string') return concatValue(node, text);
    if (!node || node.type !== 'string') return { other: node ? node.type : 'none' };
    const rs = readString(node, text);
    if (!rs.ok) return { error: rs.reason };
    if (rs.info.flags.bytes) return { value: '<bytes>' };
    if (rs.info.flags.t) return { tstring: true };
    const parts = [];
    for (const p of rs.info.pieces) {
      if (p.kind === 'field') { parts.push({ expr: fieldText(p.node, text) }); continue; }
      const d = decodePiece(text, rs.info, p.start, p.end);
      if (!d.ok) return { error: d.reason };
      if (d.holes.length) return { holes: true };
      parts.push(d.value);
    }
    if (!rs.info.flags.f) return { value: parts.join('') };
    return { parts };
  } finally {
    tree.delete();
  }
}

/** Implicit concatenation of plain strings: the pieces joined. */
function concatValue(node, text) {
  let value = '';
  for (const s of node.namedChildren) {
    const rs = readString(s, text);
    if (!rs.ok || rs.info.flags.f || rs.info.flags.bytes) return { other: 'concatenated_string' };
    for (const p of rs.info.pieces) {
      const d = decodePiece(text, rs.info, p.start, p.end);
      if (!d.ok) return { error: d.reason };
      value += d.value;
    }
  }
  return { value };
}

/** CPython splits an f"{x=}" field into the text "x=" and {x}; the analyzer keeps "{x=}". */
function cpythonParts(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const next = parts[i + 1];
    if (typeof p === 'string' && next && typeof next === 'object' && /=\s*$/.test(p) && p.replace(/\s*=\s*$/, '').trim().endsWith(next.expr.trim())) {
      const head = p.slice(0, p.lastIndexOf(next.expr.trim()));
      if (head) out.push(head);
      out.push({ debug: next.expr.trim() });
      i++;
      continue;
    }
    if (typeof p === 'string' && p === '') continue;
    out.push(p);
  }
  return out;
}

function ourParts(parts) {
  const out = [];
  for (const p of parts) {
    if (typeof p === 'string') {
      if (!p) continue;
      if (out.length && typeof out[out.length - 1] === 'string') out[out.length - 1] += p;
      else out.push(p);
      continue;
    }
    const m = /^\s*(.*?)\s*=\s*(![rsa])?(:.*)?$/s.exec(p.expr);
    if (m && !/[=!<>]=/.test(p.expr) && !p.expr.includes('==')) out.push({ debug: m[1] });
    else out.push({ expr: stripFieldSuffix(p.expr) });
  }
  return out;
}

test('decoding matches CPython 3.12 on ' + CPYTHON_312.length + ' literals', async () => {
  let checked = 0;
  for (const [src, want] of CPYTHON_312) {
    const got = await analyzerValue(src);
    if (want === null) {
      // CPython rejects it: the analyzer must not show a value (an error, a hole, or a t-string)
      assert.ok(got.error || got.holes || got.tstring || got.other, 'expected no value for ' + JSON.stringify(src) + ', got ' + JSON.stringify(got));
      continue;
    }
    if (typeof want === 'string') {
      assert.equal(got.value, want, 'value of ' + JSON.stringify(src));
    } else {
      assert.ok(got.parts, 'parts of ' + JSON.stringify(src) + ': ' + JSON.stringify(got));
      const w = cpythonParts(want).map((p) => (typeof p === 'object' && p.expr !== undefined ? { expr: p.expr.trim() } : p));
      const g = ourParts(got.parts).map((p) => (typeof p === 'object' && p.expr !== undefined ? { expr: p.expr.trim() } : p));
      assert.deepEqual(g, w.reduce((acc, p) => {
        if (typeof p === 'string' && acc.length && typeof acc[acc.length - 1] === 'string') acc[acc.length - 1] += p;
        else acc.push(p);
        return acc;
      }, []), 'parts of ' + JSON.stringify(src));
    }
    checked++;
  }
  assert.ok(checked > 120);
});

// ---------------------------------------------------------------------------------------------
// Encoding (SPEC 7)

const QUOTES = ['"', "'", '"""', "'''"];
const TRICKY = [
  '', 'plain', 'it\'s "quoted"', 'back' + B + 'slash', 'ends' + B, 'new\nline', '\n\ntwo\n', 'tab\there',
  'braces {x} {{y}}', '😀 中文 é', '"', "'", '"""', "'''", 'a""', "a''", 'cr\rhere', ' ', '\0nul', '﻿bom', '\ud83d lone',
];

test('cooked strings: every quote kind holds every value exactly', () => {
  for (const quote of QUOTES) {
    for (const prefix of ['', 'u', 'U', 'f', 'F']) {
      for (const value of TRICKY) {
        for (const atEnd of [true, false]) {
          const lit = { prefix, quote, newline: '\n', atEnd };
          const r = encodeStringContent(value, lit);
          assert.ok(r.ok, `${prefix}${quote} ${JSON.stringify(value)}: ${r.reason}`);
          const f = prefixFlags(prefix).f;
          assert.equal(contentProblem(r.content, { quote, raw: false, fstring: f, atEnd }), null);
          assert.equal(dec(r.content, { fstring: f }), value);
        }
      }
    }
  }
});

test('one-line strings escape line breaks; triple-quoted ones write the file newline', () => {
  assert.equal(encodeStringContent('a\nb', { prefix: '', quote: '"', newline: '\n' }).content, 'a' + B + 'nb');
  assert.equal(encodeStringContent('a\nb', { prefix: '', quote: '"""', newline: '\r\n' }).content, 'a\r\nb');
  assert.equal(encodeStringContent('a\rb', { prefix: '', quote: '"""', newline: '\n' }).content, 'a' + B + 'rb');
  assert.equal(encodeStringContent('tab\t', { prefix: '', quote: '"', newline: '\n' }).content, 'tab\t');
});

test('quotes: the active quote is escaped, the other is not; triple quotes escape runs and the end', () => {
  assert.equal(encodeStringContent('it\'s "x"', { prefix: '', quote: "'", newline: '\n' }).content, 'it' + B + '\'s "x"');
  assert.equal(encodeStringContent('it\'s "x"', { prefix: '', quote: '"', newline: '\n' }).content, 'it\'s ' + B + '"x' + B + '"');
  assert.equal(encodeStringContent('a"""b', { prefix: '', quote: '"""', newline: '\n', atEnd: true }).content, 'a""' + B + '"b');
  assert.equal(encodeStringContent('ab"', { prefix: '', quote: '"""', newline: '\n', atEnd: true }).content, 'ab' + B + '"');
  assert.equal(encodeStringContent('ab"', { prefix: '', quote: '"""', newline: '\n', atEnd: false }).content, 'ab"');
});

test('f-string chunks double their braces', () => {
  assert.equal(encodeStringContent('a{b}', { prefix: 'f', quote: '"', newline: '\n' }).content, 'a{{b}}');
});

test('raw strings: encodable only when the value needs no escape', () => {
  const raw = (value, quote = '"', atEnd = true, prefix = 'r') => encodeStringContent(value, { prefix, quote, newline: '\n', atEnd });
  assert.equal(raw('C:' + B + 'dir').content, 'C:' + B + 'dir');
  assert.equal(raw(B + '"x').content, B + '"x'); // backslash-quote stays in the value
  assert.equal(raw('a\nb', '"""').content, 'a\nb');
  assert.equal(raw('{x}', '"', true, 'rf').content, '{{x}}');
  assert.equal(raw('ends' + B, '"', false).ok, true); // a trailing backslash before a field
  for (const [value, quote] of [['say "hi"', '"'], ['ends' + B, '"'], ['two' + B + B + B, '"'], ['a\nb', '"'], ['a\rb', '"""'], ['x"', '"""'], ['a"""b', '"""']]) {
    assert.equal(raw(value, quote).ok, false, JSON.stringify(value) + ' in r' + quote);
  }
});

test('bytes and t-strings cannot be encoded', () => {
  assert.equal(encodeStringContent('x', { prefix: 'b', quote: '"', newline: '\n' }).ok, false);
  assert.equal(encodeStringContent('x', { prefix: 't', quote: '"', newline: '\n' }).ok, false);
});

test('decodeLiteral and encodeContent agree for plain literals', () => {
  const lit = { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: 0, contentEnd: 0, transforms: [], newline: '\n', atEnd: true };
  for (const value of TRICKY) {
    const e = encodeContent(lit, value);
    assert.ok(e.ok, JSON.stringify(value));
    assert.deepEqual(decodeLiteral(lit, e.content), { ok: true, value });
  }
  assert.equal(encodeContent({ ...lit, lang: 'js' }, 'x').ok, false);
  assert.equal(encodeContent(lit, 42).ok, false);
});

test('a named Unicode escape the table cannot read makes the literal unreadable', () => {
  const lit = { lang: 'python', kind: 'string', prefix: '', quote: '"', transforms: [], newline: '\n' };
  assert.equal(decodeLiteral(lit, B + 'N{SOME UNLISTED NAME}').ok, false);
});

test('text files: CRLF and CR read as LF; encoding writes the file newline and refuses CR', () => {
  const lf = { lang: 'python', kind: 'file', prefix: '', quote: '', transforms: [], newline: '\n' };
  const crlf = { ...lf, newline: '\r\n' };
  assert.deepEqual(decodeLiteral(lf, 'a\r\nb\rc'), { ok: true, value: 'a\nb\nc' });
  assert.deepEqual(encodeContent(crlf, 'a\nb\n'), { ok: true, content: 'a\r\nb\r\n' });
  assert.deepEqual(encodeContent(lf, 'a\nb'), { ok: true, content: 'a\nb' });
  assert.equal(encodeContent(lf, 'a\rb').ok, false);
});
