'use strict';
// Unit tests for the renderer's pure logic (src/renderer/logic.js) and its fixtures. The map's
// model (mapmodel.js) has its own tests in map.test.js.
// Run: node --test src/renderer/fixtures/renderer.test.js
// It finds src/renderer/ by itself, so a copy in test/unit/ runs unchanged under npm test.
// No DOM, no Electron, no network. The two tests against the real core scan the test corpus
// (read-only) and a copy of the sample project in a temp folder that is removed afterwards.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * The src/renderer folder, from here or from a copy of this file elsewhere in the project.
 * @returns {string}
 */
function rendererDir() {
  for (let dir = __dirname, i = 0; i < 8; i++, dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'logic.js')) && fs.existsSync(path.join(dir, 'fixtures', 'sample-inventory.js'))) return dir;
    const nested = path.join(dir, 'src', 'renderer');
    if (fs.existsSync(path.join(nested, 'fixtures', 'sample-inventory.js'))) return nested;
  }
  throw new Error('src/renderer not found from ' + __dirname);
}

const RENDERER = rendererDir();
const FIXTURES = path.join(RENDERER, 'fixtures');
const PROJECT_ROOT = path.resolve(RENDERER, '..', '..');
const ui = require(path.join(RENDERER, 'logic.js'));
const project = require(path.join(FIXTURES, 'sample-project.js'));
const inventory = require(path.join(FIXTURES, 'sample-inventory.js'));
const { buildSampleInventory, inventorySource, decodePython, decodeJs, pyDedent, unescapeTemplate } = require(path.join(FIXTURES, 'build-sample.js'));
const { createFakeRc, linesWithBytes } = require(path.join(FIXTURES, 'fake-rc.js'));
const compare = require(path.join(PROJECT_ROOT, 'src', 'core', 'compare.js'));
const catalog = require(path.join(PROJECT_ROOT, 'src', 'core', 'catalog.js'));

const byName = (name, inv = inventory) => {
  const c = inv.calls.find((x) => x.name === name);
  assert.ok(c, 'no call named ' + name);
  return c;
};

/**
 * A view of a whole sample file, split the way an editor (and the fake readSource) does.
 * @param {string} rel
 * @param {{keepCR?: boolean, text?: string}} [opts]
 */
function viewOf(rel, opts = {}) {
  const entry = project.FILES[rel];
  const text = opts.text != null ? opts.text : entry.text;
  const lines = opts.keepCR ? text.split('\n') : text.split(/\r\n|\r|\n/);
  return ui.makeView({ lines, startLine: 1, bom: entry.bom }, entry.newline === '\r\n' ? 2 : 1);
}

/**
 * The text of a view between two positions.
 * @param {object} view
 * @param {{line: number, index: number}} a
 * @param {{line: number, index: number}} b
 */
function textBetween(view, a, b) {
  let out = '';
  for (let line = a.line; line <= b.line; line++) {
    const t = view.lines[line - view.firstLine] || '';
    const from = line === a.line ? a.index : 0;
    const to = line === b.line ? b.index : t.length;
    out += t.slice(from, to);
    if (line < b.line) out += '\n';
  }
  return out;
}

/**
 * The text of bytes [a, b) of a file as an editor shows it (line breaks as LF, no BOM).
 * @param {Buffer} bytes
 * @param {number} a
 * @param {number} b
 */
function bytesText(bytes, a, b) {
  return bytes.slice(a, b).toString('utf8').replace(/^﻿/, '').replace(/\r\n|\r/g, '\n');
}

/**
 * Checks that a mapped segment's highlight covers exactly its bytes in the file.
 * @param {object} view
 * @param {object} seg
 * @param {object} pos  from mapRef
 * @param {Buffer} bytes
 * @param {string} what
 */
function assertExact(view, seg, pos, bytes, what) {
  const src = seg.source;
  const mark = ui.markOf(seg, pos);
  if (seg.type === 'text' && src.literal) {
    assert.equal(textBetween(view, mark.from, mark.to), bytesText(bytes, src.literal.contentStart, src.literal.contentEnd), what);
  } else {
    assert.equal(textBetween(view, mark.from, mark.to), bytesText(bytes, src.start, src.end), what);
  }
}

// ---------------------------------------------------------------- the fixture

test('sample-inventory.js is exactly what build-sample.js builds', () => {
  const file = fs.readFileSync(path.join(FIXTURES, 'sample-inventory.js'), 'utf8');
  assert.equal(file, inventorySource(buildSampleInventory()));
});

test('the sample has every kind of prompt and piece the UI must show', () => {
  const states = new Set(inventory.calls.map((c) => c.verification.state));
  const statuses = new Set(inventory.calls.map((c) => c.prompt.status));
  assert.deepEqual([...states].sort(), ['mismatch', 'unchecked', 'verified']);
  assert.deepEqual([...statuses].sort(), ['complete', 'partial', 'unresolved']);
  const segs = inventory.calls.flatMap((c) => ui.segmentsOf(c).map((x) => x.seg));
  const lits = segs.filter((s) => s.type === 'text' && s.source.literal).map((s) => s.source.literal);
  assert.ok(segs.some((s) => s.sharedBy && s.sharedBy.length), 'a shared segment');
  assert.ok(segs.some((s) => s.type === 'text' && !s.editable && s.source.literal), 'a read-only literal');
  assert.ok(segs.some((s) => s.type === 'text' && !s.editable && !s.source.literal && s.readonlyReason), 'read-only text with no literal (from a JSON file)');
  assert.ok(segs.some((s) => s.type === 'placeholder' && s.origin === 'template-var'), 'a template variable');
  assert.ok(segs.some((s) => s.type === 'dynamic'), 'a dynamic piece');
  assert.ok(lits.some((l) => l.kind === 'file'), 'a whole-file prompt');
  assert.ok(lits.some((l) => l.transforms.includes('crewai')), 'a CrewAI template string');
  assert.ok(lits.some((l) => l.transforms.includes('dedent')), 'a dedent literal');
  assert.ok(inventory.calls.some((c) => c.prompt.parts.some((p) => p.role === '*')), 'a part whose role the scanner left to the messages');
  assert.ok(new Set(inventory.calls.map((c) => ui.dirname(c.file))).size >= 4, 'several folders');
  assert.ok(inventory.calls.some((c) => c.via && c.via.length), 'a wrapper call');
  assert.ok(inventory.calls.some((c) => c.model.value === null), 'a call whose model the scanner didn’t read');
  assert.deepEqual(inventory.issues.map((i) => i.kind).sort(), ['possible-call', 'reader-missed', 'unsupported']);
  assert.ok(inventory.issues.find((i) => i.kind === 'reader-missed').reader2.parts.length, 'Claude’s reading of the missed prompt');
  for (const c of inventory.calls.filter((x) => x.verification.state === 'mismatch')) {
    assert.ok(c.verification.reader2 && c.verification.diff && c.verification.diff.reason, `${c.name}: a mismatch as core/compare.js makes it`);
  }
  assert.deepEqual(inventory.stats, { ...inventory.stats, ...ui.computeStats(inventory) });
});

test('template chunks use TypeScript’s head and tail tokens; f-string fields cover their braces', () => {
  const summary = byName('Summarize thread').prompt.parts[1].segments;
  const bytes = project.bytesOf('web/src/lib/summarize.ts');
  assert.equal(bytes.slice(summary[0].source.start, summary[0].source.end).toString(), '`Conversation:\\n${');
  assert.equal(bytes.slice(summary[2].source.start, summary[2].source.end).toString(), '}\\n\\nSummary:`');
  assert.equal(bytes.slice(summary[1].source.start, summary[1].source.end).toString(), 'thread.transcript');
  const extract = byName('Extract fields').prompt.parts[1].segments;
  assert.equal(project.bytesOf('support/extract.py').slice(extract[1].source.start, extract[1].source.end).toString(), '{ticket.id}');
});

test('sharedBy lists the other calls both ways, never the call itself', () => {
  for (const c of inventory.calls) {
    for (const { seg } of ui.segmentsOf(c)) {
      for (const other of seg.sharedBy || []) {
        assert.notEqual(other, c.id);
        const o = inventory.calls.find((x) => x.id === other);
        assert.ok(ui.segmentsOf(o).some((x) => x.seg.sharedBy && x.seg.sharedBy.includes(c.id)));
      }
    }
  }
});

test('every literal value in the sample decodes from the file bytes exactly', () => {
  let checked = 0;
  for (const c of inventory.calls) {
    for (const { seg } of ui.segmentsOf(c)) {
      if (seg.type !== 'text' || !seg.source.literal) continue;
      const lit = seg.source.literal;
      const raw = project.bytesOf(seg.source.file).slice(lit.contentStart, lit.contentEnd).toString('utf8');
      let value;
      if (lit.kind === 'file') value = lit.lang === 'python' ? raw.replace(/\r\n?/g, '\n') : raw;
      else if (lit.lang === 'python') value = decodePython(raw, { raw: /r/i.test(lit.prefix), fstring: /f/i.test(lit.prefix) });
      else value = decodeJs(raw, { template: lit.quote === '`' });
      for (const t of lit.transforms) value = t === 'dedent' ? pyDedent(value) : t === 'template' ? unescapeTemplate(value) : t === 'crewai' ? value : assert.fail('transform ' + t);
      assert.equal(value, seg.value, `${c.name}: ${JSON.stringify(raw)}`);
      checked++;
    }
  }
  assert.ok(checked >= 40);
});

// ---------------------------------------------------------------- plain words and statuses

test('statusOf: amber, then green/grey for verified, else hollow; the map agrees on needs a look', () => {
  const mk = (state, status) => ({ verification: { state }, prompt: { status } });
  assert.equal(ui.statusOf(mk('mismatch', 'partial')), 'mismatch');
  assert.equal(ui.statusOf(mk('verified', 'complete')), 'verified');
  assert.equal(ui.statusOf(mk('verified', 'partial')), 'partial');
  assert.equal(ui.statusOf(mk('verified', 'unresolved')), 'runtime');
  assert.equal(ui.statusOf(mk('unchecked', 'partial')), 'unchecked');
  assert.equal(ui.statusOf(mk('pending', 'complete')), 'pending');
  assert.equal(ui.statusOf(mk('error', 'complete')), 'error');
  assert.equal(ui.statusOf({ prompt: { status: 'complete' } }), 'unchecked');
  const map = require(path.join(RENDERER, 'mapmodel.js'));
  for (const c of inventory.calls) {
    if (c.prompt.status === 'unresolved') assert.equal(map.callState(c), 'bad', c.name);
    else assert.equal(map.callState(c) === 'look', ui.statusOf(c) === 'mismatch', c.name);
  }
});

test('the header says the status in plain words', () => {
  assert.deepEqual(ui.statusLines(byName('Write reply')).map((l) => l.text), ['Verified: both readers agree']);
  assert.deepEqual(ui.statusLines(byName('Refund agent')).map((l) => [l.text, l.action]), [['Needs a look: the two readers disagree', 'compare']]);
  assert.deepEqual(ui.statusLines(byName('Triage ticket')).map((l) => l.text), [
    'Not checked yet', 'Partly built while your app runs: 1 piece is made at runtime',
  ]);
  assert.deepEqual(ui.statusLines(byName('Escalation note')).map((l) => l.text), [
    'Verified: both readers agree', 'None of its text could be read from the code: it is built while your app runs, or in code the scanner couldn’t follow',
  ]);
  // 'unresolved' only means no text was read: the words never claim the text isn't in the code
  for (const l of ui.statusLines(byName('Escalation note'))) assert.doesNotMatch(l.text, /none of its text is (written )?in the code/i);
  assert.equal(ui.unresolvedWords({ prompt: { status: 'unresolved', parts: [] } }), 'The scanner found no prompt in this call');
  assert.equal(ui.statusLines({ verification: { state: 'unchecked' }, prompt: { status: 'unresolved', parts: [] } })[1].text, 'The scanner found no prompt in this call');
  assert.equal(ui.statusLines({ verification: { state: 'error', message: 'rate limited' }, prompt: { status: 'complete' } })[0].text, 'Couldn’t check: rate limited');
});

test('summary chips follow SPEC wording and hide zero counts', () => {
  assert.deepEqual(ui.summaryItems(ui.computeStats(inventory)).map((i) => i.text),
    ['16 prompts', '11 verified', '2 need a look', '3 built partly at runtime', '3 not checked']);
  assert.deepEqual(ui.summaryItems({ calls: 1, verified: 1, mismatch: 0, partial: 0, unresolved: 0, unchecked: 0 }).map((i) => i.text), ['1 prompt', '1 verified']);
  assert.equal(ui.summaryItems({ calls: 3, verified: 0, mismatch: 1, partial: 0, unresolved: 0, unchecked: 2 })[1].text, '1 needs a look');
  assert.equal(ui.summaryItems({ calls: 2000, verified: 1234, mismatch: 0, partial: 0, unresolved: 0, unchecked: 0 })[0].text, '2,000 prompts');
});

test('roles are plain words, and a part whose role is left to its messages is never given one', () => {
  assert.equal(ui.roleLabel('user'), 'Message from the user');
  assert.equal(ui.roleLabel('system'), 'System');
  assert.equal(ui.roleLabel('expected_output'), 'Expected output');
  assert.equal(ui.roleLabel('tool_call'), 'Tool call');
  assert.equal(ui.roleLabel('*', 'messages'), 'Messages');
  assert.equal(ui.roleLabel('*', 'body.messages'), 'Messages');
  assert.equal(ui.roleLabel('*', 'arg0'), 'Prompt');
  assert.equal(ui.roleLabel('unknown', 'contents'), 'Message');
  assert.equal(ui.roleLabel('constructor'), 'Constructor', 'object keys are not labels');
  for (const role of new Set(catalog.python.concat(catalog.javascript).flatMap((e) => (e.slots || []).map((s) => s.role)))) {
    assert.match(ui.roleLabel(role, 'x'), /^[A-Z][a-z]+( [a-z]+)*$/, role);
  }
});

test('providers and API labels read plainly for every catalog entry', () => {
  assert.equal(ui.providerName('vercel-ai'), 'Vercel AI SDK');
  assert.equal(ui.providerName('aws-bedrock'), 'Amazon Bedrock');
  assert.equal(ui.providerName('newco'), 'Newco');
  assert.equal(ui.apiWords({ provider: 'anthropic', label: 'Anthropic message' }), 'Anthropic message');
  assert.equal(ui.apiWords({ provider: 'vercel-ai', label: 'AI SDK text generation' }), 'AI SDK text generation');
  assert.equal(ui.apiWords({ provider: 'google', label: 'Gemini chat' }), 'Gemini chat');
  assert.equal(ui.apiWords({ provider: 'aws-bedrock', label: 'Bedrock conversation' }), 'Bedrock conversation');
  assert.equal(ui.apiWords({ provider: 'crewai', label: 'Task' }), 'CrewAI · Task');
  assert.equal(ui.apiWords({ provider: 'openai' }), 'OpenAI');
  for (const e of catalog.python.concat(catalog.javascript)) {
    const name = ui.providerName(e.provider);
    assert.ok(!/^[A-Z][a-z]+-[a-z]/.test(name), `${e.provider} has a display name (${name})`);
    const words = ui.apiWords(e);
    assert.ok(words === e.label || words === `${name} · ${e.label}`, e.id);
    assert.ok(words.indexOf('AI SDK') === words.lastIndexOf('AI SDK'), `${e.id}: ${words}`);
  }
});

test('progress reads in plain words', () => {
  assert.equal(ui.progressText({ phase: 'reading', done: 120, total: 340 }), 'Reading 120 of 340 files…');
  assert.equal(ui.progressText({ phase: 'verifying', done: 4, total: 9 }), 'Checking with Claude: 4 of 9 files');
  assert.equal(ui.progressText({ phase: 'verifying', done: 1, total: 1 }), 'Checking with Claude: 1 of 1 file');
  assert.equal(ui.progressText({ phase: 'listing', done: 0, total: 0 }), 'Listing files…');
  assert.equal(ui.progressFraction({ done: 1, total: 4 }), 0.25);
  assert.equal(ui.progressFraction({ done: 0, total: 0 }), null);
});

test('search, filters and folder groups', () => {
  assert.ok(ui.callMatches(byName('Refund agent'), 'billing TEAM'));
  assert.ok(ui.callMatches(byName('Write reply'), 'anthropic reply.py'));
  assert.ok(!ui.callMatches(byName('Write reply'), 'billing team'));
  assert.ok(ui.callMatches(byName('Notes task'), 'tickets'), 'template variables are searchable');
  assert.ok(ui.callMatches(byName('Stream daily digest'), 'newest first'), 'read-only text is searchable');
  const runtime = inventory.calls.filter((c) => ui.passesFilter(c, 'runtime')).map((c) => c.name).sort();
  assert.deepEqual(runtime, ['Escalation note', 'Stream daily digest', 'Triage ticket']);
  assert.equal(inventory.calls.filter((c) => ui.passesFilter(c, 'mismatch')).length, 2);
  const groups = ui.groupByFolder(inventory.calls);
  assert.deepEqual(groups.map((g) => g.folder), ['scripts', 'support', 'web/src/agents', 'web/src/lib', 'web/src/voice', 'workers']);
  assert.equal(groups.reduce((n, g) => n + g.calls.length, 0), inventory.calls.length);
});

test('a check result merges in, and calls it skipped get their old state back', () => {
  const ids = [byName('Triage ticket').id, byName('Tag ticket').id];
  const pending = ui.markPending(inventory, ids);
  assert.equal(ui.verifyState(pending.calls.find((c) => c.id === ids[0])), 'pending');
  assert.equal(ui.verifyState(pending.calls.find((c) => c.name === 'Write reply')), 'verified');
  const merged = ui.settlePending(ui.mergeVerifyResult(pending, {
    calls: [{ id: ids[0], verification: { state: 'verified' } }],
    issues: [{ file: 'support/triage.py', line: 3, kind: 'reader-extra', message: 'x' }],
  }));
  assert.equal(ui.verifyState(merged.calls.find((c) => c.id === ids[0])), 'verified');
  assert.equal(ui.verifyState(merged.calls.find((c) => c.id === ids[1])), 'unchecked', 'restored');
  assert.equal(merged.issues.length, inventory.issues.length + 1);
  assert.equal(merged.stats.verified, inventory.stats.verified + 1);
  const again = ui.mergeVerifyResult(merged, { calls: [{ id: ids[0], verification: { state: 'verified' } }], issues: [] });
  assert.equal(again.issues.length, inventory.issues.length, 'reader issues of a re-checked file are replaced');
  assert.equal(inventory.calls.find((c) => c.id === ids[0]).verification.state, 'unchecked', 'the input is untouched');
});

test('the piece bar describes each kind of piece', () => {
  const extract = byName('Extract fields');
  const voice = extract.prompt.parts[0].segments[0];
  assert.equal(ui.describePiece(voice, { others: ['Write reply'] }).text, 'Also used by 1 other prompt (Write reply). Changing it changes that one too.');
  assert.match(ui.describePiece(voice, { others: ['A', 'B', 'C', 'D'] }).text, /^Also used by 4 other prompts \(A, B and 2 more\)\. Changing it changes them too\.$/);
  const tags = byName('Tag ticket').prompt.parts[0].segments[0];
  assert.deepEqual(ui.describePiece(tags), { tone: 'readonly', text: 'Can’t be edited here: ' + tags.readonlyReason });
  const json = byName('Stream daily digest').prompt.parts[0].segments[2];
  assert.equal(ui.describePiece(json).text, 'Can’t be edited here: from web/src/lib/copy.json, a JSON file');
  assert.equal(ui.describePiece({ ...json, editable: true, readonlyReason: undefined }).tone, 'readonly', 'no literal, nothing to edit');
  assert.equal(ui.describePiece(extract.prompt.parts[1].segments[1]).text, 'Filled in by your code when it runs: ticket.id');
  assert.equal(ui.describePiece(byName('Notes task').prompt.parts[0].segments[1]).text, 'Filled in by the framework from the template variable {tickets}.');
  assert.match(ui.describePiece(byName('Triage ticket').prompt.parts[0].segments[1]).text, /^Built while your app runs \(joined from a list built in a loop\)/);
  assert.match(ui.describePiece(voice, { fileChanged: true }).text, /changed since the scan/);
  assert.equal(ui.describePiece(byName('Router agent').prompt.parts[0].segments[1], { repeats: 2 }).text, 'This text is used 2 times in this prompt. Changing one changes all of them.');
  assert.equal(ui.describePiece(byName('Summarize thread').prompt.parts[1].segments[2]).text, 'Template literal text in web/src/lib/summarize.ts, line 10. Type to change it.');
  assert.equal(ui.describePiece(extract.prompt.parts[0].segments[3]).text, 'A string in support/prompts.py, line 9. Type to change it.');
  assert.equal(ui.describePiece(extract.prompt.parts[1].segments[0]).text, 'Part of an f-string in support/extract.py, line 16. Type to change it.');
  assert.equal(ui.describePiece(null).text, ui.HINT_IDLE);
});

// ---------------------------------------------------------------- offsets and highlights

test('utf8Len agrees with Buffer.byteLength', () => {
  for (const s of ['', 'abc', 'é', '日本語', '😀', 'a😀b', 'x y', '\ud800', 'mixed 🌿 “quotes” 答え']) {
    assert.equal(ui.utf8Len(s), Buffer.byteLength(s, 'utf8'), JSON.stringify(s));
  }
});

test('columns count code points; the UTF-16 fallback counts units', () => {
  const line = 'x = "😀😀" "implicit"';
  // the second literal's opening quote is UTF-16 index 11: code-point column 10, UTF-16 column 12
  assert.equal(line[11], '"');
  assert.equal(ui.columnToIndex(line, 10, 'cp'), 11);
  assert.equal(ui.columnToIndex(line, 12, 'utf16'), 11);
  assert.equal(ui.indexToColumn(line, 11, 'cp'), 10);
  assert.equal(ui.indexToColumn(line, 11, 'utf16'), 12);
  assert.equal(ui.columnToIndex('abc', 4, 'cp'), 3);
  assert.equal(ui.columnToIndex('abc', 5, 'cp'), null);
  assert.equal(ui.columnToIndex('abc', 0, 'cp'), null);
});

test('every segment of the sample maps onto its file exactly (LF, CRLF, BOM, emoji, CJK)', () => {
  let mapped = 0;
  for (const keepCR of [false, true]) {
    for (const c of inventory.calls) {
      for (const { seg } of ui.segmentsOf(c)) {
        const view = viewOf(seg.source.file, { keepCR });
        const pos = ui.mapRef(view, seg.source);
        assert.ok(pos, `${c.name}: ${seg.source.file}:${seg.source.line}`);
        assertExact(view, seg, pos, project.bytesOf(seg.source.file), c.name);
        if (seg.type === 'placeholder') assert.ok(textBetween(view, pos.start, pos.end).includes(seg.expr), 'the source holds the expression');
        mapped++;
      }
    }
  }
  assert.ok(mapped > 100);
});

test('a ref that does not line up exactly maps to nothing (never a guessed highlight)', () => {
  const seg = byName('Write reply').prompt.parts[1].segments[6];
  const view = viewOf('support/reply.py');
  assert.ok(ui.mapRef(view, seg.source));
  assert.equal(ui.mapRef(view, { ...seg.source, column: seg.source.column + 1 }), null, 'column off by one');
  assert.equal(ui.mapRef(view, { ...seg.source, start: seg.source.start + 1 }), null, 'byte off by one');
  assert.equal(ui.mapRef(view, { ...seg.source, endLine: seg.source.endLine + 1 }), null, 'wrong end line');
  assert.equal(ui.mapRef(view, { ...seg.source, literal: { ...seg.source.literal, contentStart: seg.source.start } }), null, 'content over the opening quote');
  assert.equal(ui.mapRef(view, { ...seg.source, literal: { ...seg.source.literal, quote: '\'' } }), null, 'another quote');
  const lf = viewOf('support/reply.py', { text: project.FILES['support/reply.py'].text.replace(/\r\n/g, '\n') });
  lf.nl = lf.nl.map(() => 1);
  assert.equal(ui.mapRef(lf, byName('Write reply').prompt.parts[0].segments[0].source), null, 'the file has other line endings now');
});

test('a literal after emoji maps whether the core counts columns in code points or UTF-16 units', () => {
  const line = 'x = "😀😀" "implicit"';
  const literal = { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: 16, contentEnd: 24, transforms: [], newline: '\n' };
  const cp = { file: 'a.py', start: 15, end: 25, line: 1, column: 10, endLine: 1, endColumn: 20, literal };
  const u16 = { ...cp, column: 12, endColumn: 22 };
  const plain = ui.makeView({ lines: [line], startLine: 1 }, 1);
  const exact = ui.makeView({ lines: [line], startLine: 1, lineStarts: [0], lineEnds: [25] }, 1);
  assert.ok(exact.byteStarts, 'the byte ranges are used');
  for (const view of [plain, exact]) {
    for (const ref of [cp, u16]) {
      const pos = ui.mapRef(view, ref);
      assert.deepEqual(pos && [pos.start.index, pos.contentStart.index, pos.contentEnd.index, pos.end.index], [11, 12, 20, 21]);
    }
    assert.equal(ui.mapRef(view, { ...cp, column: 11 }), null, 'a column that matches neither convention');
    assert.equal(ui.mapRef(view, { ...cp, endColumn: 21 }), null, 'an end column that matches neither convention');
  }
});

test('a string split by format fields maps each stretch; content outside its token maps nothing', () => {
  // "Hi {name}, bye." — text "Hi " [5,8) and ", bye." [14,20) of the token [4,21)
  const line = 'x = "Hi {name}, bye."';
  const lit = (cs, ce) => ({ lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: cs, contentEnd: ce, transforms: ['format'], newline: '\n' });
  const tokenRef = (cs, ce) => ({ file: 'a.py', start: 4, end: 21, line: 1, column: 5, endLine: 1, endColumn: 22, literal: lit(cs, ce) });
  for (const view of [ui.makeView({ lines: [line], startLine: 1 }, 1), ui.makeView({ lines: [line], startLine: 1, lineStarts: [0], lineEnds: [21] }, 1)]) {
    const a = ui.mapRef(view, tokenRef(5, 8));
    const b = ui.mapRef(view, tokenRef(14, 20));
    assert.equal(line.slice(a.contentStart.index, a.contentEnd.index), 'Hi ');
    assert.equal(line.slice(b.contentStart.index, b.contentEnd.index), ', bye.');
    assert.equal(ui.mapRef(view, tokenRef(4, 8)), null, 'content over the quote');
    assert.equal(ui.mapRef(view, tokenRef(14, 21)), null, 'content over the closing quote');
    assert.equal(ui.mapRef(view, tokenRef(8, 5)), null, 'content backwards');
  }
});

test('template chunks map by their own tokens: head, middle and tail', () => {
  const line = 'p(`Hi ${a}, and ${b}!`)';
  const head = { file: 'a.ts', start: 2, end: 8, line: 1, column: 3, endLine: 1, endColumn: 9 };
  const middle = { file: 'a.ts', start: 9, end: 18, line: 1, column: 10, endLine: 1, endColumn: 19 };
  const tail = { file: 'a.ts', start: 19, end: 22, line: 1, column: 20, endLine: 1, endColumn: 23 };
  const lit = (cs, ce) => ({ lang: 'js', kind: 'template-chunk', prefix: '', quote: '`', contentStart: cs, contentEnd: ce, transforms: [], newline: '\n' });
  const view = ui.makeView({ lines: [line], startLine: 1, lineStarts: [0], lineEnds: [23] }, 1);
  const text = (ref) => { const p = ui.mapRef(view, ref); return p && line.slice(p.contentStart.index, p.contentEnd.index); };
  assert.equal(text({ ...head, literal: lit(3, 6) }), 'Hi ');
  assert.equal(text({ ...middle, literal: lit(10, 16) }), ', and ');
  assert.equal(text({ ...tail, literal: lit(20, 21) }), '!');
  const edges = (ref) => ui.literalEdges(view, ref, ui.mapRef(view, ref));
  assert.deepEqual(edges({ ...head, literal: lit(3, 6) }), ['`', '${']);
  assert.deepEqual(edges({ ...middle, literal: lit(10, 16) }), ['}', '${']);
  assert.deepEqual(edges({ ...tail, literal: lit(20, 21) }), ['}', '`']);
  assert.equal(text({ ...head, literal: lit(3, 7) }), null, 'content over the ${');
  assert.equal(text({ ...head, start: 1, column: 2, literal: lit(3, 6) }), null, 'a token that starts on (');
});

test('with main’s per-line byte ranges every sample segment maps exactly; invalid UTF-8 maps nothing', () => {
  let mapped = 0;
  for (const c of inventory.calls) {
    for (const { seg } of ui.segmentsOf(c)) {
      const bytes = project.bytesOf(seg.source.file);
      const view = ui.makeView(linesWithBytes(bytes, 1, 1e6), 1);
      assert.ok(view.byteStarts, seg.source.file);
      const pos = ui.mapRef(view, seg.source);
      assert.ok(pos, `${c.name} ${seg.source.file}:${seg.source.line}`);
      assertExact(view, seg, pos, bytes, c.name);
      const lit = seg.source.literal;
      if (lit && lit.kind === 'file') {
        assert.equal(ui.mapRef(view, { ...seg.source, literal: { ...lit, contentStart: lit.contentStart + 1 } }), null, 'content start off');
        assert.equal(ui.mapRef(view, { ...seg.source, literal: { ...lit, contentEnd: lit.contentEnd - 1 } }), null, 'content end off');
      } else {
        assert.equal(ui.mapRef(view, { ...seg.source, start: seg.source.start + 1 }), null, 'one byte off');
      }
      mapped++;
    }
  }
  assert.ok(mapped > 50);
  const bad = linesWithBytes(Buffer.from([0x61, 0x22, 0xff, 0x22, 0x0a]), 1, 9);
  assert.equal(bad.invalidUtf8, true);
  const view = ui.makeView(bad, 1);
  assert.equal(ui.mapRef(view, { file: 'x', start: 1, end: 4, line: 1, column: 2, endLine: 1, endColumn: 5 }), null);
  assert.equal(ui.posOfByte(ui.makeView({ lines: ['a😀b'], startLine: 1, lineStarts: [0], lineEnds: [6] }, 1), 3), null, 'inside a character');
  assert.equal(ui.indexOfByte('a😀b', 5), 3);
});

test('without byte ranges or a known line break, a ref across CRLF lines maps exactly, or not at all', () => {
  const text = 'call(\r\n  build(x,\r\n    y),\r\n)\r\n';
  const ref = { file: 'a.js', start: text.indexOf('build'), end: text.indexOf('y)') + 2, line: 2, column: 3, endLine: 3, endColumn: 7 };
  const lines = text.split(/\r\n|\r|\n/);
  const guessed = ui.makeView({ lines, startLine: 1 });
  assert.equal(guessed.guessed, true);
  const pos = ui.mapRef(guessed, ref);
  assert.ok(pos, 'tries CRLF when LF doesn’t line up');
  assert.equal(textBetween(guessed, pos.start, pos.end), 'build(x,\n    y)');
  assert.equal(ui.mapRef(ui.makeView({ lines, startLine: 1 }, 1), ref), null, 'told the file is LF, it doesn’t try CRLF');
  assert.equal(ui.mapRef(guessed, { ...ref, column: 4 }), null, 'a wrong column maps to nothing either way');
  const lf = text.replace(/\r\n/g, '\n');
  const lfRef = { ...ref, start: lf.indexOf('build'), end: lf.indexOf('y)') + 2 };
  const lfPos = ui.mapRef(ui.makeView({ lines: lf.split('\n'), startLine: 1 }), lfRef);
  assert.ok(lfPos, 'an LF file maps on the first try');
});

test('byte 0 of a file with a BOM is its first character (whole-file refs and the BOM piece)', () => {
  const bytes = Buffer.from('﻿Hello\nthere\n', 'utf8');
  const whole = { file: 'p.md', start: 0, end: bytes.length, line: 1, column: 1, endLine: 3, endColumn: 1 };
  const empty = { file: 'p.md', start: 0, end: 0, line: 1, column: 1, endLine: 1, endColumn: 1 };
  const withBytes = ui.makeView(linesWithBytes(bytes, 1, 9), 1);
  const plain = ui.makeView({ lines: ['﻿Hello', 'there', ''], startLine: 1 }, 1);
  assert.equal(withBytes.bom, true);
  assert.equal(plain.bom, true, 'a BOM left on line 1 says so too');
  for (const view of [withBytes, plain]) {
    const pos = ui.mapRef(view, whole);
    assert.ok(pos, 'the whole file, with no literal');
    assert.equal(textBetween(view, pos.start, pos.end), 'Hello\nthere\n');
    assert.deepEqual(ui.mapRef(view, empty) && ui.mapRef(view, empty).start, { line: 1, index: 0 });
    const lit = { lang: 'python', kind: 'file', prefix: '', quote: '', contentStart: 3, contentEnd: bytes.length, transforms: [], newline: '\n' };
    assert.ok(ui.mapRef(view, { ...whole, literal: lit }), 'a whole-file literal after the BOM');
  }
  assert.equal(ui.viewByte({ bom: false }, 0), 0);
  assert.equal(ui.viewByte({ bom: true }, 0), 3);
  assert.equal(ui.viewByte({ bom: true }, 5), 5);
});

test('the code view marks a literal’s content, and outlines read-only text that has no literal', () => {
  const at = (line, index) => ({ line, index });
  const pos = { start: at(1, 0), end: at(1, 9), contentStart: at(1, 1), contentEnd: at(1, 8) };
  const text = { type: 'text', editable: true, source: { literal: { kind: 'string' } } };
  assert.deepEqual(ui.markOf(text, pos), { from: at(1, 1), to: at(1, 8), cls: 'hl-text' });
  assert.equal(ui.markOf({ ...text, sharedBy: ['x'] }, pos).cls, 'hl-text is-shared');
  assert.equal(ui.markOf({ ...text, editable: false }, pos).cls, 'hl-text is-readonly');
  const json = { type: 'text', editable: false, source: { file: 'a.ts' } };
  assert.deepEqual(ui.markOf(json, { ...pos, contentStart: null, contentEnd: null }), { from: at(1, 0), to: at(1, 9), cls: 'hl-ref' });
  assert.equal(ui.markOf({ type: 'placeholder', source: {} }, pos).cls, 'hl-value');
  assert.equal(ui.markOf({ type: 'dynamic', source: {} }, pos).cls, 'hl-runtime');
});

test('paintLine gives the first mark each character and keeps runs whole', () => {
  const runs = ui.paintLine('abcdef', [{ from: 1, to: 3, cls: 'a', key: 'k' }, { from: 2, to: 5, cls: 'b' }]);
  assert.deepEqual(runs.map((r) => [r.text, r.cls]), [['a', ''], ['bc', 'a'], ['de', 'b'], ['f', '']]);
});

test('code regions: the call with 6 lines around it, literals, merged per file', () => {
  const regions = ui.codeRegions(byName('Extract fields'));
  assert.deepEqual(regions.map((r) => [r.file, r.startLine, r.endLine]), [['support/extract.py', 4, 26], ['support/prompts.py', 2, 10]]);
  const wrapper = ui.codeRegions(byName('Draft followup'));
  assert.ok(wrapper.some((r) => r.file === 'support/llm.py' && r.roles.includes('ai')), 'a one-step wrapper: its line is the AI call');
  const voice = ui.codeRegions(byName('Start voice session'));
  assert.ok(voice.some((r) => r.file === 'web/src/voice/voice-prompt.md' && r.startLine === 1));
  // the core now points an unread helper result at the call (SPEC 5), so the other-file case is made by hand
  const elsewhere = { file: 'web/src/lib/digest.ts', line: 12, endLine: 14, prompt: { parts: [{ role: 'user', segments: [
    { type: 'dynamic', expr: 'tickets.map(f)', reason: 'built by a function call', source: { file: 'web/src/lib/render.ts', line: 30, column: 2, endLine: 30, endColumn: 16 } }] }] } };
  const digest = ui.codeRegions(elsewhere);
  const render = digest.find((r) => r.file === 'web/src/lib/render.ts');
  assert.deepEqual(render && render.roles, ['runtime'], 'a runtime piece built in another file gets its own region');
  assert.equal(ui.regionLabel(render.roles), 'Built while your app runs');
  assert.equal(ui.regionLabel(['text', 'call']), 'The call');
  assert.equal(ui.regionLabel(['value', 'text']), 'Prompt text');
  assert.equal(ui.regionLabel(['value']), 'Filled in by your code');
});

test('a wrapper chain names every step: the inner steps call the next wrapper, the last one is the AI call', () => {
  // the shape the real core gives for ts-wrappers in test/corpus/projects (Process sample)
  const call = { file: 'ts-wrappers/src/routes/invoices.ts', line: 11, endLine: 11, prompt: { parts: [] },
    via: [{ file: 'ts-wrappers/src/ai/tasks.ts', line: 8, function: 'extractFields' }, { file: 'ts-wrappers/src/ai/llm.ts', line: 10, function: 'callLLM' }] };
  assert.equal(ui.viaWords(call), 'extractFields() → callLLM()');
  const regions = ui.codeRegions(call);
  const label = (file) => { const r = regions.find((x) => x.file === file); return ui.regionLabel(r.roles, r.words); };
  assert.equal(label('ts-wrappers/src/ai/tasks.ts'), 'Inside extractFields(): calls callLLM()');
  assert.equal(label('ts-wrappers/src/ai/llm.ts'), 'The AI call, inside callLLM()');
  assert.equal(label('ts-wrappers/src/routes/invoices.ts'), 'The call');
  const three = { ...call, via: [{ file: 'a.ts', line: 16, function: 'processUpload' }, ...call.via] };
  assert.equal(ui.viaWords(three), 'processUpload() → extractFields() → callLLM()');
  assert.equal(ui.viaWords(three, { short: true }), 'processUpload() → … → callLLM()');
  assert.deepEqual(ui.viaRegionWords(three, 1), { role: 'hop', words: 'Inside extractFields(): calls callLLM()' });
  assert.equal(ui.viaWords({ via: [] }), '');
});

// ---------------------------------------------------------------- the preview encoder (SPEC section 7)

const PY = (extra) => ({ lang: 'python', kind: 'string', prefix: '', quote: '"', transforms: [], newline: '\n', ...extra });
const JS = (extra) => ({ lang: 'js', kind: 'string', prefix: '', quote: '\'', transforms: [], newline: '\n', ...extra });
const TRICKY = ['plain', 'say "hi"', 'it\'s', 'back\\slash', 'two\nlines', 'tab\there', 'braces {x} }{', 'dollar ${x} $ {', 'emoji 🌿 日本', 'ends with "', 'ends with \\\\', 'quote run """ here', '', '\r alone', '100% sure'];

test('Python plain and triple-quoted literals round-trip every tricky value', () => {
  for (const lit of [PY(), PY({ quote: '\'' }), PY({ quote: '"""' }), PY({ quote: '\'\'\'' }), PY({ quote: '"""', newline: '\r\n' })]) {
    for (const v of TRICKY) {
      const enc = ui.previewEncode(v, lit);
      assert.notEqual(enc, null, JSON.stringify([lit.quote, v]));
      if (lit.quote.length === 1) assert.ok(!/[\n\r]/.test(enc), 'single-quoted literals stay on one line');
      assert.equal(decodePython(enc, {}), v, JSON.stringify([lit.quote, v, enc]));
      if (lit.quote.length === 3) assert.ok(!(enc + lit.quote).slice(0, -3).includes(lit.quote) || enc.includes('\\' + lit.quote[0]), 'no early close');
    }
  }
  assert.equal(ui.previewEncode('a\nb', PY({ quote: '"""', newline: '\r\n' })), 'a\r\nb');
  assert.equal(ui.previewEncode('He said "hi"\\', PY()), 'He said \\"hi\\"\\\\');
});

test('f-string chunks double braces; raw strings refuse what they cannot hold', () => {
  const f = PY({ kind: 'fstring-chunk', prefix: 'f' });
  assert.equal(ui.previewEncode('{"score": 0}', f), '{{\\"score\\": 0}}');
  assert.equal(decodePython(ui.previewEncode('{"score": 0}', f), { fstring: true }), '{"score": 0}');
  const raw = PY({ prefix: 'r' });
  assert.equal(ui.previewEncode('\\d+ and \\w', raw), '\\d+ and \\w');
  assert.equal(ui.previewEncode('a "quote"', raw), null);
  assert.equal(ui.previewEncode('escaped \\" quote', raw), 'escaped \\" quote');
  assert.equal(ui.previewEncode('ends \\', raw), null);
  assert.equal(ui.previewEncode('two\nlines', raw), null);
  assert.equal(ui.previewEncode('two\nlines', PY({ prefix: 'r', quote: '"""' })), 'two\nlines');
  assert.equal(ui.previewEncode('{x}', PY({ prefix: 'rf', kind: 'fstring-chunk' })), '{{x}}');
  assert.equal(ui.previewEncode('x', PY({ prefix: 'b' })), null);
});

test('format, template and %-format pieces escape what their fields use, as the core’s inverse does', () => {
  for (const v of TRICKY) {
    const template = ui.previewEncode(v, PY({ transforms: ['template'] }));
    assert.equal(unescapeTemplate(decodePython(template, {})), v, 'template: ' + JSON.stringify(v));
    const format = ui.previewEncode(v, PY({ transforms: ['format'] }));
    assert.equal(unescapeTemplate(decodePython(format, {})), v, 'format: ' + JSON.stringify(v));
    const percent = ui.previewEncode(v, PY({ transforms: ['percent'] }));
    assert.equal(decodePython(percent, {}).replace(/%%/g, '%'), v, 'percent: ' + JSON.stringify(v));
  }
  assert.equal(ui.previewEncode('Keep {braces}', PY({ transforms: ['format'] })), 'Keep {{braces}}');
  assert.equal(ui.previewEncode('{x}', PY({ kind: 'fstring-chunk', prefix: 'f', transforms: ['template'] })), '{{{{x}}}}', 'an f-string read as a template: both escapes');
  assert.equal(ui.previewEncode('100%', PY({ transforms: ['percent'] })), '100%%');
  assert.equal(ui.previewEncode('Answer in French.', JS({ quote: '`', kind: 'template-chunk', transforms: ['template-vars'] })), 'Answer in French.');
  assert.equal(ui.previewEncode('Use {x}', JS({ quote: '`', kind: 'template-chunk', transforms: ['template-vars'] })), null, 'JS template variables: f-string or mustache, so not mirrored');
  for (const t of ['dedent', 'cleandoc', 'strip', 'strip:"\\n"', 'mustache', 'replace:"{x}"', 'something new', 'constructor']) {
    assert.equal(ui.previewEncode('x', PY({ transforms: [t] })), null, t + ' depends on the original text, so the preview shows text instead');
  }
});

test('JS strings and template chunks round-trip every tricky value', () => {
  for (const lit of [JS(), JS({ quote: '"' }), JS({ quote: '`', kind: 'template-chunk' }), JS({ quote: '`', kind: 'template-chunk', newline: '\r\n' })]) {
    for (const v of TRICKY.concat(['line sep', 'back`tick'])) {
      const enc = ui.previewEncode(v, lit);
      assert.notEqual(enc, null);
      const decoded = lit.quote === '`' ? decodeJs(enc, { template: true }) : decodeJs(enc.replace(/\\u2028/g, ' ').replace(/\\u2029/g, ' '), {});
      assert.equal(decoded, v, JSON.stringify([lit.quote, v, enc]));
    }
  }
  assert.equal(ui.previewEncode('a`b${c}', JS({ quote: '`' })), 'a\\`b\\${c}');
  assert.equal(ui.previewEncode('it\'s\n', JS()), 'it\\\'s\\n');
});

test('whole-file prompts are written with the file’s own line endings', () => {
  const lit = { lang: 'js', kind: 'file', prefix: '', quote: '', transforms: [], newline: '\r\n' };
  assert.equal(ui.previewEncode('a\nb\r\nc\n', lit), 'a\r\nb\r\nc\r\n');
});

// ---------------------------------------------------------------- diffs and the comparison

test('diffSeq turns one sequence into the other, in order', () => {
  const rand = (n, seed) => { let s = seed; return Array.from({ length: n }, () => { s = (s * 1103515245 + 12345) % 2147483648; return 'abcde'[s % 5]; }); };
  for (let k = 0; k < 60; k++) {
    const a = rand(k % 23, k + 1);
    const b = rand((k * 7) % 19, k + 99);
    const ops = ui.diffSeq(a, b);
    const rebuilt = [];
    let aiPos = 0;
    let biPos = 0;
    for (const op of ops) {
      assert.equal(op.a[0], aiPos);
      assert.equal(op.b[0], biPos);
      if (op.type === 'equal') assert.deepEqual(a.slice(...op.a), b.slice(...op.b));
      if (op.type !== 'delete') rebuilt.push(...b.slice(...op.b));
      aiPos = op.a[1];
      biPos = op.b[1];
    }
    assert.equal(aiPos, a.length);
    assert.deepEqual(rebuilt, b);
  }
});

test('charDiff marks exactly the inserted space', () => {
  const d = ui.charDiff('asking.Anything', 'asking. Anything');
  assert.deepEqual(d.a, [{ text: 'asking.Anything', changed: false }]);
  assert.deepEqual(d.b, [{ text: 'asking.', changed: false }, { text: ' ', changed: true }, { text: 'Anything', changed: false }]);
  const rows = ui.lineDiff(['a', 'b', 'c'], ['a', 'B', 'c'], 10);
  assert.deepEqual(rows.map((r) => r.type + (r.oldLine || '')), ['same10', 'del11', 'add', 'same12']);
});

test('Compare marks the missing space in the Refund agent and says what differs, from the check’s own diff', () => {
  const call = byName('Refund agent');
  const scanner = ui.scannerReading(call);
  const claude = ui.claudeReading(call.verification);
  const pairs = ui.pairReadings(scanner, claude);
  assert.equal(pairs.length, 1);
  const res = ui.compareParts(...pairs[0]);
  assert.equal(res.same, false);
  assert.deepEqual(res.b.filter((r) => r.changed).map((r) => r.text), [' ']);
  assert.ok(res.a.some((r) => r.gap), 'the scanner side shows where it differs');
  assert.equal(ui.differenceWords(call.verification, scanner, claude), 'In Instructions, the text differs (marked below).');
  const score = byName('Score answer');
  const s2 = ui.compareParts(...ui.pairReadings(ui.scannerReading(score), ui.claudeReading(score.verification))[0]);
  assert.deepEqual(s2.b.filter((r) => r.changed).map((r) => r.text), ['{', '}']);
  assert.equal(ui.differenceWords({ diff: { reason: 'missing-call' } }, [], null), 'Claude didn’t list this call, so the two readers disagree.');
  assert.equal(ui.differenceWords({ diff: { reason: 'role', scanner: { role: 'system' }, reader2: { role: 'user' } } }, [], []), 'A part has a different role: System for the scanner, Message from the user for Claude.');
});

test('Compare pairs parts and matches values like the second reader', () => {
  const a = { role: 'user', pieces: [{ kind: 'text', text: 'Hi ' }, { kind: 'value', expr: 'user.name' }] };
  const read = (pieces, role = 'user') => ({ role, pieces });
  assert.equal(ui.compareParts(a, read([{ kind: 'text', text: 'Hi ' }, { kind: 'value', expr: '{ user.name }' }])).same, true);
  assert.equal(ui.compareParts(a, read([{ kind: 'text', text: 'Hi ' }, { kind: 'value', expr: 'user.email' }])).same, false);
  const dyn = { role: 'user', pieces: [{ kind: 'text', text: 'Hi ' }, { kind: 'value', expr: 'f()', dynamic: true }] };
  const two = ui.compareParts(dyn, read([{ kind: 'text', text: 'Hi ' }, { kind: 'value', expr: 'first' }, { kind: 'value', expr: 'last' }]));
  assert.equal(two.same, true, 'a runtime piece matches two values');
  assert.ok(two.a.concat(two.b).every((r) => !r.changed), 'and nothing is marked');
  assert.equal(ui.normExpr('${ a . b }'), 'a.b');
  assert.equal(ui.normExpr('{{name}}'), 'name');
  assert.equal(ui.normExpr('{a} + {b}'), '{a}+{b}', 'braces that don’t wrap the whole expression stay');
  assert.ok(ui.rolesMatch('human', 'user') && ui.rolesMatch('*', 'system') && !ui.rolesMatch('system', 'user'));
  // field parts pair by role, turns of a conversation in order
  const s = [{ role: 'goal', slot: 'goal', index: 0, pieces: [{ kind: 'text', text: 'G' }] }, { role: 'role', slot: 'role', index: 1, pieces: [{ kind: 'text', text: 'R' }] }];
  const c = [{ role: 'role', slot: 'role', index: 0, pieces: [{ kind: 'text', text: 'R' }] }, { role: 'goal', slot: 'goal', index: 1, pieces: [{ kind: 'text', text: 'G' }] }];
  assert.ok(ui.readingsAgree(s, c), 'goal and role in another order still agree');
  assert.equal(ui.claudeReading({ state: 'mismatch' }), null);
  assert.deepEqual(ui.claudeReading({ reader2: { parts: [{ role: 'user', slot: 'x', pieces: [{ kind: 'text', text: '' }] }] } }), [], 'empty parts don’t count');
});

test('the Compare rules give core/compare.js’s verdict on many readings', () => {
  const texts = ['Hello', 'Hello ', 'hello', '', 'Hi {x}', '🌿'];
  const roles = ['system', 'user', 'human', 'instructions', 'goal', '*'];
  let seed = 7;
  const pick = (list) => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[seed % list.length]; };
  let agreed = 0;
  for (let k = 0; k < 400; k++) {
    const segs = () => Array.from({ length: 1 + (k % 3) }, (_, i) => {
      if (i % 2 === 0) return { type: 'text', value: pick(texts) };
      return pick([0, 1]) ? { type: 'placeholder', expr: pick(['a', 'b.c', '{a}']) } : { type: 'dynamic', expr: 'f()', reason: 'built by a function call' };
    });
    const prompt = { parts: Array.from({ length: 1 + (k % 2) }, () => ({ role: pick(roles), slot: 'messages', segments: segs() })) };
    const reading = {
      line: 1, api: 'x',
      parts: prompt.parts.map((p) => ({
        role: pick([p.role, pick(roles)]), slot: p.slot,
        pieces: p.segments.flatMap((s) => {
          if (s.type === 'text') return [{ kind: 'text', text: pick([s.value, s.value, pick(texts)]) }];
          if (s.type === 'dynamic') return Array.from({ length: pick([1, 2]) }, () => ({ kind: 'value', expr: pick(['g()', 'h']) }));
          return [{ kind: 'value', expr: pick([s.expr, ` ${s.expr} `, '${' + s.expr + '}', 'other']) }];
        }),
      })),
    };
    const theirs = compare.comparePrompt(prompt, reading).equal;
    const ours = ui.readingsAgree(ui.scannerReading({ prompt }), ui.claudeReading({ reader2: reading }));
    assert.equal(ours, theirs, JSON.stringify({ prompt, reading }));
    if (theirs) agreed++;
  }
  assert.ok(agreed > 40 && agreed < 360, 'both verdicts are exercised: ' + agreed);
});

// ---------------------------------------------------------------- the edit model

test('one piece per literal; a repeated separator is one piece in two places', () => {
  const pieces = ui.piecesOf(byName('Router agent'));
  assert.equal(pieces.size, 4);
  const sep = [...pieces.values()].find((p) => p.value === '\n');
  assert.deepEqual(sep.places, [{ part: 0, index: 1 }, { part: 0, index: 3 }]);
  assert.ok(ui.isLineBreakOnly(sep.value));
  assert.ok(!ui.isLineBreakOnly('  '));
  assert.ok(!ui.isLineBreakOnly('a\n'));
});

test('Save sends [{ source, newValue }] per file with the file’s scanned sha256', () => {
  const pieces = ui.piecesOf(byName('Extract fields'));
  const list = [...pieces.values()];
  list[0].value += ' Be kind.';
  list[1].value = '\n';
  list[3].value = 'Use null when unsure.';
  const dirty = ui.dirtyPieces(pieces);
  assert.equal(dirty.length, 3);
  const batches = ui.saveBatches(dirty, inventory);
  assert.deepEqual(batches.map((b) => b.file), ['support/prompts.py', 'support/extract.py']);
  assert.equal(batches[0].sha, inventory.files.find((f) => f.path === 'support/prompts.py').sha256);
  assert.deepEqual(batches[0].edits.map((e) => e.newValue), [list[0].value, 'Use null when unsure.']);
  assert.equal(batches[0].edits[0].source, list[0].source);
  const md = ui.piecesOf(byName('Start voice session'));
  [...md.values()][0].value = 'Hello';
  const mdBatch = ui.saveBatches(ui.dirtyPieces(md), inventory);
  const mdFile = byName('Start voice session').prompt.parts.flatMap((p) => p.segments).find((x) => x.source && x.source.literal && x.source.literal.kind === 'file').source.file;
  assert.equal(mdBatch[0].file, mdFile);
  assert.ok(!inventory.files.some((f) => f.path === mdFile), 'a text file the code reads is not in inventory.files');
  const listed = inventory.textFiles.find((t) => t.path === mdFile);
  assert.match(listed.sha256, /^[0-9a-f]{64}$/);
  assert.equal(mdBatch[0].sha, listed.sha256, 'a text file the code reads is saved against its scan-time hash (inventory.textFiles), never a hash read later');
  assert.equal(ui.scannedSha(inventory, mdFile), listed.sha256);
  assert.equal(ui.textFileHashes(inventory).get(mdFile), listed.sha256);
  const unknown = { ...inventory, textFiles: [] };
  assert.equal(ui.saveBatches(ui.dirtyPieces(md), unknown)[0].sha, null, 'no scan-time hash: no hash at all, so main refuses the save');
  assert.equal(ui.scannedSha({ ...inventory, textFiles: undefined }, mdFile), null);
});

test('unsaved edits carry over a rescan only where the file still holds the same text', () => {
  const call = byName('Refund agent');
  const pieces = ui.piecesOf(call);
  const first = [...pieces.values()][0];
  first.value = 'Approve refunds under $20.';
  const kept = ui.carryOver(ui.dirtyPieces(pieces), call);
  assert.deepEqual(kept, { kept: [{ key: first.key, value: 'Approve refunds under $20.' }], dropped: 0 });
  const changed = JSON.parse(JSON.stringify(call));
  changed.prompt.parts[0].segments[0].value = 'Something else';
  assert.deepEqual(ui.carryOver(ui.dirtyPieces(pieces), changed), { kept: [], dropped: 1 });
  assert.deepEqual(ui.carryOver(ui.dirtyPieces(pieces), null), { kept: [], dropped: 1 });
});

test('typing input: what is inserted, what a key deletes, how undo groups', () => {
  assert.equal(ui.insertedText('insertFromPaste', null, 'a\r\nb\rc'), 'a\nb\nc');
  assert.equal(ui.insertedText('insertParagraph', null, null), '\n');
  assert.equal(ui.insertedText('insertLineBreak', null, null), '\n');
  assert.equal(ui.insertedText('insertText', 'x', null), 'x');
  assert.equal(ui.insertedText('formatBold', null, null), null);
  assert.deepEqual(ui.deletionRange('deleteContentBackward', 'abc', 0), { start: 0, end: 0 });
  assert.deepEqual(ui.deletionRange('deleteContentBackward', 'a😀', 3), { start: 1, end: 3 });
  assert.deepEqual(ui.deletionRange('deleteContentForward', 'abc', 3), { start: 3, end: 3 });
  assert.deepEqual(ui.deletionRange('deleteWordBackward', 'one two  ', 9), { start: 4, end: 9 });
  assert.deepEqual(ui.deletionRange('deleteWordForward', 'one two', 0), { start: 0, end: 3 });
  assert.deepEqual(ui.deletionRange('deleteSoftLineBackward', 'ab\ncd', 5), { start: 3, end: 5 });
  assert.equal(ui.changeEnd('hello world', 'hello brave world'), 11);
  assert.equal(ui.changeEnd('abc', 'abc'), 3);
  const t = Date.now();
  assert.ok(ui.continuesTyping({ kind: 'insertText', at: t, caret: 4 }, 'insertText', 4, 4, t + 100));
  assert.ok(!ui.continuesTyping({ kind: 'insertText', at: t, caret: 4 }, 'insertText', 2, 2, t + 100));
  assert.ok(!ui.continuesTyping({ kind: 'insertText', at: t, caret: 4 }, 'insertText', 4, 4, t + 5000));
  assert.ok(ui.continuesTyping({ kind: 'deleteContentBackward', at: t, caret: 4 }, 'deleteContentBackward', 3, 4, t + 10));
});

test('Settings words about the key come from getSettings (which never holds the key)', () => {
  assert.equal(ui.keyWords({ hasKey: false }).tone, '');
  assert.match(ui.keyWords({ hasKey: true, keySource: 'saved' }).text, /^A key is saved, encrypted on this computer/);
  assert.match(ui.keyWords({ hasKey: true, keySource: 'env' }).text, /ANTHROPIC_API_KEY/);
  assert.deepEqual(ui.keyWords({ hasKey: false, keyProblem: 'The saved API key can’t be read on this computer.' }),
    { tone: 'bad', text: 'The saved API key can’t be read on this computer.' });
  assert.equal(ui.keyWords({ hasKey: true, keySource: 'session', keyProblem: 'Kept until it closes.' }).tone, 'bad');
});

test('save errors are plain, say nothing was written, and offer a new scan when the scan is the problem', () => {
  assert.match(ui.saveErrorText('a.py', { code: 'FILE_CHANGED' }), /changed since the scan.*Nothing was written\.$/);
  assert.match(ui.saveErrorText('a.py', { code: 'CANNOT_ENCODE', message: 'raw string' }), /exactly \(raw string\)\. Nothing was written\.$/);
  assert.match(ui.saveErrorText('a.py', { code: 'VERIFY_FAILED' }), /nothing was written\.$/);
  assert.equal(ui.saveErrorText('a.py', { code: 'NOT_SCANNED', message: 'Scan this project before saving.' }), 'Couldn’t save a.py: Scan this project before saving. Nothing was written.');
  assert.equal(ui.saveErrorText('a.py', { message: 'disk full' }), 'Couldn’t save a.py: disk full. Nothing was written.');
  assert.equal(ui.saveErrorText('a.py', {}), 'Couldn’t save a.py. Nothing was written.');
  const unknown = ui.saveErrorText('a.py', { code: 'SAVE_UNKNOWN', message: 'Saving stopped unexpectedly, so the file may or may not have changed. Scan again to check it.' });
  assert.ok(!unknown.includes('Nothing was written'), 'never claims nothing was written when that isn’t known');
  for (const code of ['FILE_CHANGED', 'SAVE_UNKNOWN', 'NOT_SCANNED', 'UNKNOWN_SOURCE', 'STALE']) assert.ok(ui.saveNeedsRescan({ code }), code);
  for (const code of ['CANNOT_ENCODE', 'VERIFY_FAILED', 'BUSY', 'NOT_EDITABLE', 'INVALID_INPUT']) assert.ok(!ui.saveNeedsRescan({ code }), code);
  assert.equal(ui.joinWords(['a', 'b', 'c']), 'a, b and c');
  assert.equal(ui.timeAgo(Date.now() - 2 * 86400e3), '2 days ago');
  assert.equal(ui.timeAgo('not a date'), '');
});

// ---------------------------------------------------------------- the fake bridge saves like the real one

test('fake saveEdits splices the literal, moves every later offset, and refuses stale or unencodable edits', async () => {
  const rc = createFakeRc({});
  const inv = await rc.scan(inventory.root);
  const call = byName('Summarize thread', inv);
  const style = call.prompt.parts[0].segments[0];
  const sha = inv.files.find((f) => f.path === 'web/src/lib/prompts.ts').sha256;
  const newValue = 'Summarise it 🌿 with `ticks` and ${braces}\nin two lines.';
  assert.deepEqual(await rc.saveEdits(inv.root, 'web/src/lib/prompts.ts', [{ source: style.source, newValue }], 'stale'),
    { ok: false, code: 'FILE_CHANGED', message: 'the file changed since the scan; scan again' });
  const res = await rc.saveEdits(inv.root, 'web/src/lib/prompts.ts', [{ source: style.source, newValue }], sha);
  assert.equal(res.ok, true);
  const after = res.inventory;
  const text = rc._file('web/src/lib/prompts.ts');
  assert.ok(text.startsWith('﻿'), 'the BOM is kept');
  const newStyle = byName('Summarize thread', after).prompt.parts[0].segments[0];
  assert.equal(newStyle.value, newValue);
  assert.equal(byName('Stream daily digest', after).prompt.parts[0].segments[0].value, newValue, 'the shared copy changed too');
  assert.equal(byName('Summarize thread', after).verification.state, 'unchecked');
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const view = ui.makeView({ lines, startLine: 1, bom: true }, 1);
  for (const c of after.calls) {
    for (const { seg } of ui.segmentsOf(c)) {
      if (seg.source.file !== 'web/src/lib/prompts.ts') continue;
      const pos = ui.mapRef(view, seg.source);
      assert.ok(pos, 'still lines up after the edit');
      assert.equal(decodeJs(textBetween(view, pos.contentStart, pos.contentEnd), { template: seg.source.literal.quote === '`' }), seg.value);
    }
  }
  const bad = await rc.saveEdits(inv.root, 'workers/onboarding.py', [{ source: byName('Onboarding agent', after).prompt.parts[0].segments[0].source, newValue: 'x' }],
    after.files.find((f) => f.path === 'workers/onboarding.py').sha256);
  assert.equal(bad.code, 'CANNOT_ENCODE', 'a dedent literal: the fake doesn’t guess the inverse');
});

test('fake saveEdits in a CRLF file keeps CRLF and moves the call below the edit', async () => {
  const rc = createFakeRc({});
  const inv = await rc.scan(inventory.root);
  const call = byName('Write reply', inv);
  const seg = call.prompt.parts[1].segments[6];
  const sha = inv.files.find((f) => f.path === 'support/reply.py').sha256;
  const res = await rc.saveEdits(inv.root, 'support/reply.py', [{ source: seg.source, newValue: 'Sign off as\n“Acme” 🌿' }], sha);
  assert.equal(res.ok, true);
  const text = rc._file('support/reply.py');
  assert.ok(!/[^\r]\n/.test(text), 'every line still ends with CRLF');
  assert.ok(text.includes('"Sign off as\\n“Acme” 🌿"'), 'a newline in a one-line string is written as \\n');
  const moved = byName('Write reply', res.inventory).prompt.parts[1].segments[6];
  const view = ui.makeView({ lines: text.split(/\r\n/), startLine: 1 }, 2);
  const pos = ui.mapRef(view, moved.source);
  assert.ok(pos);
  assert.equal(decodePython(textBetween(view, pos.contentStart, pos.contentEnd), {}), 'Sign off as\n“Acme” 🌿');
});

test('the fake second reader needs a key, answers like core/compare.js, and reads an edited prompt as verified', async () => {
  const rc = createFakeRc({});
  await assert.rejects(rc.verify(inventory.root), /No Anthropic API key/);
  const keyed = createFakeRc({ hasKey: true });
  const res = await keyed.verify(inventory.root, [byName('Refund agent').id, byName('Triage ticket').id]);
  const refund = res.calls.find((c) => c.id === byName('Refund agent').id).verification;
  const triage = res.calls.find((c) => c.id === byName('Triage ticket').id).verification;
  assert.equal(refund.state, 'mismatch');
  assert.equal(triage.state, 'verified');
  assert.ok(triage.reader2 && triage.reader2.parts.length === 2 && triage.reader2.model, 'a reading kept as the real check keeps it');
  const settings = await keyed.setSettings({ apiKey: '' });
  assert.deepEqual(settings, { hasKey: false, discoveryOnScan: true, verifyOnScan: false, view: 'list', theme: 'stone', zoom: 0.9 });
  assert.ok(!JSON.stringify(keyed._log()).includes('sk-'), 'keys are never logged');
});

// ---------------------------------------------------------------- against the real core

/**
 * Scans a folder with the real core, or returns the error when the core can't scan at all
 * (another member's work in progress); the caller reports that as a skip, never as a pass.
 * @param {string} root
 * @returns {Promise<{inv?: object, error?: Error}>}
 */
async function scanWithCore(root) {
  try {
    const core = require(path.join(PROJECT_ROOT, 'src', 'core', 'index.js'));
    return { inv: await core.scanProject(root, { verify: false }) };
  } catch (error) {
    return { error };
  }
}

test('every SourceRef the real core gives for the test corpus lines up exactly in the code view', async (t) => {
  const corpus = path.join(PROJECT_ROOT, 'test', 'corpus');
  const roots = [path.join(corpus, 'python'), path.join(corpus, 'js')];
  const projects = path.join(corpus, 'projects');
  if (fs.existsSync(projects)) for (const p of fs.readdirSync(projects)) roots.push(path.join(projects, p));
  let mapped = 0;
  for (const root of roots.filter((r) => fs.existsSync(r))) {
    const { inv, error } = await scanWithCore(root);
    if (error) { t.skip(`core/index.js could not scan ${path.relative(PROJECT_ROOT, root)}: ${error.message}`); return; }
    const files = new Map();
    for (const c of inv.calls) {
      for (const { seg } of ui.segmentsOf(c)) {
        const src = seg.source;
        if (!files.has(src.file)) files.set(src.file, fs.readFileSync(path.join(root, src.file)));
        const bytes = files.get(src.file);
        // the line break as the code view knows it: from any literal of the call in that file
        const known = ui.segmentsOf(c).map((x) => x.seg.source).find((s) => s.file === src.file && s.literal && s.literal.newline);
        const nl = known ? (known.literal.newline === '\r\n' ? 2 : 1) : null;
        const exact = ui.makeView(linesWithBytes(bytes, 1, 1e7), nl);
        const decoded = bytes.slice(exact.bom ? 3 : 0).toString('utf8').split(/\r\n|\r|\n/);
        const plain = ui.makeView({ lines: decoded, startLine: 1, bom: exact.bom }, nl);
        const where = `${path.relative(corpus, root)}/${src.file}:${src.line}:${src.column} (${seg.type}${src.literal ? ' ' + src.literal.kind : ''})`;
        const a = ui.mapRef(exact, src);
        const b = ui.mapRef(plain, src);
        assert.ok(a, 'with byte ranges: ' + where);
        assert.ok(b, 'with lines only: ' + where);
        assert.deepEqual(a, b, 'both ways agree: ' + where);
        assertExact(exact, seg, a, bytes, where);
        mapped++;
      }
    }
  }
  assert.ok(mapped > 300, 'mapped ' + mapped);
});

test('the sample’s SourceRefs are the ones the real core gives for the same code (fixture drift)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-sample-'));
  try {
    for (const rel of Object.keys(project.FILES)) {
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), project.bytesOf(rel));
    }
    const { inv, error } = await scanWithCore(dir);
    if (error) { t.skip('core/index.js could not scan the sample: ' + error.message); return; }
    const key = (s) => [s.source.file, s.type, s.source.start, s.source.end, s.source.literal ? s.source.literal.contentStart : '', s.source.literal ? s.source.literal.contentEnd : ''].join('|');
    const coreSegs = new Map(inv.calls.flatMap((c) => ui.segmentsOf(c).map((x) => [key(x.seg), x.seg])));
    const coreFailed = new Set(inv.calls.filter((c) => ui.segmentsOf(c).some((x) => x.seg.type === 'dynamic' && /^Iris could not read this part/.test(x.seg.reason))).map((c) => `${c.file}:${c.line}`));
    let same = 0;
    for (const c of inventory.calls) {
      const core = inv.calls.find((x) => x.file === c.file && x.line === c.line && x.column === c.column);
      assert.ok(core, `the core finds ${c.name} at ${c.file}:${c.line}:${c.column}`);
      assert.deepEqual([core.api.id, core.endLine, core.prompt.parts.length], [c.api.id, c.endLine, c.prompt.parts.length], c.name);
      if (coreFailed.has(`${c.file}:${c.line}`)) { t.diagnostic(`the core could not read ${c.name} (${c.file}:${c.line}); its segments are not compared`); continue; }
      for (const { seg } of ui.segmentsOf(c)) {
        const theirs = coreSegs.get(key(seg));
        assert.ok(theirs, `${c.name}: the core has no ${seg.type} at ${key(seg)}`);
        const pick = (s) => ({ pos: [s.source.line, s.source.column, s.source.endLine, s.source.endColumn], value: s.value, expr: s.expr, origin: s.origin,
          literal: s.source.literal && ['lang', 'kind', 'prefix', 'quote', 'transforms', 'newline'].map((k) => s.source.literal[k]) });
        assert.deepEqual(pick(seg), pick(theirs), `${c.name}: ${key(seg)}`);
        same++;
      }
    }
    assert.ok(same >= 40, 'compared ' + same + ' segments');
    const scannerIssues = inventory.issues.filter((i) => !i.kind.startsWith('reader-')).map((i) => [i.file, i.line, i.kind, i.message]);
    assert.deepEqual(inv.issues.map((i) => [i.file, i.line, i.kind, i.message]), scannerIssues, 'the scanner’s issues, in its words');
    assert.deepEqual(inv.files.map((f) => [f.path, f.sha256, f.ai]), inventory.files.map((f) => [f.path, f.sha256, f.ai]), 'files, hashes and which matter for AI');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- fix-app findings

/**
 * A text segment of a hand-made call.
 * @param {string} value
 * @param {object} [over]  fields of the segment, or of its source (source: {...})
 * @returns {object}
 */
function textSeg(value, over = {}) {
  const source = {
    file: 'app.py', start: 10, end: 18, line: 2, column: 5, endLine: 2, endColumn: 13,
    literal: { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: 11, contentEnd: 17, transforms: ['strip'], newline: '\n' },
    ...(over.source || {}),
  };
  const seg = { type: 'text', value, source, editable: true, ...over };
  seg.source = source;
  return seg;
}

const callOf = (id, segments) => ({ id, name: id, file: 'app.py', line: 7, prompt: { status: 'complete', parts: [{ slot: 'system', role: 'system', segments }] }, verification: { state: 'unchecked' } });

test('one literal read two ways is locked, and each place shows its own reading (B4)', () => {
  // (A + "|" + A).strip() with A = "  hi  ": the program sends "hi  |  hi"
  const sep = textSeg('|', { source: { start: 30, end: 33, literal: { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: 31, contentEnd: 32, transforms: ['strip'], newline: '\n' } } });
  const a1 = textSeg('hi  ');
  const a2 = textSeg('  hi');
  const call = callOf('b4', [a1, sep, a2]);
  const locks = ui.lockedPieces([call]);
  const pieces = ui.piecesOf(call, locks);
  const twoWays = 'This text is read in more than one way, so it can’t be edited here.';
  // each reading is its own piece, so every place shows (and holds) the text sent there
  assert.deepEqual([...pieces.values()].map((p) => [p.value, p.places, p.locked]), [
    ['hi  ', [{ part: 0, index: 0 }], twoWays], ['|', [{ part: 0, index: 1 }], null], ['  hi', [{ part: 0, index: 2 }], twoWays],
  ]);
  assert.equal([...pieces.keys()][2], ui.pieceKey(a1.source) + '#2');
  const at = (i) => ui.pieceAt(pieces, call.prompt.parts[0].segments[i], 0, i);
  assert.deepEqual([0, 1, 2].map((i) => ui.shownValue(at(i), call.prompt.parts[0].segments[i])), ['hi  ', '|', '  hi'], 'what the program sends');
  assert.equal(at(2).key, ui.pieceKey(a1.source) + '#2');
  assert.equal(ui.pieceAt(pieces, a1, 0, 5), null, 'no piece at a place the call doesn’t have');
  const a = at(0);
  assert.equal(ui.piecesOf(call).get(a.key).locked, a.locked, 'without locks, the call’s own reading decides');
  // an edit of a locked piece is never carried over a rescan
  a.value = 'changed';
  assert.deepEqual(ui.carryOver([a], call), { kept: [], dropped: 1 });
  assert.equal(ui.describePiece(a1, { locked: a.locked }).text, 'Can’t be edited here: This text is read in more than one way, so it can’t be edited here.');
});

test('the lock rule is main’s: every place in every prompt must be editable and read the same', () => {
  const same = [callOf('x', [textSeg('Be kind.')]), callOf('y', [textSeg('Be kind.')])];
  assert.equal(ui.lockedPieces(same).size, 0, 'a shared literal read alike stays editable');
  const twoWays = [callOf('x', [textSeg('Be kind.')]), callOf('y', [textSeg('Be kind')])];
  assert.deepEqual([...ui.lockedPieces(twoWays).values()], ['This text is read in more than one way, so it can’t be edited here.']);
  const readOnly = [callOf('x', [textSeg('Be kind.')]), callOf('y', [textSeg('Be kind.', { editable: false, readonlyReason: 'dedent can’t be undone exactly' })])];
  assert.deepEqual([...ui.lockedPieces(readOnly).values()], ['dedent can’t be undone exactly'], 'one read-only place locks it everywhere, with its reason');
  const pieces = ui.piecesOf(readOnly[0], ui.lockedPieces(readOnly));
  assert.equal([...pieces.values()][0].locked, 'dedent can’t be undone exactly');
  // in the sample, a lock only ever falls on a literal some place reads read-only or differently
  const locks = ui.lockedPieces(inventory.calls);
  for (const key of locks.keys()) {
    const readings = inventory.calls.flatMap((c) => ui.segmentsOf(c)).map((x) => x.seg).filter((s) => s.type === 'text' && s.source && ui.pieceKey(s.source) === key);
    assert.ok(readings.some((s) => !s.editable) || new Set(readings.map((s) => s.value)).size > 1, key);
  }
});

test('the B4 case read by the real core: the editor shows what the program sends, read-only', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-b4-'));
  try {
    fs.writeFileSync(path.join(dir, 'app.py'), [
      'import anthropic', '', 'A = "  hi  "', 'client = anthropic.Anthropic()', '', 'def ask(q):',
      '    return client.messages.create(model="claude-x", max_tokens=10, system=(A + "|" + A).strip(), messages=[{"role": "user", "content": q}])', '',
    ].join('\n'));
    const { inv, error } = await scanWithCore(dir);
    if (error) { t.skip('core/index.js could not scan: ' + error.message); return; }
    const call = inv.calls.find((c) => c.prompt.parts.some((p) => p.slot === 'system'));
    const segs = call.prompt.parts.find((p) => p.slot === 'system').segments;
    const sent = segs.map((s) => s.value).join('');
    assert.equal(sent, 'hi  |  hi', 'the core reads what Python sends');
    const pieces = ui.piecesOf(call, ui.lockedPieces(inv.calls));
    const pi = call.prompt.parts.findIndex((p) => p.slot === 'system');
    const places = segs.map((s, i) => ui.pieceAt(pieces, s, pi, i));
    assert.equal(segs.map((s, i) => ui.shownValue(places[i], s)).join(''), sent, 'the editor shows it, place by place');
    assert.equal(places.map((p) => p.value).join(''), sent, 'each place’s piece holds that place’s reading');
    assert.ok(places[0].locked && places[2].locked, 'A is read two ways, so Save would refuse it: it is read-only');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a check starts with “Checking with Claude…”, never “0 of 0 files”', () => {
  assert.equal(ui.progressText({ phase: 'verifying', done: 0, total: 0 }), 'Checking with Claude…');
  assert.equal(ui.progressText({ phase: 'verifying', done: 0 }), 'Checking with Claude…');
  assert.equal(ui.progressText({ phase: 'verifying', done: 0, total: 19 }), 'Checking with Claude: 0 of 19 files');
});

test('after a save only the prompts main left unchecked are checked again', () => {
  const inv = { calls: [
    { id: 'a', verification: { state: 'verified' } }, { id: 'b', verification: { state: 'unchecked' } },
    { id: 'c', verification: { state: 'mismatch' } }, { id: 'd' }, { id: 'e', verification: { state: 'error', message: 'x' } },
  ] };
  assert.deepEqual(ui.recheckAfterSave(inv), ['b', 'd']);
  assert.deepEqual(ui.recheckAfterSave(null), []);
});

test('issue rows say what tells them apart; a copy of an issue is found in the list', () => {
  const msg = (m) => ui.issueDetail({ message: m });
  assert.equal(msg('Mentions api.groq.com, but Iris found no request to it with a JSON body it can read.'), 'Mentions api.groq.com');
  assert.equal(msg('Mentions openrouter.ai, but Iris found no request to it with a JSON body it can read.'), 'Mentions openrouter.ai');
  assert.equal(msg('CrewAI prompts in YAML/JSON config files come in a later version; this file was not read.'), 'CrewAI prompts in YAML/JSON config files come in a later version; this file was not read');
  assert.equal(msg(''), '');
  assert.equal(Array.from(msg('x'.repeat(200))).length, 90);
  assert.ok(msg('x'.repeat(200)).endsWith('…'));
  assert.ok(inventory.issues.every((i) => ui.issueDetail(i)), 'every sample issue gets a subtitle');
  const list = inventory.issues;
  assert.equal(ui.issueIndexOf(list, list[1]), 1, 'the same object');
  assert.equal(ui.issueIndexOf(list, { ...list[1] }), 1, 'a copy');
  assert.equal(ui.issueIndexOf(list, { ...list[1], message: 'other' }), -1);
});

test('the unresolved words never claim the text is not in the code', () => {
  for (const c of inventory.calls.filter((x) => x.prompt.status === 'unresolved')) {
    for (const l of ui.statusLines(c)) assert.doesNotMatch(l.text, /(is|written) in the code/i, c.name);
  }
  assert.equal(ui.statusWord('runtime'), 'Verified, no text readable from the code');
});

test('the board styles: provider marks and board colours are defined in both themes', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  const block = (sel) => { const i = css.indexOf(sel); return css.slice(i, css.indexOf('}', i)); };
  const nord = block(':root[data-theme="nord"] {');
  const royal = block(':root, [data-theme="royal"] {');
  for (const v of ['openai', 'anthropic', 'gemini', 'langchain', 'llamaindex', 'crewai', 'litellm', 'other'].map((k) => '--pv-' + k).concat(['--lane-alt', '--rule', '--card', '--card-line', '--card-sel', '--dot', '--bad-line'])) {
    assert.match(nord, new RegExp(v + ': *[#a-z]'), 'Nord ' + v);
    assert.match(royal, new RegExp(v + ': *[#a-z]'), 'Royal ' + v);
  }
  for (const k of ['openai', 'anthropic', 'gemini', 'langchain', 'llamaindex', 'crewai', 'litellm']) assert.ok(css.includes(`.pm-${k} { background: var(--pv-${k}); }`), k);
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.doesNotMatch(app, /style="/, 'no inline style attributes (the page CSP blocks them)');
});
