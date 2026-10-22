'use strict';
// Saves start from the scan, and a save keeps the checks it can't have changed (fix-app findings:
// a text-file prompt saved over a change made after the scan; every prompt reset to "Not checked
// yet" after one save). Runs the real core on temp copies of test/corpus/projects; nothing in the
// corpus is written.
//
// Run: node --test "src/main/tests/*.test.js"
// It finds the project folder by itself, so a copy in test/unit/ runs unchanged under npm test.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
/**
 * The recall folder, from here or from a copy of this file elsewhere in the project.
 * @returns {string}
 */
function projectDir() {
  for (let dir = __dirname, i = 0; i < 8; i++, dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'src', 'main', 'scan-host.js')) && fs.existsSync(path.join(dir, 'test', 'corpus'))) return dir;
  }
  throw new Error('recall not found from ' + __dirname);
}

const PROJECT = projectDir();
const { recordTextFileHashes, DEFAULT_CORE_DIR } = require(path.join(PROJECT, 'src', 'main', 'scan-host.js'));
const { _test: main } = require(path.join(PROJECT, 'src', 'main', 'main.js'));
const { scanProject } = require(path.join(PROJECT, 'src', 'core', 'index.js'));
const { applyEdits } = require(path.join(PROJECT, 'src', 'core', 'edit.js'));

const CORPUS = path.join(PROJECT, 'test', 'corpus', 'projects');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/**
 * Copies corpus projects into a new temp folder.
 * @param {string[]} names
 * @returns {string} the temp folder
 */
function copyProjects(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-save-checks-'));
  for (const name of names) fs.cpSync(path.join(CORPUS, name), path.join(dir, name), { recursive: true });
  return dir;
}

/**
 * Scans like the app's scan job: the core's scan, then the text files' scan-time hashes.
 * @param {string} root
 * @returns {Promise<object>}
 */
async function scanLikeTheApp(root) {
  return recordTextFileHashes(root, await scanProject(root, { verify: false }), DEFAULT_CORE_DIR);
}

/** @returns {object[]} every text segment of the inventory whose source is a whole text file */
function fileSegments(inv, rel) {
  return inv.calls.flatMap((c) => c.prompt.parts.flatMap((p) => p.segments))
    .filter((s) => s.type === 'text' && s.source && s.source.file === rel && s.source.literal && s.source.literal.kind === 'file');
}

/** @returns {object} the first editable text segment of a file */
function segmentIn(inv, rel) {
  const seg = inv.calls.flatMap((c) => c.prompt.parts.flatMap((p) => p.segments))
    .find((s) => s.type === 'text' && s.editable && s.source && s.source.file === rel);
  assert.ok(seg, 'an editable segment in ' + rel);
  return seg;
}

const byName = (inv, name) => inv.calls.find((c) => c.name === name);

test('each text file a prompt reads is listed with its scan-time sha256; SourceRefs stay the core’s', async () => {
  const dir = copyProjects(['py-text-files']);
  try {
    const plain = await scanProject(dir, { verify: false });
    const inv = await scanLikeTheApp(dir);
    const segs = fileSegments(inv, 'py-text-files/prompts/system.txt');
    assert.ok(segs.length >= 1);
    const bytes = fs.readFileSync(path.join(dir, 'py-text-files', 'prompts', 'system.txt'));
    for (const seg of segs) assert.equal(seg.editable, true);
    assert.deepEqual(inv.textFiles.map((t) => t.path), ['py-text-files/prompts/closing.md', 'py-text-files/prompts/system.txt']);
    assert.deepEqual(inv.textFiles[1], { path: 'py-text-files/prompts/system.txt', sha256: sha(bytes), size: bytes.length });
    assert.equal(main.textFileHash(inv, 'py-text-files/prompts/system.txt'), sha(bytes));
    assert.ok(!inv.files.some((f) => f.path === 'py-text-files/prompts/system.txt'), 'the text file is not in inventory.files');
    // core/edit.js matches a save's sources against its own reading field for field
    assert.deepEqual(inv.calls.map((c) => c.prompt), plain.calls.map((c) => c.prompt), 'the prompts are exactly the core’s');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a text file that no longer reads as the scan read it becomes read-only, with no hash', async () => {
  const dir = copyProjects(['py-text-files']);
  try {
    const inv = await scanProject(dir, { verify: false });
    // changed between the core's read and the hash (same length, so only the text tells)
    const file = path.join(dir, 'py-text-files', 'prompts', 'system.txt');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('help desk', 'HELP DESK'));
    recordTextFileHashes(dir, inv, DEFAULT_CORE_DIR);
    assert.deepEqual(inv.textFiles.map((t) => t.path), ['py-text-files/prompts/closing.md'], 'not listed');
    for (const seg of fileSegments(inv, 'py-text-files/prompts/system.txt')) {
      assert.equal(seg.editable, false);
      assert.match(seg.readonlyReason, /could not be read again exactly as the scan read it/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a save of a text file changed after the scan is refused, even when its length is the same', async () => {
  const dir = copyProjects(['py-text-files']);
  try {
    const inv = await scanLikeTheApp(dir);
    const rel = 'py-text-files/prompts/system.txt';
    const seg = fileSegments(inv, rel)[0];
    const file = path.join(dir, 'py-text-files', 'prompts', 'system.txt');
    const scanned = sha(fs.readFileSync(file));
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('help desk', 'HELP DESK')); // the owner's change on disk
    const nowSha = sha(fs.readFileSync(file)); // what readSource would report
    const edits = main.trustedEdits(inv, rel, [{ source: seg.source, newValue: seg.value + 'Be kind.\n' }]);
    assert.throws(() => main.checkScannedHash(inv, rel, nowSha, edits), (err) => err.code === 'FILE_CHANGED');
    assert.doesNotThrow(() => main.checkScannedHash(inv, rel, scanned, edits), 'the scan-time hash passes main');
    const out = await applyEdits(dir, rel, edits, { expectedSha256: scanned }); // and core/edit.js refuses it too
    assert.equal(out.ok, false);
    assert.equal(out.code, 'FILE_CHANGED');
    assert.match(fs.readFileSync(file, 'utf8'), /HELP DESK/, 'the change on disk is kept');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main refuses a text-file edit when the scan recorded no hash for it', () => {
  const source = { file: 'p/a.txt', start: 0, end: 4, line: 1, column: 1, endLine: 1, endColumn: 5,
    literal: { lang: 'python', kind: 'file', prefix: '', quote: '', contentStart: 0, contentEnd: 4, transforms: [], newline: '\n' } };
  const inv = { files: [], calls: [], issues: [] };
  const sha64 = 'a'.repeat(64);
  assert.throws(() => main.checkScannedHash(inv, 'p/a.txt', sha64, [{ source }]), (err) => err.code === 'STALE');
  inv.textFiles = [{ path: 'p/a.txt', sha256: 'B'.repeat(64), size: 4 }];
  assert.throws(() => main.checkScannedHash(inv, 'p/a.txt', sha64, [{ source }]), (err) => err.code === 'FILE_CHANGED');
  assert.doesNotThrow(() => main.checkScannedHash(inv, 'p/a.txt', 'b'.repeat(64), [{ source }]));
  inv.textFiles = [{ path: 'p/a.txt', sha256: 'not a hash' }];
  assert.throws(() => main.checkScannedHash(inv, 'p/a.txt', sha64, [{ source }]), (err) => err.code === 'STALE');
});

/**
 * Marks every call checked, as a finished check would, and adds one reader finding per file given.
 * @param {object} inv
 * @param {string[]} readerFiles
 */
function markChecked(inv, readerFiles) {
  for (const c of inv.calls) c.verification = { state: c.name === 'Welcome' ? 'mismatch' : 'verified', checkedAt: '2026-10-21T00:00:00.000Z' };
  for (const file of readerFiles) inv.issues.push({ file, line: 1, kind: 'reader-extra', message: 'Claude did not list a call here.' });
  main.refreshStats(inv);
}

test('after a save, only prompts whose check could change lose their verification', async () => {
  const dir = copyProjects(['py-text-files', 'py-imports']);
  try {
    const before = await scanLikeTheApp(dir);
    markChecked(before, ['py-imports/main.py', 'py-text-files/app.py']);
    // edit BRAND_VOICE in constants.py: app.py's two calls and reports.py's call read it
    const rel = 'py-text-files/constants.py';
    const seg = segmentIn(before, rel);
    const scanned = before.files.find((f) => f.path === rel).sha256;
    const edits = main.trustedEdits(before, rel, [{ source: seg.source, newValue: seg.value + ' Be brief.' }]);
    main.checkScannedHash(before, rel, scanned, edits);
    const out = await applyEdits(dir, rel, edits, { expectedSha256: scanned });
    assert.equal(out.ok, true, out.message);
    const after = await scanLikeTheApp(dir);
    assert.ok(after.calls.every((c) => c.verification.state === 'unchecked'), 'the rescan has no checks');
    const carried = main.carryVerification(before, after);

    for (const name of ['Answer question', 'Follow up', 'Weekly report']) {
      assert.equal(byName(after, name).verification.state, 'unchecked', name + ' reads the edited text');
    }
    for (const c of after.calls.filter((x) => x.file.startsWith('py-imports/'))) {
      assert.equal(c.verification.state, byName(before, c.name).verification.state, c.name + ' keeps its check');
    }
    assert.ok(carried.calls >= 2);
    const reader = after.issues.filter((i) => i.kind === 'reader-extra').map((i) => i.file);
    assert.deepEqual(reader, ['py-imports/main.py'], 'reader findings stay only where the file’s check is unchanged');
    assert.equal(after.stats.verified + after.stats.mismatch, carried.calls);
    assert.equal(after.stats.unchecked, after.calls.length - carried.calls);
    assert.equal(after.stats.issues, after.issues.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a save of a text file the code reads resets the prompts that read it, and only those', async () => {
  const dir = copyProjects(['py-text-files']);
  try {
    const before = await scanLikeTheApp(dir);
    markChecked(before, []);
    const rel = 'py-text-files/prompts/system.txt';
    const seg = fileSegments(before, rel)[0];
    const edits = main.trustedEdits(before, rel, [{ source: seg.source, newValue: seg.value + 'Be kind.\n' }]);
    const out = await applyEdits(dir, rel, edits, { expectedSha256: main.textFileHash(before, rel) });
    assert.equal(out.ok, true, out.message);
    const after = await scanLikeTheApp(dir);
    main.carryVerification(before, after);
    assert.equal(byName(after, 'Answer question').verification.state, 'unchecked', 'reads system.txt');
    // Follow up is in the same file as Answer question, and one check covers a whole file
    assert.equal(byName(after, 'Follow up').verification.state, 'unchecked', 'same file as a changed prompt');
    assert.equal(byName(after, 'Weekly report').verification.state, 'verified', 'reports.py doesn’t read system.txt');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nothing is carried when a file’s hash is unknown, and an error or unfinished check is checked again', () => {
  const lit = { lang: 'python', kind: 'file', prefix: '', quote: '', contentStart: 0, contentEnd: 3, transforms: [], newline: '\n' };
  const call = (id, file, state, extra = {}) => ({
    id, file, line: 3, column: 1, endLine: 3, name: id, api: { id: 'x' }, enclosing: { qualname: 'f' },
    prompt: { status: 'complete', parts: [{ role: 'system', slot: 'system', segments: extra.segments || [] }] },
    verification: { state }, ...extra.more,
  });
  const files = [{ path: 'a.py', sha256: 'a'.repeat(64), ai: true }, { path: 'b.py', sha256: 'b'.repeat(64), ai: true }, { path: 'c.py', sha256: 'c'.repeat(64), ai: true }];
  // A reads p.txt; the first inventories list no hash for it
  const textSeg = { type: 'text', value: 'hi\n', editable: true, source: { file: 'p.txt', start: 0, end: 3, literal: lit } };
  const previous = {
    files, issues: [],
    calls: [call('A', 'a.py', 'verified', { segments: [textSeg] }), call('B', 'b.py', 'error'), call('C', 'c.py', 'pending'), call('D', 'c.py', 'verified')],
  };
  const next = JSON.parse(JSON.stringify(previous));
  for (const c of next.calls) c.verification = { state: 'unchecked' };
  main.carryVerification(previous, next);
  assert.deepEqual(next.calls.map((c) => c.verification.state), ['unchecked', 'unchecked', 'unchecked', 'verified'],
    'A reads a text file with no hash; B errored; C was still being checked; D is carried');
  // with the text file's hash on both sides, A is carried too
  const withHash = JSON.parse(JSON.stringify(previous));
  withHash.textFiles = [{ path: 'p.txt', sha256: 'd'.repeat(64), size: 3 }];
  const next2 = JSON.parse(JSON.stringify(withHash));
  for (const c of next2.calls) c.verification = { state: 'unchecked' };
  main.carryVerification(withHash, next2);
  assert.equal(next2.calls[0].verification.state, 'verified');
  // a wrapper line moving inside a file changes what that file's check is shown
  const moved = JSON.parse(JSON.stringify(withHash));
  moved.calls[3].via = [{ file: 'a.py', line: 9, function: 'ask' }];
  const before2 = JSON.parse(JSON.stringify(moved));
  before2.calls[3].via[0].line = 8;
  const next3 = JSON.parse(JSON.stringify(moved));
  for (const c of next3.calls) c.verification = { state: 'unchecked' };
  main.carryVerification(before2, next3);
  assert.equal(next3.calls[0].verification.state, 'unchecked', 'a.py now has a wrapper line at a new place');
  assert.equal(next3.calls[3].verification.state, 'unchecked', 'D’s own call changed (its via)');
});
