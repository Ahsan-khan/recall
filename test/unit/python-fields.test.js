'use strict';

// Field scanners for str.format, %-formatting, templates and str.replace, and the rule that a
// value filled in at runtime must not be able to change how the text around it is read
// (src/core/python/fields.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const F = require('../../src/core/python/fields');

const fieldsOf = (r) => r.items.filter((i) => i.kind === 'field');
const textOf = (text, r) => r.items.filter((i) => i.kind === 'text').map((i) => i.keep.map(([j]) => text[j]).join('')).join('|');

test('scanFormat: {}, {0}, {name}, conversions, specs, nested specs and escaped braces', () => {
  const text = 'A {} {0} {name.attr[0]!r:>10} {x:{w}.{p}} {{lit}}';
  const r = F.scanFormat(text);
  assert.ok(r.ok);
  const f = fieldsOf(r).map((i) => i.field);
  assert.deepEqual(f.map((x) => x.arg), ['', '0', 'name', 'x']);
  assert.deepEqual(f[2], { arg: 'name', rest: '.attr[0]', conversion: 'r', spec: '>10', nested: [], text: 'name.attr[0]!r:>10' });
  assert.deepEqual(f[3].nested, ['w', 'p']);
  assert.equal(textOf(text, r), 'A | | | | {lit}');
  assert.deepEqual(F.scanFormat('a { b').ok, false);
  assert.deepEqual(F.scanFormat('a } b').ok, false);
});

test('scanPercent: %s, %(key)s, flags, %% and the unreadable forms', () => {
  const text = '%s and %(name)-10.3f and 100%% and %c';
  const r = F.scanPercent(text);
  assert.ok(r.ok);
  assert.deepEqual(fieldsOf(r).map((i) => i.field.key), [null, 'name', null]);
  assert.equal(textOf(text, r), ' and | and 100% and ');
  assert.equal(F.scanPercent('%*d').ok, false);
  assert.equal(F.scanPercent('%.*f').ok, false);
  assert.equal(F.scanPercent('%5%').ok, false); // a %-conversion with a width: refused, not guessed
  assert.equal(F.scanPercent('%y').ok, false);
});

test('scanMustache: tags, triple braces and sections', () => {
  const r = F.scanMustache('Hi {{ name }}, {{{raw}}} {{#items}}x{{/items}}');
  assert.ok(r.ok);
  assert.deepEqual(fieldsOf(r).map((i) => i.field.inner), ['name', '{raw', '#items', '/items']);
  assert.equal(F.scanMustache('{{ open').ok, false);
});

test('scanReplace: occurrences left to right, without overlaps', () => {
  const r = F.scanReplace('aaaa', 'aa');
  assert.deepEqual(fieldsOf(r).map((i) => [i.from, i.to]), [[0, 2], [2, 4]]);
  assert.deepEqual(fieldsOf(F.scanReplace('aaa', 'aa')).map((i) => [i.from, i.to]), [[0, 2]]);
});

test('parseOp and scannerFor read op names', () => {
  assert.deepEqual(F.parseOp('replace:"{x}"'), { op: 'replace', arg: '{x}' });
  assert.deepEqual(F.parseOp('strip:" \\n"'), { op: 'strip', arg: ' \n' });
  assert.equal(F.scannerFor('template'), F.scanFormat);
  assert.equal(F.scannerFor('dedent'), null);
  assert.ok(F.specialChars('format').test('{'));
  assert.ok(F.specialChars('percent').test('%'));
  assert.equal(F.specialChars('replace:"x"'), null);
});

test('valueRisk: braces after an unknown value in a format or template', () => {
  const M = F.MARK;
  const v = (at, unknown = true) => [{ at, unknown }];
  assert.equal(F.valueRisk('template', 'Lang ' + M + ': {question}', v(5)) !== null, true);
  assert.equal(F.valueRisk('template', 'Lang ' + M + ': {question}', v(5, false)), null); // a known value
  assert.equal(F.valueRisk('format', '{a} then ' + M + ' end', v(9)), null); // braces only before it
  assert.equal(F.valueRisk('format', 'no values {a}', []), null);
});

test('valueRisk: % formats allow an unknown value only at the very end', () => {
  const M = F.MARK;
  assert.equal(F.valueRisk('percent', 'Count: %d ' + M, [{ at: 10, unknown: true }]), null);
  assert.notEqual(F.valueRisk('percent', M + ' is %s', [{ at: 0, unknown: true }]), null);
});

test('valueRisk: mustache braces anywhere next to an unknown value', () => {
  const M = F.MARK;
  assert.notEqual(F.valueRisk('mustache', '{{a}} ' + M, [{ at: 6, unknown: true }]), null);
  assert.equal(F.valueRisk('mustache', 'plain ' + M, [{ at: 6, unknown: true }]), null);
});

test('valueRisk: replace refuses text that a value could complete into the search string', () => {
  const M = F.MARK;
  const one = (s) => [{ at: s.indexOf(M), unknown: true }];
  assert.notEqual(F.valueRisk('replace:"NAME"', 'Hi ' + M + 'AME', one('Hi ' + M + 'AME')), null); // N + AME
  assert.notEqual(F.valueRisk('replace:"NAME"', 'Hi NA' + M, one('Hi NA' + M)), null); // NA + ME
  const two = 'x' + M + 'b' + M + 'y';
  assert.notEqual(F.valueRisk('replace:"abc"', two, [{ at: 1, unknown: true }, { at: 3, unknown: true }]), null); // a + b + c
  assert.equal(F.valueRisk('replace:"NAME"', 'Hi ' + M + '!', one('Hi ' + M + '!')), null);
  assert.equal(F.valueRisk('replace:"x"', 'a' + M + 'b', one('a' + M + 'b')), null); // one character cannot straddle
});
