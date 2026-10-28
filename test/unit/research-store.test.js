'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ResearchStore, emptyState } = require('../../src/research/store');

const temporary = [];
const digest = (text) => crypto.createHash('sha256').update(text).digest('hex');
function directory() {
  const parent = path.resolve(__dirname, '../../tmp/research-store-tests');
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'synthetic-'));
  temporary.push(dir);
  return dir;
}
test.after(() => { for (const dir of temporary) fs.rmSync(dir, { recursive: true, force: true }); });
function source(content, extra = {}) {
  return { id: 'synthetic-source', url: 'https://docs.synthetic.invalid/example', content, sha256: digest(content),
    fetchedAt: new Date().toISOString(), ...extra };
}

test('research checkpoints require the exclusive lock and leave atomic complete JSON', async () => {
  const store = new ResearchStore(directory());
  const state = emptyState();
  await assert.rejects(store.save(state), /worker lock/);
  await assert.rejects(store.saveSource(source('Synthetic reference.')), /worker lock/);
  await store.withLock(async () => {
    state.events = Array.from({ length: 600 }, (_, index) => ({ type: 'synthetic', index }));
    await store.save(state);
    await assert.rejects(store.withLock(async () => {}), /already running/);
  });
  assert.equal((await store.read()).events.length, 500);
  assert.deepEqual(fs.readdirSync(store.directory), ['state.json']);
});

test('a second live store cannot acquire ownership or remove the active owner lock', async () => {
  const dir = directory();
  const first = new ResearchStore(dir);
  const second = new ResearchStore(dir);
  let ready;
  const acquired = new Promise((resolve) => { ready = resolve; });
  let finish;
  const release = new Promise((resolve) => { finish = resolve; });
  const running = first.withLock(async () => { ready(); await release; await first.save(emptyState()); });
  await acquired;
  const before = JSON.parse(fs.readFileSync(first.lockFile, 'utf8'));
  try {
    await assert.rejects(second.withLock(async () => { throw new Error('The second owner must never enter.'); }), /Another research worker|recovery is already/);
    const after = JSON.parse(fs.readFileSync(first.lockFile, 'utf8'));
    assert.equal(after.nonce, before.nonce);
  } finally { finish(); await running; }
  assert.equal(fs.existsSync(first.lockFile), false);
  assert.equal(fs.existsSync(first.lockFile + '.recover'), false);
  await second.withLock(async () => { await second.save(emptyState()); });
});

test('invalid existing checkpoints and unverifiable lock files are preserved for recovery', async () => {
  const store = new ResearchStore(directory());
  fs.writeFileSync(store.file, '{synthetic-corrupt-state', 'utf8');
  await assert.rejects(store.read());
  assert.equal(fs.readFileSync(store.file, 'utf8'), '{synthetic-corrupt-state');
  fs.writeFileSync(store.lockFile, '{synthetic-corrupt-lock', 'utf8');
  await assert.rejects(store.withLock(async () => {}), /lock cannot be verified/);
  assert.equal(fs.readFileSync(store.lockFile, 'utf8'), '{synthetic-corrupt-lock');
  assert.equal(fs.existsSync(store.lockFile + '.recover'), false);
});

test('store paths cannot enter forbidden synthetic projects directly or through a resolved ancestor', async (t) => {
  const project = directory();
  assert.throws(() => new ResearchStore(path.join(project, 'cache'), { forbiddenRoots: [project] }), /outside project/);
  const outer = directory();
  const link = path.join(outer, 'synthetic-project-link');
  try { fs.symlinkSync(project, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    // Restricted Windows sandboxes may forbid junction creation. Simulate only
    // its realpath result so the before-mkdir boundary remains exercised.
    const promises = require('node:fs/promises');
    const realpath = promises.realpath;
    t.mock.method(promises, 'realpath', async (target) => target === link ? realpath(project) : realpath(target));
  }
  const store = new ResearchStore(path.join(link, 'new-store'), { forbiddenRoots: [project] });
  await assert.rejects(store.withLock(async () => {}), /outside project/);
  await assert.rejects(store.read(), /outside project/);
  assert.equal(fs.existsSync(path.join(project, 'new-store')), false);
});

test('saved evidence is hash-checked, safely referenced and includes parent source snapshots', async () => {
  const store = new ResearchStore(directory());
  let childKey;
  let parentKey;
  await store.withLock(async () => {
    const parent = source('Synthetic full source with context before and after.');
    parentKey = await store.saveSource(parent);
    childKey = await store.saveSource(source('source with context', { id: 'synthetic-passage', parentKey,
      parentSha256: parent.sha256, startChar: 15, endChar: 34 }));
    await assert.rejects(store.saveSource({ ...parent, sha256: '0'.repeat(64) }), /evidence hash/);
  });
  const evidence = await store.evidence([childKey, parentKey, childKey]);
  assert.equal(evidence.length, 2);
  assert.equal(evidence.some((entry) => entry.key === parentKey), true);
  await assert.rejects(store.source('../outside.json'), /Invalid evidence reference/);
  const file = path.join(store.directory, 'evidence', childKey + '.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.content = 'Synthetic tampering.';
  fs.writeFileSync(file, JSON.stringify(saved), 'utf8');
  await assert.rejects(store.source(childKey), /hash does not match/);
});

test('throwing inside a transaction releases ownership while preserving the last checkpoint', async () => {
  const store = new ResearchStore(directory());
  await assert.rejects(store.withLock(async () => {
    const state = emptyState();
    state.events.push({ type: 'synthetic checkpoint' });
    await store.save(state);
    throw new Error('Synthetic interrupted transaction.');
  }), /Synthetic interrupted/);
  assert.equal(fs.existsSync(store.lockFile), false);
  assert.deepEqual((await store.read()).events, [{ type: 'synthetic checkpoint' }]);
  await store.withLock(async () => {});
});

test('CLI exports reject live store destinations before reading or writing research data', async (t) => {
  const { main } = require('../../src/cli/research');
  const synthetic = path.join(path.parse(__dirname).root, 'iris-synthetic-unused-export-' + crypto.randomUUID());
  t.mock.method(ResearchStore.prototype, 'read', async () => { throw new Error('Protected export must not reach a store read.'); });
  for (const suffix of ['state.json', 'reports/example.json', 'evidence/example.json']) {
    await assert.rejects(main(['export', '--data-dir', synthetic, '--out', path.join(synthetic, suffix)], { print: () => {} }), /Export must be outside/);
  }
  assert.equal(fs.existsSync(synthetic), false);
});

test('CLI export protects the live store through an outside-looking resolved output alias', async (t) => {
  const { main } = require('../../src/cli/research');
  const root = path.parse(__dirname).root;
  const synthetic = path.join(root, 'iris-synthetic-unused-store-' + crypto.randomUUID());
  const alias = path.join(root, 'iris-synthetic-unused-alias-' + crypto.randomUUID());
  const promises = require('node:fs/promises');
  const realpath = promises.realpath;
  t.mock.method(promises, 'realpath', async (target) => {
    if (target === synthetic || target === alias) return synthetic;
    return realpath(target);
  });
  t.mock.method(ResearchStore.prototype, 'read', async () => { throw new Error('An aliased protected export must not read the store.'); });
  await assert.rejects(main(['export', '--data-dir', synthetic, '--out', path.join(alias, 'state.json')], { print: () => {} }), /Export must be outside/);
  assert.equal(fs.existsSync(synthetic), false);
  assert.equal(fs.existsSync(alias), false);
});

test('terminal job archival preserves durable records while keeping active jobs in the live queue', async () => {
  const store = new ResearchStore(directory());
  const state = emptyState();
  state.jobs = Array.from({ length: 600 }, (_, index) => ({ id: crypto.randomUUID(), status: 'done', kind: 'research',
    payload: { query: 'synthetic archival example ' + index } }));
  const active = { id: crypto.randomUUID(), status: 'queued', kind: 'research', payload: { query: 'synthetic active work' } };
  state.jobs.push(active);
  const first = structuredClone(state.jobs[0]);
  await store.withLock(async () => { await store.save(state); });
  const restored = await store.read();
  assert.equal(restored.jobs.length, 500);
  assert.equal(restored.archivedJobs, 101);
  assert.equal(restored.jobs.some((entry) => entry.id === active.id), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store.directory, 'jobs', first.id + '.json'), 'utf8')), first);
  assert.equal(fs.readdirSync(path.join(store.directory, 'jobs')).length, 101);
});
