'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const model = require('../../src/core/model.js');

const {
  renderPrompt, renderSegment, promptStatus, humanizeName, labelForExpr, makeCallId, sha256,
  utf16ToUtf8Offset, utf8ToUtf16Offset, createOffsetMap, lineColumnAt, codePointCount, splitIdentifier,
} = model;

const text = (value) => ({ type: 'text', value, editable: true, source: {} });
const ph = (expr) => ({ type: 'placeholder', expr, label: labelForExpr(expr), origin: 'fstring', source: {} });
const dyn = (reason, expr) => ({ type: 'dynamic', reason, expr, source: {} });

test.describe('renderPrompt', () => {
  test.it('renders each part as [role|slot] then its segments, parts joined by \\n---\\n', () => {
    const prompt = {
      status: 'partial',
      parts: [
        { role: 'system', slot: 'system', segments: [text('You help '), ph('customer.name'), text('.')] },
        { role: 'user', slot: 'messages[0].content', segments: [dyn('built by a function call', 'build()')] },
      ],
    };
    assert.equal(renderPrompt(prompt),
      '[system|system]\nYou help {{customer.name}}.\n---\n[user|messages[0].content]\n⟦built by a function call: build()⟧');
  });

  test.it('renders a prompt with no parts as an empty string, and a part with no segments as its header line', () => {
    assert.equal(renderPrompt({ parts: [] }), '');
    assert.equal(renderPrompt(null), '');
    assert.equal(renderPrompt({ parts: [{ role: 'system', slot: 'system', segments: [] }] }), '[system|system]\n');
  });

  test.it('keeps text values exactly, including newlines, CR, tabs, emoji and CJK', () => {
    const value = 'Line 1\r\nLine\t2 😀 中文\n';
    assert.equal(renderPrompt({ parts: [{ role: 'user', slot: 'arg0', segments: [text(value)] }] }), `[user|arg0]\n${value}`);
  });

  test.it('keeps the placeholder expression exactly (format spec, conversion, =)', () => {
    assert.equal(renderSegment(ph('price:.2f')), '{{price:.2f}}');
    assert.equal(renderSegment(ph('name!r')), '{{name!r}}');
    assert.equal(renderSegment(ph('x=')), '{{x=}}');
  });

  test.it('rejects an unknown segment type', () => {
    assert.throws(() => renderSegment({ type: 'image' }), /unknown segment type/);
  });
});

test.describe('promptStatus', () => {
  const p = (...segments) => ({ parts: [{ role: 'user', slot: 'x', segments }] });
  test.it('is complete when no segment is dynamic, placeholders included', () => {
    assert.equal(promptStatus(p(text('Hi '), ph('name'))), 'complete');
    assert.equal(promptStatus(p(ph('question'))), 'complete');
  });
  test.it('is partial when there is readable text and a dynamic piece', () => {
    assert.equal(promptStatus(p(text('Hi '), dyn('built in a loop', 'x'))), 'partial');
  });
  test.it('is unresolved when nothing is readable', () => {
    assert.equal(promptStatus(p(dyn('built by a function call', 'f()'))), 'unresolved');
    assert.equal(promptStatus(p(text(''), dyn('built in a loop', 'x'))), 'unresolved');
    assert.equal(promptStatus({ parts: [] }), 'unresolved');
  });
});

test.describe('humanizeName', () => {
  const cases = [
    ['extract_fields', 'Extract fields'],
    ['buildReplyPrompt', 'Build reply prompt'],
    ['SYSTEM_PROMPT', 'System prompt'],
    ['get_LLM_reply', 'Get LLM reply'],
    ['parseHTMLReply', 'Parse HTML reply'],
    ['__init__', 'Init'],
    ['step2Summarize', 'Step2 summarize'],
    ['SupportAgent', 'Support agent'],
    ['résumé_prompt', 'Résumé prompt'],
    ['kebab-case-name', 'Kebab case name'],
    ['', ''],
  ];
  for (const [input, expected] of cases) {
    test.it(`${JSON.stringify(input)} → ${JSON.stringify(expected)}`, () => assert.equal(humanizeName(input), expected));
  }
  test.it('splits identifiers at camel humps, acronyms and separators', () => {
    assert.deepEqual(splitIdentifier('getHTTPResponseCode'), ['get', 'HTTP', 'Response', 'Code']);
  });
});

test.describe('labelForExpr', () => {
  const cases = [
    ['customer.name', 'customer name'],
    ['ticket["text"]', 'ticket text'],
    ["ticket['text']", 'ticket text'],
    ['self.system_prompt', 'system prompt'],
    ['this.userName', 'user name'],
    ['price:.2f', 'price'],
    ['name!r', 'name'],
    ['total=', 'total'],
    ['total = ', 'total'],
    ['${user?.firstName}', 'user first name'],
    ['{ticket.body}', 'ticket body'],
    ['a ? b : c', 'a b c'],
    ['items[0]', 'items 0'],
    ['", ".join(tags)', 'join tags'],
    ['SYSTEM_PROMPT', 'system prompt'],
    ['""', 'value'],
    ['x == y', 'x y'],
  ];
  for (const [input, expected] of cases) {
    test.it(`${JSON.stringify(input)} → ${JSON.stringify(expected)}`, () => assert.equal(labelForExpr(input), expected));
  }
});

test.describe('makeCallId and sha256', () => {
  test.it('is the first 16 hex of sha1(file \\0 qualname \\0 api \\0 ordinal)', () => {
    const expected = crypto.createHash('sha1').update('a/b.py\0Agent.run\0anthropic.messages.create\x000').digest('hex').slice(0, 16);
    assert.equal(makeCallId('a/b.py', 'Agent.run', 'anthropic.messages.create', 0), expected);
    assert.equal(makeCallId({ file: 'a/b.py', qualname: 'Agent.run', apiId: 'anthropic.messages.create', ordinal: 0 }), expected);
    assert.match(expected, /^[0-9a-f]{16}$/);
  });
  test.it('changes with each input', () => {
    const base = makeCallId('f.py', 'q', 'api', 0);
    assert.notEqual(makeCallId('f.py', 'q', 'api', 1), base);
    assert.notEqual(makeCallId('g.py', 'q', 'api', 0), base);
    assert.notEqual(makeCallId('f.py', 'r', 'api', 0), base);
    assert.notEqual(makeCallId('f.py', 'q', 'api2', 0), base);
  });
  test.it('hashes bytes, and strings as UTF-8', () => {
    assert.equal(sha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(sha256('é'), sha256(Buffer.from([0xc3, 0xa9])));
  });
});

test.describe('UTF-16 ⇄ UTF-8 offsets', () => {
  // a(1) 😀(4, surrogate pair) b(1) 中(3) é(2) 𠀀(4, CJK extension B, surrogate pair) z(1)
  const sample = 'a😀b中é𠀀z';

  test.it('converts every valid index both ways, matching Buffer.byteLength', () => {
    for (let i = 0; i <= sample.length; i++) {
      if (i > 0 && i < sample.length && /[\ud800-\udbff]/.test(sample[i - 1])) continue;
      const b = utf16ToUtf8Offset(sample, i);
      assert.equal(b, Buffer.byteLength(sample.slice(0, i)), `index ${i}`);
      assert.equal(utf8ToUtf16Offset(sample, b), i, `byte ${b}`);
    }
  });

  test.it('gives the documented values for emoji, CJK and surrogate pairs', () => {
    assert.equal(utf16ToUtf8Offset(sample, 1), 1);
    assert.equal(utf16ToUtf8Offset(sample, 3), 5);
    assert.equal(utf16ToUtf8Offset(sample, 5), 9);
    assert.equal(utf16ToUtf8Offset(sample, 6), 11);
    assert.equal(utf16ToUtf8Offset(sample, 8), 15);
    assert.equal(utf16ToUtf8Offset(sample, 9), 16);
  });

  test.it('refuses an index that splits a surrogate pair, or a byte inside a character', () => {
    assert.throws(() => utf16ToUtf8Offset(sample, 2), /splits a surrogate pair/);
    assert.throws(() => utf16ToUtf8Offset(sample, 7), /splits a surrogate pair/);
    assert.throws(() => utf8ToUtf16Offset(sample, 2), /inside a character/); // inside 😀
    assert.throws(() => utf8ToUtf16Offset(sample, 7), /inside a character/); // inside 中
    assert.throws(() => utf8ToUtf16Offset(sample, 12), /inside a character/); // inside 𠀀
    assert.equal(utf8ToUtf16Offset(sample, 6), 4); // after "b": a boundary
    assert.throws(() => utf16ToUtf8Offset(sample, -1), RangeError);
    assert.throws(() => utf16ToUtf8Offset(sample, sample.length + 1), RangeError);
    assert.throws(() => utf8ToUtf16Offset(sample, 99), RangeError);
  });

  test.it('is exact on long mixed texts (the checkpoint path), including pairs across checkpoints', () => {
    const big = ('x😀中é\r\n' + 'ab'.repeat(13) + '🎉').repeat(300);
    for (let i = 0; i <= big.length; i += 1) {
      if (i > 0 && i < big.length && /[\ud800-\udbff]/.test(big[i - 1])) continue;
      const b = utf16ToUtf8Offset(big, i);
      if (b !== Buffer.byteLength(big.slice(0, i))) assert.fail(`index ${i}`);
      if (utf8ToUtf16Offset(big, b) !== i) assert.fail(`byte ${b}`);
    }
  });

  test.it('counts a lone surrogate as 3 bytes, like Buffer.byteLength', () => {
    const lone = 'a\ud800b';
    assert.equal(utf16ToUtf8Offset(lone, 3), Buffer.byteLength(lone));
  });
});

test.describe('createOffsetMap', () => {
  test.it('adds the 3 BOM bytes to every byte offset and maps back', () => {
    const t = 'é😀';
    const map = createOffsetMap(t, { bom: true });
    assert.equal(map.byteOffset(0), 3);
    assert.equal(map.byteOffset(1), 5);
    assert.equal(map.byteOffset(3), 9);
    assert.equal(map.index(5), 1);
    assert.equal(map.index(0), 0);
    assert.throws(() => map.index(1), /inside the BOM/);
    assert.equal(createOffsetMap(t).byteOffset(1), 2);
  });

  test.it('gives 1-based lines (LF, CRLF, lone CR) and code-point columns', () => {
    const t = 'a😀b\r\nc中\rd\ne';
    const map = createOffsetMap(t);
    assert.deepEqual(map.position(0), { line: 1, column: 1 });
    assert.deepEqual(map.position(3), { line: 1, column: 3 }); // after the emoji: one column
    assert.deepEqual(map.position(4), { line: 1, column: 4 }); // the CR of CRLF
    assert.deepEqual(map.position(6), { line: 2, column: 1 });
    assert.deepEqual(map.position(8), { line: 2, column: 3 }); // the lone CR
    assert.deepEqual(map.position(9), { line: 3, column: 1 });
    assert.deepEqual(map.position(11), { line: 4, column: 1 });
    assert.deepEqual(lineColumnAt(t, 3), { line: 1, column: 3 });
  });

  test.it('builds SourceRef ranges with byte offsets and positions', () => {
    const t = 'x = "中文 😀"\n';
    const map = createOffsetMap(t, { bom: true });
    const span = map.span(4, 11);
    assert.deepEqual(span, { start: 7, end: 7 + Buffer.byteLength('"中文 😀"'), line: 1, column: 5, endLine: 1, endColumn: 11 });
    assert.deepEqual(map.positionOfByte(span.end), { line: 1, column: 11 });
    assert.throws(() => map.span(5, 4), RangeError);
  });

  test.it('takes the ASCII fast path for plain text', () => {
    const map = createOffsetMap('abc\ndef');
    assert.equal(map.ascii, true);
    assert.equal(map.byteOffset(5), 5);
    assert.equal(map.index(5), 5);
  });

  test.it('counts code points', () => {
    assert.equal(codePointCount('a😀b', 0, 4), 3);
    assert.equal(codePointCount('中文', 0, 2), 2);
  });
});
