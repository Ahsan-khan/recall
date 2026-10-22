'use strict';
// scan-host.js: jobs run in real worker threads against a fake src/core written to a temp folder
// (the real core is built by other members), and CoreHost's ordering is checked with a stub runJob.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { CoreHost, runJob, rootKey, _test } = require('../../src/main/scan-host.js');

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// ------------------------------------------------------------------------------------------------
// A fake core. Flag files in the scanned folder choose odd behaviour.

const FAKE_INDEX = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function abortError() { const e = new Error('The operation was aborted'); e.name = 'AbortError'; return e; }
async function scanProject(root, { onProgress = () => {}, signal } = {}) {
  const flag = (name) => fs.existsSync(path.join(root, name));
  if (flag('boom.flag')) throw new Error('fake scanner failure\\nsecond line');
  if (flag('crash.flag')) { setTimeout(() => { throw new Error('fake uncaught crash'); }, 0); await sleep(2000); }
  if (flag('hang.flag')) { const until = Date.now() + 30000; while (Date.now() < until) { /* ignores the stop request */ } }
  const names = fs.readdirSync(root).filter((n) => n.endsWith('.py')).sort();
  onProgress({ phase: 'listing', done: 0, total: names.length });
  if (flag('slow.flag')) for (let i = 0; i < 300; i++) { if (signal && signal.aborted) throw abortError(); await sleep(10); }
  for (let i = 0; i < 50; i++) onProgress({ phase: 'reading', done: i, total: 50, file: 'f' + i, extra: { nested: true } });
  const files = [];
  const calls = [];
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(root, name));
    files.push({ path: name, language: 'python', sha256: sha(bytes), size: bytes.length, ai: true });
    const open = bytes.indexOf(0x22);
    const close = open < 0 ? -1 : bytes.indexOf(0x22, open + 1);
    if (open < 0 || close < 0) continue;
    const value = bytes.subarray(open + 1, close).toString('utf8');
    calls.push({
      id: sha(Buffer.from(name)).slice(0, 16), file: name, line: 1, column: 1, endLine: 1, language: 'python',
      api: { id: 'anthropic.messages.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message' },
      model: { value: null }, enclosing: { kind: 'module', name: '', qualname: '' }, name: 'Prompt ' + name,
      prompt: { status: 'complete', parts: [{ slot: 'system', role: 'system', segments: [{
        type: 'text', value, editable: true,
        source: { file: name, start: open, end: close + 1, line: 1, column: open + 1, endLine: 1, endColumn: close + 2,
          literal: { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: open + 1, contentEnd: close, transforms: [], newline: '\\n' } },
      }] }] },
      verification: { state: 'unchecked' },
    });
  }
  onProgress({ phase: 'done', done: names.length, total: names.length });
  return { version: 1, root, scannedAt: new Date().toISOString(), durationMs: 1, stats: { calls: calls.length }, files, calls, issues: [] };
}
module.exports = { scanProject };
`;

const FAKE_EDIT = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function applyEdits(root, file, edits, { expectedSha256 } = {}) {
  const abs = path.join(root, file);
  const bytes = fs.readFileSync(abs);
  if (sha(bytes) !== expectedSha256) return { ok: false, code: 'FILE_CHANGED', message: 'the file changed since the scan; scan again' };
  if (edits.some((e) => e.newValue === 'THROW')) throw new Error('fake edit bug');
  if (edits.some((e) => e.newValue === 'ODD')) return 42;
  if (edits.some((e) => e.newValue.includes('"'))) return { ok: false, code: 'CANNOT_ENCODE', message: 'This fake cannot write a quote.' };
  if (edits.some((e) => e.newValue === 'SLOW')) { const until = Date.now() + 700; while (Date.now() < until) { /* busy */ } }
  let out = bytes;
  const sorted = [...edits].sort((a, b) => b.source.literal.contentStart - a.source.literal.contentStart);
  for (const e of sorted) {
    out = Buffer.concat([out.subarray(0, e.source.literal.contentStart), Buffer.from(e.newValue, 'utf8'), out.subarray(e.source.literal.contentEnd)]);
  }
  const tmp = path.join(path.dirname(abs), '.' + path.basename(abs) + '.rc-tmp-' + crypto.randomBytes(4).toString('hex'));
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, abs);
  return { ok: true, sha256: sha(out), changed: sorted.map((e) => ({ start: e.source.literal.contentStart, end: e.source.literal.contentStart + Buffer.byteLength(e.newValue), extra: () => 1 })) };
}
module.exports = { applyEdits };
`;

const FAKE_VERIFY = `'use strict';
async function verifyInventory(inventory, options = {}) {
  const { onProgress = () => {} } = options;
  if (options.waitForStop) {
    while (!options.signal.aborted) await new Promise((r) => setTimeout(r, 5));
    return { calls: [{ id: 'c1', verification: { state: 'verified' } }], issues: [], aborted: true }; // like core/verify.js
  }
  onProgress({ phase: 'verifying', done: 1, total: 1 });
  return {
    calls: inventory.calls.map((c) => ({ id: c.id, verification: { state: 'verified' } })),
    issues: [],
    seen: { apiKey: options.apiKey, cacheDir: options.cacheDir, concurrency: options.concurrency, root: options.root, hasSignal: Boolean(options.signal) },
  };
}
module.exports = { verifyInventory };
`;

let tmp;
let coreDir;
let scanOnlyCore;
let brokenCore;

function writeCore(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
}

function makeProject(name, files) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  return dir;
}

test.before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-scan-host-'));
  coreDir = path.join(tmp, 'core');
  writeCore(coreDir, { 'index.js': FAKE_INDEX, 'edit.js': FAKE_EDIT, 'verify.js': FAKE_VERIFY });
  scanOnlyCore = path.join(tmp, 'core-scan-only');
  writeCore(scanOnlyCore, { 'index.js': FAKE_INDEX });
  brokenCore = path.join(tmp, 'core-broken');
  writeCore(brokenCore, { 'index.js': "'use strict';\nrequire('./python/index.js');\n", 'edit.js': 'module.exports = {};\n' });
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const opts = (extra = {}) => ({ coreDir, progressIntervalMs: 1000, graceMs: 300, ...extra });

// ------------------------------------------------------------------------------------------------
// runJob in a real worker

test('a scan runs in a worker and returns the inventory, with throttled progress', async () => {
  const root = makeProject('p-scan', { 'a.py': 'x = "hello"\n', 'b.py': 'y = 1\n' });
  const events = [];
  const inventory = await runJob({ type: 'scan', root }, opts({ onProgress: (e) => events.push(e) }));
  assert.equal(inventory.root, root);
  assert.equal(inventory.calls.length, 1);
  assert.equal(inventory.calls[0].prompt.parts[0].segments[0].value, 'hello');
  assert.equal(events[0].phase, 'listing');
  assert.equal(events.at(-1).phase, 'done');
  const reading = events.filter((e) => e.phase === 'reading');
  assert.ok(reading.length >= 1 && reading.length < 50, `reading events were throttled (${reading.length})`);
  assert.ok(events.every((e) => !('extra' in e)), 'only plain values are passed on');
});

test('a missing core module fails with a plain message', async () => {
  const root = makeProject('p-missing', { 'a.py': 'x = "hi"\n' });
  await assert.rejects(runJob({ type: 'scan', root }, opts({ coreDir: path.join(tmp, 'nowhere') })),
    { code: 'CORE_MISSING', message: 'Scanning is not available yet: src/core/index.js is missing.' });
  await assert.rejects(runJob({ type: 'verify', inventory: { calls: [] }, options: {} }, opts({ coreDir: scanOnlyCore })),
    { code: 'CORE_MISSING', message: 'Checking with Claude is not available yet: src/core/verify.js is missing.' });
});

test('a core module that fails to load, or lacks its function, is reported plainly', async () => {
  const root = makeProject('p-broken', { 'a.py': 'x = "hi"\n' });
  await assert.rejects(runJob({ type: 'scan', root }, opts({ coreDir: brokenCore })), (err) => {
    assert.equal(err.code, 'CORE_BROKEN');
    assert.match(err.message, /^Scanning could not start: Cannot find module/);
    assert.ok(!err.message.includes('\n'));
    return true;
  });
  const job = { type: 'save', root, file: 'a.py', edits: [], expectedSha256: 'x' };
  await assert.rejects(runJob(job, opts({ coreDir: brokenCore })), { code: 'CORE_BROKEN', message: 'Saving is not available: src/core/edit.js has no applyEdits().' });
});

test('a scanner error becomes a one-line message', async () => {
  const root = makeProject('p-boom', { 'boom.flag': '' });
  await assert.rejects(runJob({ type: 'scan', root }, opts()), { code: 'FAILED', message: 'The scan failed: fake scanner failure' });
});

test('an unknown job type is refused without starting a worker', async () => {
  await assert.rejects(runJob({ type: 'format-disk' }, opts()), { code: 'BAD_JOB' });
});

test('a worker that cannot start says so with its own code (nothing ran)', async () => {
  const root = makeProject('p-nostart', { 'a.py': 'x = "hi"\n' });
  await assert.rejects(runJob({ type: 'save', root, file: 'a.py', edits: [], expectedSha256: 'x' }, opts({ workerFile: path.join(tmp, 'no-such-worker.js') })),
    (err) => {
      assert.ok(['WORKER_START', 'WORKER_FAILED'].includes(err.code), err.code);
      assert.equal(err.edit, undefined);
      return true;
    });
});

test('stopping a scan rejects with CANCELLED', async () => {
  const root = makeProject('p-slow', { 'slow.flag': '', 'a.py': 'x = "hi"\n' });
  const controller = new AbortController();
  const job = runJob({ type: 'scan', root }, opts({ signal: controller.signal }));
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(job, { code: 'CANCELLED', message: 'The scan was stopped.' });
});

test('a scan that ignores the stop request is terminated after the grace period', async () => {
  const root = makeProject('p-hang', { 'hang.flag': '' });
  const controller = new AbortController();
  const started = Date.now();
  const job = runJob({ type: 'scan', root }, opts({ signal: controller.signal, graceMs: 200 }));
  setTimeout(() => controller.abort(), 150);
  await assert.rejects(job, { code: 'CANCELLED' });
  assert.ok(Date.now() - started < 10000, 'terminated long before the fake scanner would finish');
});

test('an uncaught error in the worker is reported, not left hanging', async () => {
  const root = makeProject('p-crash', { 'crash.flag': '' });
  await assert.rejects(runJob({ type: 'scan', root }, opts()), (err) => {
    assert.equal(err.code, 'WORKER_FAILED');
    assert.match(err.message, /^The scan failed: the background worker stopped \(fake uncaught crash\)\.$/);
    return true;
  });
});

test('a save writes the file, then rescans in the same worker', async () => {
  const root = makeProject('p-save', { 'a.py': 'x = "hello"\n' });
  const before = await runJob({ type: 'scan', root }, opts());
  const seg = before.calls[0].prompt.parts[0].segments[0];
  const phases = [];
  const out = await runJob({
    type: 'save', root, file: 'a.py', edits: [{ source: seg.source, newValue: 'hi there' }], expectedSha256: before.files[0].sha256,
  }, opts({ onPhase: (m) => phases.push(m.phase) }));
  assert.deepEqual(phases, ['edited']);
  assert.equal(out.edit.ok, true);
  assert.equal(out.edit.sha256, sha(fs.readFileSync(path.join(root, 'a.py'))));
  assert.deepEqual(out.edit.changed, [{ start: seg.source.literal.contentStart, end: seg.source.literal.contentStart + 8 }]);
  assert.equal(fs.readFileSync(path.join(root, 'a.py'), 'utf8'), 'x = "hi there"\n');
  assert.equal(out.inventory.calls[0].prompt.parts[0].segments[0].value, 'hi there');
  assert.deepEqual(fs.readdirSync(root), ['a.py'], 'no temporary file is left in the project');
});

test('a save whose edit.js is missing writes nothing', async () => {
  const root = makeProject('p-save-missing', { 'a.py': 'x = "hello"\n' });
  const before = await runJob({ type: 'scan', root }, opts());
  const seg = before.calls[0].prompt.parts[0].segments[0];
  const job = { type: 'save', root, file: 'a.py', edits: [{ source: seg.source, newValue: 'changed' }], expectedSha256: before.files[0].sha256 };
  await assert.rejects(runJob(job, opts({ coreDir: scanOnlyCore })), (err) => {
    assert.equal(err.code, 'CORE_MISSING');
    assert.equal(err.message, 'Saving is not available yet: src/core/edit.js is missing.');
    assert.equal(err.edit, undefined, 'the write never started');
    return true;
  });
  assert.equal(fs.readFileSync(path.join(root, 'a.py'), 'utf8'), 'x = "hello"\n');
});

test('a refused save is reported without rescanning; a throwing or odd edit.js is an unknown outcome', async () => {
  const root = makeProject('p-save-refused', { 'a.py': 'x = "hello"\n' });
  const before = await runJob({ type: 'scan', root }, opts());
  const seg = before.calls[0].prompt.parts[0].segments[0];
  const save = (newValue) => runJob({ type: 'save', root, file: 'a.py', edits: [{ source: seg.source, newValue }], expectedSha256: before.files[0].sha256 }, opts());

  const refused = await save('has "quote"');
  assert.deepEqual(refused, { edit: { ok: false, code: 'CANNOT_ENCODE', message: 'This fake cannot write a quote.' } });

  const thrown = await save('THROW');
  assert.equal(thrown.edit.ok, false);
  assert.equal(thrown.edit.unknown, true);
  assert.match(thrown.edit.message, /fake edit bug/);
  assert.equal(thrown.inventory, undefined);

  const odd = await save('ODD');
  assert.equal(odd.edit.ok, false);
  assert.equal(odd.edit.unknown, true);
  assert.equal(fs.readFileSync(path.join(root, 'a.py'), 'utf8'), 'x = "hello"\n');
});

test('a stop request never interrupts the write of a save', async () => {
  const root = makeProject('p-save-slow', { 'a.py': 'x = "hello"\n' });
  const before = await runJob({ type: 'scan', root }, opts());
  const seg = before.calls[0].prompt.parts[0].segments[0];
  const controller = new AbortController();
  const job = runJob({ type: 'save', root, file: 'a.py', edits: [{ source: seg.source, newValue: 'SLOW' }], expectedSha256: before.files[0].sha256 },
    opts({ signal: controller.signal, graceMs: 50 }));
  setTimeout(() => controller.abort(), 20); // well inside the 700 ms write
  const out = await job;
  assert.equal(out.edit.ok, true, 'the write finished');
  assert.equal(fs.readFileSync(path.join(root, 'a.py'), 'utf8'), 'x = "SLOW"\n');
  if (!out.inventory) assert.equal(out.rescanError.code, 'CANCELLED');
});

test("a stopped check passes on the verifier's partial result; a stopped scan does not", async () => {
  const controller = new AbortController();
  const job = runJob({ type: 'verify', inventory: { calls: [] }, options: { waitForStop: true } }, opts({ signal: controller.signal }));
  setTimeout(() => controller.abort('stopped'), 50);
  assert.deepEqual(await job, { calls: [{ id: 'c1', verification: { state: 'verified' } }], issues: [], aborted: true });
});

test('verify passes its options to verifyInventory and returns its result', async () => {
  const inventory = { calls: [{ id: 'c1', file: 'a.py' }], issues: [], files: [] };
  const out = await runJob({ type: 'verify', inventory, options: { root: 'R', apiKey: 'k', cacheDir: 'C', concurrency: 4 } }, opts());
  assert.deepEqual(out.calls, [{ id: 'c1', verification: { state: 'verified' } }]);
  assert.deepEqual(out.seen, { apiKey: 'k', cacheDir: 'C', concurrency: 4, root: 'R', hasSignal: true });
});

// ------------------------------------------------------------------------------------------------
// Worker-side helpers

test('makeProgress sends a new phase at once and the latest event of a burst later', async () => {
  const sent = [];
  const { progress, flush } = _test.makeProgress((e) => sent.push(e), 40);
  progress({ phase: 'reading', done: 1, total: 9 });
  progress({ phase: 'reading', done: 2, total: 9 });
  progress({ phase: 'reading', done: 3, total: 9 });
  assert.deepEqual(sent.map((e) => e.done), [1]);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(sent.map((e) => e.done), [1, 3], 'the timer sent the latest one');
  progress({ phase: 'analyzing', done: 0, total: 9 });
  progress({ phase: 'analyzing', done: 1, total: 9 });
  flush();
  assert.deepEqual(sent.map((e) => `${e.phase}:${e.done}`), ['reading:1', 'reading:3', 'analyzing:0', 'analyzing:1']);
  progress(null);
  progress('nope');
  assert.equal(sent.length, 4);
});

test('cleanProgress keeps only plain values', () => {
  assert.deepEqual(_test.cleanProgress({ phase: 'reading', done: 1, total: 2, file: 'a.py', n: null, f: () => 1, o: {}, b: true }),
    { phase: 'reading', done: 1, total: 2, file: 'a.py', n: null, b: true });
});

test('plainError: stops, codes and one-line messages', () => {
  const abort = new Error('x');
  abort.name = 'AbortError';
  assert.deepEqual(_test.plainError(abort, false, 'scan'), { code: 'CANCELLED', message: 'The scan was stopped.' });
  assert.deepEqual(_test.plainError(new Error('late'), true, 'verify'), { code: 'CANCELLED', message: 'Checking with Claude was stopped.' });
  const coded = new Error('bad folder\nstack-ish');
  coded.code = 'ENOENT';
  assert.deepEqual(_test.plainError(coded, false, 'scan'), { code: 'ENOENT', message: 'The scan failed: bad folder' });
  const weird = new Error('');
  weird.code = { not: 'a string' };
  assert.deepEqual(_test.plainError(weird, false, 'save'), { code: 'FAILED', message: 'The scan after saving failed.' });
  assert.deepEqual(_test.plainError('just text', false, 'scan'), { code: 'FAILED', message: 'The scan failed: just text' });
});

test('firstLine trims and caps', () => {
  assert.equal(_test.firstLine('  one\ntwo'), 'one');
  assert.equal(_test.firstLine(undefined), '');
  assert.equal(_test.firstLine('x'.repeat(1000)).length, 400);
});

test('rootKey ignores case only on Windows', () => {
  if (process.platform === 'win32') assert.equal(rootKey('C:\\Proj\\A'), rootKey('c:\\proj\\a\\'));
  else assert.notEqual(rootKey('/proj/A'), rootKey('/proj/a'));
  assert.equal(rootKey(path.join(tmp, 'x', '..', 'y')), rootKey(path.join(tmp, 'y')));
});

// ------------------------------------------------------------------------------------------------
// CoreHost ordering, with a stub runJob

function stubHost({ verifyAnswersStop = false } = {}) {
  const jobs = [];
  const runJobStub = (job, options) => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    const entry = { job, options, resolve, reject, promise, aborted: false };
    options.signal.addEventListener('abort', () => {
      entry.aborted = true;
      entry.reason = options.signal.reason;
      if (job.type === 'verify' && verifyAnswersStop) resolve({ calls: [], aborted: true }); // as core/verify.js does
      else if (job.type !== 'save') reject(Object.assign(new Error('stopped'), { code: 'CANCELLED' }));
    });
    jobs.push(entry);
    return promise;
  };
  return { host: new CoreHost({ runJob: runJobStub }), jobs };
}

const tick = () => new Promise((r) => setImmediate(r));

test('scans of the same folder share one job', async () => {
  const { host, jobs } = stubHost();
  const a = host.scan(path.join(tmp, 'same'));
  const b = host.scan(path.join(tmp, 'same'));
  assert.equal(a, b);
  await tick();
  assert.equal(jobs.length, 1);
  jobs[0].resolve({ calls: [] });
  assert.deepEqual(await a, { calls: [] });
  assert.equal(host.isBusy(), false);
});

test('a scan of another folder stops the running one first', async () => {
  const { host, jobs } = stubHost();
  const first = host.scan(path.join(tmp, 'one'));
  await tick();
  const second = host.scan(path.join(tmp, 'two'));
  await assert.rejects(first, { code: 'CANCELLED' });
  await tick();
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].aborted, true);
  assert.equal(jobs[1].job.root, path.join(tmp, 'two'));
  jobs[1].resolve({ calls: [1] });
  assert.deepEqual(await second, { calls: [1] });
});

test('a save is refused while a scan or another save runs', async () => {
  const { host, jobs } = stubHost();
  const scanning = host.scan(path.join(tmp, 'busy'));
  await tick();
  await assert.rejects(host.save({ root: path.join(tmp, 'busy'), file: 'a.py', edits: [], expectedSha256: 'x' }),
    { code: 'BUSY', message: 'A scan is running. Save again when it finishes.' });
  jobs[0].resolve({ calls: [] });
  await scanning;
  const saving = host.save({ root: path.join(tmp, 'busy'), file: 'a.py', edits: [], expectedSha256: 'x' });
  await tick();
  await assert.rejects(host.save({ root: path.join(tmp, 'busy'), file: 'a.py', edits: [], expectedSha256: 'x' }),
    { code: 'BUSY', message: 'Another save is still running.' });
  await assert.rejects(host.scan(path.join(tmp, 'busy')), { code: 'BUSY' });
  jobs[1].resolve({ edit: { ok: true } });
  await saving;
});

test('a save reports when its write is over; cancel() never stops the write', async () => {
  const { host, jobs } = stubHost();
  const saving = host.save({ root: path.join(tmp, 'w'), file: 'a.py', edits: [], expectedSha256: 'x' });
  await tick();
  assert.equal(host.isWriting(), true);
  let written = false;
  host.whenWritten().then(() => { written = true; });
  assert.equal(host.cancel(), true);
  await tick();
  assert.equal(written, false, 'still writing after cancel()');
  jobs[0].options.onPhase({ phase: 'edited' });
  await tick();
  assert.equal(written, true);
  assert.equal(host.isWriting(), false);
  jobs[0].resolve({ edit: { ok: true } });
  await saving;
  await host.whenWritten();
});

test('a check waits for the running scan; a new scan stops a running check', async () => {
  const { host, jobs } = stubHost();
  const scanning = host.scan(path.join(tmp, 'v'));
  await tick();
  let prepared = 0;
  const checking = host.verify(() => {
    prepared++;
    return { inventory: { calls: [] }, options: {} };
  });
  await tick();
  assert.equal(prepared, 0, 'the check waits for the scan');
  jobs[0].resolve({ calls: [] });
  await scanning;
  await tick();
  await tick();
  assert.equal(prepared, 1);
  assert.equal(jobs[1].job.type, 'verify');
  const rescanning = host.scan(path.join(tmp, 'v'));
  await assert.rejects(checking, { code: 'CANCELLED' });
  await tick();
  jobs[2].resolve({ calls: [] });
  await rescanning;
});

test('checks run one at a time; null from prepare means nothing to do', async () => {
  const { host, jobs } = stubHost();
  const first = host.verify(() => ({ inventory: { n: 1 }, options: {} }));
  const second = host.verify(() => ({ inventory: { n: 2 }, options: {} }));
  const third = host.verify(() => null);
  await tick();
  await tick();
  assert.equal(jobs.length, 1, 'the second check waits');
  jobs[0].resolve('one');
  assert.equal(await first, 'one');
  await tick();
  await tick();
  assert.equal(jobs.length, 2);
  jobs[1].resolve('two');
  assert.equal(await second, 'two');
  assert.equal(await third, null);
  assert.equal(jobs.length, 2);
});

test('cancel() stops waiting and running checks and reports whether anything ran', async () => {
  const { host, jobs } = stubHost();
  assert.equal(host.cancel(), false);
  const running = host.verify(() => ({ inventory: {}, options: {} }));
  const waiting = host.verify(() => ({ inventory: {}, options: {} }));
  await tick();
  await tick();
  assert.equal(host.cancel(), true);
  await assert.rejects(running, { code: 'CANCELLED' });
  await assert.rejects(waiting, { code: 'CANCELLED', message: 'Checking with Claude was stopped.' });
  assert.equal(jobs.length, 1);
});

test("Stop keeps a check's partial result; a scan or save makes it stale and it is refused", async () => {
  const { host, jobs } = stubHost({ verifyAnswersStop: true });
  const stopped = host.verify(() => ({ inventory: {}, options: {} }));
  await tick();
  await tick();
  host.cancel();
  assert.deepEqual(await stopped, { calls: [], aborted: true });
  assert.equal(jobs[0].reason, 'stopped');

  const staleByScan = host.verify(() => ({ inventory: {}, options: {} }));
  await tick();
  await tick();
  const scanning = host.scan(path.join(tmp, 'stale'));
  await assert.rejects(staleByScan, { code: 'CANCELLED', message: 'Checking with Claude was stopped.' });
  assert.equal(jobs[1].reason, 'stale');
  await tick();
  jobs[2].resolve({ calls: [] });
  await scanning;

  const staleBySave = host.verify(() => ({ inventory: {}, options: {} }));
  await tick();
  await tick();
  const saving = host.save({ root: path.join(tmp, 'stale'), file: 'a.py', edits: [], expectedSha256: 'x' });
  await assert.rejects(staleBySave, { code: 'CANCELLED' });
  await tick();
  jobs.at(-1).resolve({ edit: { ok: true } });
  await saving;
});

test('CoreHost passes its options to every job', async () => {
  const seen = [];
  const host = new CoreHost({ coreDir: 'X', graceMs: 5, progressIntervalMs: 6, runJob: (job, o) => { seen.push(o); return Promise.resolve({}); } });
  await host.scan(path.join(tmp, 'o'));
  assert.equal(seen[0].coreDir, 'X');
  assert.equal(seen[0].graceMs, 5);
  assert.equal(seen[0].progressIntervalMs, 6);
  assert.ok(seen[0].signal instanceof AbortSignal);
});
