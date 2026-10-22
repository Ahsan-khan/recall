'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LINE_WINDOW,
  DIFF_MAX_EDITS,
  normalizeRole,
  rolesMatch,
  normalizeExpr,
  scannerParts,
  readerParts,
  mergePieces,
  comparePrompt,
  diffText,
  matchCalls,
  compareFile,
} = require('../../src/core/compare');

// ---------------------------------------------------------------------------------------------
// Builders

const REF = { file: 'app.py', start: 0, end: 1, line: 1, column: 1, endLine: 1, endColumn: 2 };
const text = (value) => ({ type: 'text', value, source: REF, editable: true });
const ph = (expr, origin = 'fstring') => ({ type: 'placeholder', expr, label: expr, origin, source: REF });
const dyn = (expr, reason = 'built by a function call') => ({ type: 'dynamic', expr, reason, source: REF });
const part = (role, slot, segments) => ({ role, slot, segments });
const prompt = (...parts) => ({ parts, status: 'complete' });

const tp = (t) => ({ kind: 'text', text: t, expr: '' });
const vp = (expr) => ({ kind: 'value', text: '', expr });
const rpart = (role, slot, pieces) => ({ role, slot, pieces });
const rcall = (line, ...parts) => ({ line, api: 'Anthropic messages.create', parts });

const scall = (id, line, p, extra = {}) => ({ id, file: 'app.py', line, column: 5, endLine: line, prompt: p, ...extra });

/** Rebuilds both sides of a diff from its chunks. */
function rebuild(chunks) {
  let scanner = '';
  let reader2 = '';
  for (const c of chunks) {
    if (c.op !== 'reader2') scanner += c.text;
    if (c.op !== 'scanner') reader2 += c.text;
  }
  return { scanner, reader2 };
}

const SUPPORT = prompt(
  part('system', 'system', [text('You answer support tickets. Be brief 😀.')]),
  part('user', 'messages[0].content', [text('Ticket:\n'), ph('ticket.body')]),
);
const SUPPORT_READING = rcall(
  7,
  rpart('system', 'system', [tp('You answer support tickets. Be brief 😀.')]),
  rpart('user', 'messages[0].content', [tp('Ticket:\n'), vp('ticket.body')]),
);

// ---------------------------------------------------------------------------------------------
// Roles

test('normalizeRole folds case, punctuation and the known aliases', () => {
  assert.equal(normalizeRole('Human'), 'user');
  assert.equal(normalizeRole('HumanMessage'), 'user');
  assert.equal(normalizeRole('ai'), 'assistant');
  assert.equal(normalizeRole('AIMessage'), 'assistant');
  assert.equal(normalizeRole('model'), 'assistant');
  assert.equal(normalizeRole('system_prompt'), 'system');
  assert.equal(normalizeRole('systemPrompt'), 'system');
  assert.equal(normalizeRole('system_instruction'), 'system');
  assert.equal(normalizeRole('instruction'), 'instructions');
  assert.equal(normalizeRole('contents'), 'user');
  assert.equal(normalizeRole('input'), 'user');
  assert.equal(normalizeRole('message'), 'user');
  assert.equal(normalizeRole('prompt'), 'prompt', 'prompt is not an alias: its meaning differs between APIs');
  assert.equal(normalizeRole('template'), 'template');
  assert.equal(normalizeRole('MessageRole.SYSTEM'), 'system');
  assert.equal(normalizeRole('MessageRole.USER'), 'user');
  assert.equal(normalizeRole('MessageRole.MODEL'), 'assistant');
  assert.equal(normalizeRole('chatbot'), 'assistant');
  assert.equal(normalizeRole('preamble'), 'system');
  assert.equal(normalizeRole('global_instruction'), 'system');
  assert.equal(normalizeRole('state_modifier'), 'system');
  assert.equal(normalizeRole('user_prompt'), 'user');
  assert.equal(normalizeRole('additional_instructions'), 'instructions');
  assert.equal(normalizeRole('handoff_description'), 'description');
  assert.equal(normalizeRole('system_template'), 'template');
  assert.equal(normalizeRole('context_prompt'), 'template');
  assert.equal(normalizeRole('expected_output'), normalizeRole('expectedOutput'));
  assert.equal(normalizeRole('developer'), 'developer');
  assert.equal(normalizeRole('*'), '*');
  assert.equal(normalizeRole(undefined), '');
});

test('rolesMatch: aliases match, different roles do not, * matches anything', () => {
  assert.equal(rolesMatch('human', 'user'), true);
  assert.equal(rolesMatch('USER', 'user'), true);
  assert.equal(rolesMatch('system', 'user'), false);
  assert.equal(rolesMatch('developer', 'system'), false);
  assert.equal(rolesMatch('prompt', 'user'), false);
  assert.equal(rolesMatch('*', 'assistant'), true);
  assert.equal(rolesMatch('system', '*'), true);
});

// ---------------------------------------------------------------------------------------------
// Expressions

test('normalizeExpr removes all whitespace', () => {
  assert.equal(normalizeExpr(' ticket[ "text" ] '), 'ticket["text"]');
  assert.equal(normalizeExpr('a\n  .b\t.c'), 'a.b.c');
});

test('normalizeExpr removes outer ${} and {} (repeatedly) only when they wrap the whole expression', () => {
  assert.equal(normalizeExpr('${user.name}'), 'user.name');
  assert.equal(normalizeExpr('{ user.name }'), 'user.name');
  assert.equal(normalizeExpr('{{question}}'), 'question');
  assert.equal(normalizeExpr('{a} + {b}'), '{a}+{b}');
  assert.equal(normalizeExpr('{"a": "}"}'), '"a":"}"');
  assert.equal(normalizeExpr('total:.2f'), 'total:.2f');
  assert.equal(normalizeExpr(''), '');
});

// ---------------------------------------------------------------------------------------------
// Normalisation

test('scannerParts: text, placeholder and dynamic segments become text and value pieces', () => {
  const parts = scannerParts(prompt(part('user', 'messages[0].content', [text('A'), ph('x'), dyn('f()', 'built by a function call')])));
  assert.deepEqual(parts, [{
    role: 'user',
    slot: 'messages[0].content',
    pieces: [
      { kind: 'text', text: 'A' },
      { kind: 'value', expr: 'x' },
      { kind: 'value', expr: 'f()', dynamic: true, reason: 'built by a function call' },
    ],
    index: 0,
  }]);
});

test('scannerParts merges adjacent text, drops empty text and drops parts left empty', () => {
  const parts = scannerParts(prompt(
    part('system', 'system', [text('')]),
    part('user', 'messages[0].content', [text('Hel'), text(''), text('lo'), ph('x'), text(''), text('!')]),
  ));
  assert.equal(parts.length, 1);
  assert.deepEqual(parts[0].pieces, [{ kind: 'text', text: 'Hello' }, { kind: 'value', expr: 'x' }, { kind: 'text', text: '!' }]);
  assert.equal(parts[0].index, 1, 'the index in the original prompt is kept');
});

test('scannerParts marks an unknown segment type as a value that matches nothing', () => {
  const p = prompt(part('user', 'm', [{ type: 'mystery', value: 'x' }]));
  assert.equal(scannerParts(p)[0].pieces[0].invalid, true);
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'm', [vp('x')]))).equal, false);
});

test('readerParts normalises the same way and marks an unknown piece kind', () => {
  const parts = readerParts(rcall(1, rpart('user', 's', [tp('a'), tp(''), tp('b'), vp('y'), { kind: 'odd', text: 'z', expr: '' }])));
  assert.deepEqual(parts[0].pieces.slice(0, 2), [{ kind: 'text', text: 'ab' }, { kind: 'value', expr: 'y' }]);
  assert.equal(parts[0].pieces[2].invalid, true);
});

test('mergePieces keeps adjacent values apart', () => {
  assert.deepEqual(mergePieces([{ kind: 'value', expr: 'a' }, { kind: 'value', expr: 'b' }]), [
    { kind: 'value', expr: 'a' }, { kind: 'value', expr: 'b' },
  ]);
});

// ---------------------------------------------------------------------------------------------
// Comparing one prompt

test('comparePrompt: equal readings agree (text split differently, expression spacing differs)', () => {
  const reader = rcall(7,
    rpart('system', 'system', [tp('You answer support '), tp('tickets. Be brief 😀.')]),
    rpart('user', 'messages[0].content', [tp('Tick'), tp('et:\n'), vp(' ticket . body ')]));
  assert.deepEqual(comparePrompt(SUPPORT, reader), { equal: true });
  assert.deepEqual(comparePrompt(SUPPORT, SUPPORT_READING), { equal: true });
});

test('comparePrompt: text must match exactly (line endings, spaces, Unicode forms)', () => {
  const crlf = rcall(7, rpart('system', 'system', [tp('You answer support tickets. Be brief 😀.')]),
    rpart('user', 'messages[0].content', [tp('Ticket:\r\n'), vp('ticket.body')]));
  assert.equal(comparePrompt(SUPPORT, crlf).equal, false);
  const trailing = prompt(part('user', 'u', [text('Hi ')]));
  assert.equal(comparePrompt(trailing, rcall(1, rpart('user', 'u', [tp('Hi')]))).equal, false);
  const nfc = prompt(part('user', 'u', [text('café')]));
  assert.equal(comparePrompt(nfc, rcall(1, rpart('user', 'u', [tp('café')]))).equal, false);
});

test('comparePrompt: a placeholder matches exactly one value with an equal expression', () => {
  const p = prompt(part('user', 'u', [text('Hi '), ph('name')]));
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'u', [tp('Hi '), vp('{name}')]))).equal, true);
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'u', [tp('Hi '), vp('name2')]))).equal, false);
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'u', [tp('Hi '), vp('name'), vp('x')]))).equal, false);
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'u', [tp('Hi name')]))).equal, false);
});

test('comparePrompt: a dynamic segment matches one or more values in the same position', () => {
  const p = prompt(part('user', 'u', [text('A'), dyn('build()'), text('B')]));
  const ok = (pieces) => comparePrompt(p, rcall(1, rpart('user', 'u', pieces))).equal;
  assert.equal(ok([tp('A'), vp('build()'), tp('B')]), true);
  assert.equal(ok([tp('A'), vp('x'), vp('y'), tp('B')]), true);
  assert.equal(ok([tp('A'), tp('B')]), false, 'no value at all');
  assert.equal(ok([tp('A'), tp('resolved text'), tp('B')]), false, 'text is not a value');
});

test('comparePrompt: a dynamic segment before a placeholder leaves the placeholder its own value', () => {
  const p = prompt(part('user', 'u', [dyn('history'), ph('question')]));
  const ok = (pieces) => comparePrompt(p, rcall(1, rpart('user', 'u', pieces))).equal;
  assert.equal(ok([vp('a'), vp('b'), vp('question')]), true);
  assert.equal(ok([vp('question')]), false);
  assert.equal(ok([vp('a'), vp('b')]), false);
});

test('comparePrompt: parts match by order and role', () => {
  const human = prompt(part('human', 'messages[0]', [text('hi')]));
  assert.equal(comparePrompt(human, rcall(1, rpart('user', 'x', [tp('hi')]))).equal, true);
  const swapped = comparePrompt(SUPPORT, rcall(7,
    rpart('user', 'messages[0].content', [tp('Ticket:\n'), vp('ticket.body')]),
    rpart('system', 'system', [tp('You answer support tickets. Be brief 😀.')])));
  assert.equal(swapped.equal, false);
  assert.equal(swapped.diff.part, 0);
  assert.equal(swapped.diff.reason, 'role');
});

test('comparePrompt: a * role matches any role (a message list built at runtime)', () => {
  const p = prompt(part('*', 'messages', [dyn('history', 'built at runtime')]));
  assert.equal(comparePrompt(p, rcall(1, rpart('*', 'messages', [vp('history')]))).equal, true);
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'messages', [vp('history')]))).equal, true);
});

test('comparePrompt: a missing part and an extra part are reported with their index', () => {
  const missing = comparePrompt(SUPPORT, rcall(7, rpart('system', 'system', [tp('You answer support tickets. Be brief 😀.')])));
  assert.equal(missing.diff.part, 1);
  assert.equal(missing.diff.reason, 'missing-part');
  assert.equal(missing.diff.reader2, null);
  assert.match(missing.diff.message, /Part 2 \(user\): Claude didn't find this part/);
  const extra = comparePrompt(prompt(part('system', 'system', [text('S')])),
    rcall(1, rpart('system', 'system', [tp('S')]), rpart('user', 'u', [tp('more')])));
  assert.equal(extra.diff.part, null);
  assert.equal(extra.diff.readerPart, 1);
  assert.equal(extra.diff.reason, 'extra-part');
  assert.equal(extra.diff.scanner, null);
  assert.equal(extra.diff.message, "Claude found a part the scanner didn't: its part 2 (user).");
});

test('comparePrompt: conversation parts must keep their order', () => {
  const chat = prompt(
    part('user', 'messages[0].content', [text('a')]),
    part('assistant', 'messages[1].content', [text('b')]),
    part('user', 'messages[2].content', [text('c')]),
  );
  const reordered = rcall(1,
    rpart('user', 'messages[0].content', [tp('a')]),
    rpart('user', 'messages[1].content', [tp('c')]),
    rpart('assistant', 'messages[2].content', [tp('b')]));
  const out = comparePrompt(chat, reordered);
  assert.equal(out.equal, false);
  assert.equal(out.diff.part, 1);
  assert.equal(out.diff.reason, 'role');
});

test('comparePrompt: separate named fields match by role, in any order', () => {
  const crew = prompt(
    part('role', 'role', [text('Senior writer')]),
    part('goal', 'goal', [text('Write clearly')]),
    part('backstory', 'backstory', [text('Ten years at a newspaper.')]),
  );
  const otherOrder = rcall(1,
    rpart('role', 'role', [tp('Senior writer')]),
    rpart('backstory', 'backstory', [tp('Ten years at a newspaper.')]),
    rpart('goal', 'goal', [tp('Write clearly')]));
  assert.equal(comparePrompt(crew, otherOrder).equal, true);
  const speech = prompt(part('input', 'input', [text('Hello there')]), part('instructions', 'instructions', [text('Speak slowly.')]));
  assert.equal(comparePrompt(speech, rcall(1,
    rpart('instructions', 'instructions', [tp('Speak slowly.')]), rpart('input', 'input', [tp('Hello there')]))).equal, true);
});

test('comparePrompt: with fields in another order, the diff points at the part whose text differs', () => {
  const crew = prompt(
    part('system', 'system', [text('')]),
    part('goal', 'goal', [text('Write clearly')]),
    part('backstory', 'backstory', [text('Ten years.')]),
  );
  const out = comparePrompt(crew, rcall(1, rpart('backstory', 'backstory', [tp('Ten years!')]), rpart('goal', 'goal', [tp('Write clearly')])));
  assert.equal(out.diff.part, 2, 'index in the original prompt, counting the dropped empty part');
  assert.equal(out.diff.readerPart, 0);
  assert.equal(out.diff.reason, 'text');
  assert.equal(out.diff.message, 'Part 3 (backstory): the text differs at character 10.');
});

test('comparePrompt: a field missing on one side is a missing or extra part', () => {
  const p = prompt(part('role', 'role', [text('R')]), part('goal', 'goal', [text('G')]));
  const missing = comparePrompt(p, rcall(1, rpart('role', 'role', [tp('R')])));
  assert.equal(missing.diff.reason, 'missing-part');
  assert.equal(missing.diff.part, 1);
  const extra = comparePrompt(p, rcall(1, rpart('role', 'role', [tp('R')]), rpart('goal', 'goal', [tp('G')]), rpart('goal', 'goal', [tp('G2')])));
  assert.equal(extra.diff.reason, 'extra-part');
  assert.equal(extra.diff.readerPart, 2);
});

test('comparePrompt: parts with no text are ignored on both sides', () => {
  const p = prompt(part('system', 'system', [text('')]), part('user', 'u', [text('hi')]));
  assert.equal(comparePrompt(p, rcall(1, rpart('user', 'u', [tp('hi')]))).equal, true);
  assert.equal(comparePrompt(prompt(part('user', 'u', [text('hi')])),
    rcall(1, rpart('system', 'system', [tp('')]), rpart('user', 'u', [tp('hi')]))).equal, true);
});

test('comparePrompt: one character different gives the part, the position and a character diff', () => {
  const reader = rcall(7,
    rpart('system', 'system', [tp('You answer support tickets. Be brief 😀!')]),
    rpart('user', 'messages[0].content', [tp('Ticket:\n'), vp('ticket.body')]));
  const { equal, diff } = comparePrompt(SUPPORT, reader);
  const prefix = 'You answer support tickets. Be brief 😀';
  assert.equal(equal, false);
  assert.equal(diff.part, 0);
  assert.equal(diff.reason, 'text');
  assert.equal(diff.character, Array.from(prefix).length + 1, 'characters are code points: the emoji counts once');
  assert.equal(diff.at, prefix.length, 'at is a UTF-16 index: the emoji counts twice');
  assert.deepEqual(diff.chunks, [
    { op: 'equal', text: 'You answer support tickets. Be brief 😀' },
    { op: 'scanner', text: '.' },
    { op: 'reader2', text: '!' },
  ]);
  assert.match(diff.message, /^Part 1 \(system\): the text differs at character 39\.$/);
  assert.deepEqual(rebuild(diff.chunks), { scanner: diff.scanner.text, reader2: diff.reader2.text });
});

test('comparePrompt: the diff shows matched values the same way on both sides', () => {
  const p = prompt(part('user', 'u', [text('Hi '), ph('name'), text('!')]));
  const { diff } = comparePrompt(p, rcall(1, rpart('user', 'u', [tp('Hi '), vp(' name '), tp('?')])));
  assert.equal(diff.scanner.text, 'Hi {{name}}!');
  assert.equal(diff.reader2.text, 'Hi {{name}}?');
  assert.deepEqual(diff.chunks, [{ op: 'equal', text: 'Hi {{name}}' }, { op: 'scanner', text: '!' }, { op: 'reader2', text: '?' }]);
});

test('comparePrompt: a value that differs gives reason value, and dynamic pieces render as ⟦reason: expr⟧', () => {
  const v = comparePrompt(prompt(part('user', 'u', [ph('a')])), rcall(1, rpart('user', 'u', [vp('b')])));
  assert.equal(v.diff.reason, 'value');
  assert.equal(v.diff.scanner.text, '{{a}}');
  assert.equal(v.diff.reader2.text, '{{b}}');
  const d = comparePrompt(prompt(part('user', 'u', [dyn('make()', 'built by a function call')])), rcall(1, rpart('user', 'u', [tp('x')])));
  assert.equal(d.diff.reason, 'shape');
  assert.equal(d.diff.scanner.text, '⟦built by a function call: make()⟧');
});

// ---------------------------------------------------------------------------------------------
// The character diff

test('diffText: equal strings', () => {
  assert.deepEqual(diffText('same', 'same'), { equal: true, at: -1, character: 0, chunks: [{ op: 'equal', text: 'same' }] });
  assert.deepEqual(diffText('', ''), { equal: true, at: -1, character: 0, chunks: [] });
});

test('diffText: insertions and deletions at the ends', () => {
  assert.deepEqual(diffText('', 'abc').chunks, [{ op: 'reader2', text: 'abc' }]);
  assert.deepEqual(diffText('abc', '').chunks, [{ op: 'scanner', text: 'abc' }]);
  assert.deepEqual(diffText('abc', 'abcd').chunks, [{ op: 'equal', text: 'abc' }, { op: 'reader2', text: 'd' }]);
  assert.equal(diffText('abc', 'abcd').character, 4);
});

test('diffText: never splits emoji or CJK, and positions count code points and UTF-16 units', () => {
  const d = diffText('価格は😀です', '価格は😃です');
  assert.deepEqual(d.chunks, [
    { op: 'equal', text: '価格は' }, { op: 'scanner', text: '😀' }, { op: 'reader2', text: '😃' }, { op: 'equal', text: 'です' },
  ]);
  assert.equal(d.character, 4);
  assert.equal(d.at, 3);
  const e = diffText('😀a', '😀b');
  assert.equal(e.at, 2);
  assert.equal(e.character, 2);
});

test('diffText: a minimal edit script for a classic case', () => {
  const d = diffText('kitten', 'sitting');
  assert.deepEqual(rebuild(d.chunks), { scanner: 'kitten', reader2: 'sitting' });
  const edits = d.chunks.filter((c) => c.op !== 'equal').reduce((n, c) => n + Array.from(c.text).length, 0);
  assert.equal(edits, 5, 'k→s, e→i, +g');
});

test('diffText: chunks always rebuild both strings, and the same input gives the same output', () => {
  let seed = 12345;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const alphabet = ['a', 'b', 'c', ' ', '\n', '😀', '字'];
  const make = () => Array.from({ length: Math.floor(random() * 40) }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
  for (let i = 0; i < 300; i++) {
    const a = make();
    const b = make();
    const d = diffText(a, b);
    assert.deepEqual(rebuild(d.chunks), { scanner: a, reader2: b });
    assert.deepEqual(diffText(a, b), d);
    for (let k = 1; k < d.chunks.length; k++) assert.notEqual(d.chunks[k].op, d.chunks[k - 1].op, 'adjacent chunks never share an op');
  }
});

test('diffText: very different long texts fall back to one replacement in the middle', () => {
  const a = `start ${'x'.repeat(DIFF_MAX_EDITS + 10)} end`;
  const b = `start ${'y'.repeat(DIFF_MAX_EDITS + 10)} end`;
  const d = diffText(a, b);
  assert.deepEqual(d.chunks, [
    { op: 'equal', text: 'start ' },
    { op: 'scanner', text: 'x'.repeat(DIFF_MAX_EDITS + 10) },
    { op: 'reader2', text: 'y'.repeat(DIFF_MAX_EDITS + 10) },
    { op: 'equal', text: ' end' },
  ]);
});

// ---------------------------------------------------------------------------------------------
// Matching calls

test(`matchCalls pairs calls within ±${LINE_WINDOW} lines and reports the rest`, () => {
  const p1 = scall('a', 10, SUPPORT);
  const p2 = scall('b', 40, SUPPORT);
  const near = { ...SUPPORT_READING, line: 13 };
  const far = { ...SUPPORT_READING, line: 30 };
  const { pairs, extra, missed } = matchCalls([p1, p2], [near, far]);
  assert.deepEqual(pairs.map((p) => [p.call.id, p.reader.line]), [['a', 13]]);
  assert.deepEqual(extra.map((c) => c.id), ['b']);
  assert.deepEqual(missed.map((c) => c.line), [30]);
});

test('matchCalls accepts a Claude line inside a multi-line call, up to 3 lines after its end', () => {
  const p = { ...scall('a', 10, SUPPORT), endLine: 20 };
  assert.equal(matchCalls([p], [{ ...SUPPORT_READING, line: 23 }]).pairs.length, 1);
  assert.equal(matchCalls([p], [{ ...SUPPORT_READING, line: 24 }]).pairs.length, 0);
  assert.equal(matchCalls([p], [{ ...SUPPORT_READING, line: 7 }]).pairs.length, 1);
  assert.equal(matchCalls([p], [{ ...SUPPORT_READING, line: 6 }]).pairs.length, 0);
});

test('matchCalls is one to one and prefers the reading that agrees', () => {
  const hello = prompt(part('user', 'u', [text('hello')]));
  const bye = prompt(part('user', 'u', [text('bye')]));
  const scanner = [scall('h', 10, hello), scall('b', 11, bye)];
  const readers = [rcall(10, rpart('user', 'u', [tp('bye')])), rcall(11, rpart('user', 'u', [tp('hello')]))];
  const { pairs, extra, missed } = matchCalls(scanner, readers);
  assert.deepEqual(pairs.map((p) => [p.call.id, p.reader.line]), [['h', 11], ['b', 10]]);
  assert.equal(extra.length, 0);
  assert.equal(missed.length, 0);
});

test('matchCalls: with no agreement the closest line wins, and a second Claude call there is missed', () => {
  const scanner = [scall('a', 10, prompt(part('user', 'u', [text('x')])))];
  const readers = [rcall(12, rpart('user', 'u', [tp('y')])), rcall(10, rpart('user', 'u', [tp('z')]))];
  const { pairs, missed } = matchCalls(scanner, readers);
  assert.equal(pairs[0].reader.line, 10);
  assert.deepEqual(missed.map((r) => r.line), [12]);
});

// ---------------------------------------------------------------------------------------------
// Comparing a whole file

test('compareFile: an agreeing call is verified, with Claude reading kept as reader2', () => {
  const out = compareFile({
    file: 'app.py', calls: [scall('a', 7, SUPPORT)], reading: { calls: [SUPPORT_READING], notes: 'Line 7: sure.' },
    checkedAt: '2026-10-16T00:00:00.000Z', model: 'claude-opus-5-5', cached: false,
  });
  assert.equal(out.issues.length, 0);
  assert.equal(out.verifications.length, 1);
  const v = out.verifications[0].verification;
  assert.equal(out.verifications[0].id, 'a');
  assert.equal(v.state, 'verified');
  assert.equal(v.checkedAt, '2026-10-16T00:00:00.000Z');
  assert.equal(v.reader2.line, 7);
  assert.equal(v.reader2.notes, 'Line 7: sure.');
  assert.equal(v.reader2.model, 'claude-opus-5-5');
  assert.equal(v.reader2.cached, false);
  assert.deepEqual(v.reader2.parts[1].pieces, [{ kind: 'text', text: 'Ticket:\n' }, { kind: 'value', expr: 'ticket.body' }]);
});

test('compareFile: a reading one character off is a mismatch with diff and reader2', () => {
  const reader = rcall(7,
    rpart('system', 'system', [tp('You answer support tickets. Be brief 😀.')]),
    rpart('user', 'messages[0].content', [tp('Ticket:'), vp('ticket.body')]));
  const v = compareFile({ file: 'app.py', calls: [scall('a', 7, SUPPORT)], reading: { calls: [reader], notes: '' } })
    .verifications[0].verification;
  assert.equal(v.state, 'mismatch');
  assert.equal(v.diff.part, 1);
  assert.deepEqual(v.diff.chunks, [{ op: 'equal', text: 'Ticket:' }, { op: 'scanner', text: '\n' }, { op: 'equal', text: '{{ticket.body}}' }]);
  assert.equal(v.message, v.diff.message);
  assert.equal(v.reader2.line, 7);
});

test('compareFile: a scanner call Claude did not list is a mismatch plus a reader-extra issue', () => {
  const out = compareFile({ file: 'app.py', calls: [scall('a', 7, SUPPORT), scall('b', 30, SUPPORT)], reading: { calls: [SUPPORT_READING], notes: '' } });
  assert.deepEqual(out.verifications.map((v) => [v.id, v.verification.state]), [['a', 'verified'], ['b', 'mismatch']]);
  const b = out.verifications[1].verification;
  assert.equal(b.reader2, null);
  assert.equal(b.diff.reason, 'missing-call');
  assert.match(b.diff.scanner.text, /^\[system\|system\]\nYou answer/);
  assert.deepEqual(out.issues, [{
    file: 'app.py', line: 30, kind: 'reader-extra',
    message: "Claude didn't list this call, so its prompt wasn't confirmed by the second reader.", callId: 'b',
  }]);
});

test('compareFile: a Claude call with no scanner call is a reader-missed issue carrying the reading', () => {
  const extraReading = rcall(50, rpart('user', 'input', [tp('Summarize this.')]));
  extraReading.api = 'OpenAI responses.create';
  const out = compareFile({ file: 'app.py', calls: [scall('a', 7, SUPPORT)], reading: { calls: [SUPPORT_READING, extraReading], notes: '' } });
  assert.equal(out.verifications[0].verification.state, 'verified');
  assert.equal(out.issues.length, 1);
  const issue = out.issues[0];
  assert.equal(issue.kind, 'reader-missed');
  assert.equal(issue.line, 50);
  assert.equal(issue.file, 'app.py');
  assert.equal(issue.message, "Possible prompt the scanner didn't read: Claude found a call (OpenAI responses.create) here.");
  assert.deepEqual(issue.reader2.parts, [{ role: 'user', slot: 'input', pieces: [{ kind: 'text', text: 'Summarize this.' }] }]);
});

test('compareFile: a reader-missed issue says when the scanner also flagged the line', () => {
  const out = compareFile({
    file: 'app.py', calls: [], reading: { calls: [rcall(20, rpart('user', 'u', [vp('x')]))], notes: '' },
    scannerIssues: [{ file: 'app.py', line: 21, kind: 'possible-call', message: 'm' }],
  });
  assert.match(out.issues[0].message, /The scanner also flagged this line\.$/);
});

test('compareFile: a Claude call next to a wrapper line the scanner covers is not reported', () => {
  const out = compareFile({
    file: 'llm.py', calls: [], coveredLines: [5],
    reading: { calls: [rcall(7, rpart('user', 'u', [vp('prompt')])), rcall(30, rpart('user', 'u', [vp('x')]))], notes: '' },
  });
  assert.deepEqual(out.issues.map((i) => i.line), [30]);
});

test('compareFile is deterministic and orders issues by line', () => {
  const input = {
    file: 'app.py',
    calls: [scall('b', 30, SUPPORT), scall('a', 7, SUPPORT)],
    reading: { calls: [rcall(60, rpart('user', 'u', [tp('x')])), SUPPORT_READING, rcall(45, rpart('user', 'u', [tp('y')]))], notes: '' },
  };
  const first = compareFile(input);
  assert.deepEqual(compareFile(input), first);
  assert.deepEqual(first.verifications.map((v) => v.id), ['a', 'b']);
  assert.deepEqual(first.issues.map((i) => [i.line, i.kind]), [[30, 'reader-extra'], [45, 'reader-missed'], [60, 'reader-missed']]);
});
