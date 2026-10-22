'use strict';
// preload.js with a mocked electron: the exact window.rc surface, how replies become values or
// Errors, and that progress subscriptions can be removed.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const PRELOAD = path.join(__dirname, '..', '..', 'src', 'main', 'preload.js');

/** Loads preload.js with `electron` replaced by a mock; returns the exposed API and the mock. */
function loadPreload(replies = {}) {
  const exposed = {};
  const invoked = [];
  const listeners = new Map();
  const electron = {
    contextBridge: {
      exposeInMainWorld(name, api) { exposed[name] = api; },
    },
    ipcRenderer: {
      invoke(channel, ...args) {
        invoked.push({ channel, args });
        const reply = typeof replies[channel] === 'function' ? replies[channel](...args) : replies[channel];
        return Promise.resolve(reply);
      },
      on(channel, fn) {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(fn);
      },
      removeListener(channel, fn) {
        if (listeners.has(channel)) listeners.get(channel).delete(fn);
      },
    },
  };
  const originalLoad = Module._load;
  Module._load = function load(request, ...rest) {
    if (request === 'electron') return electron;
    return originalLoad.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve(PRELOAD)];
    require(PRELOAD);
  } finally {
    Module._load = originalLoad;
  }
  const emit = (channel, payload) => {
    for (const fn of listeners.get(channel) || []) fn({ sender: 'ipc event' }, payload);
  };
  return { rc: exposed.rc, exposed, invoked, listeners, emit };
}

test('window.rc exposes exactly the SPEC bridge, plus the platform', () => {
  const { rc, exposed } = loadPreload();
  assert.deepEqual(Object.keys(exposed), ['rc']);
  assert.deepEqual(Object.keys(rc).sort(), [
    'cancelScan', 'getSettings', 'onScanProgress', 'onVerifyProgress', 'openProject', 'platform', 'readSource',
    'recentProjects', 'saveEdits', 'scan', 'setSettings', 'verify',
  ]);
  assert.equal(rc.platform, process.platform);
  for (const [name, value] of Object.entries(rc)) {
    if (name !== 'platform') assert.equal(typeof value, 'function', name);
  }
});

test('each call goes to its channel with its arguments in order', async () => {
  const ok = { ok: true, value: 'v' };
  const { rc, invoked } = loadPreload(new Proxy({}, { get: () => ok }));
  await rc.recentProjects();
  await rc.scan('C:\\p');
  await rc.cancelScan();
  await rc.verify('C:\\p', ['id1']);
  await rc.readSource('C:\\p', 'a.py', 3, 9);
  await rc.saveEdits('C:\\p', 'a.py', [{ source: {}, newValue: 'x' }], 'abc');
  await rc.getSettings();
  await rc.setSettings({ view: 'map' });
  await rc.openProject();
  assert.deepEqual(invoked, [
    { channel: 'rc:recent-projects', args: [] },
    { channel: 'rc:scan', args: ['C:\\p'] },
    { channel: 'rc:cancel-scan', args: [] },
    { channel: 'rc:verify', args: ['C:\\p', ['id1']] },
    { channel: 'rc:read-source', args: ['C:\\p', 'a.py', 3, 9] },
    { channel: 'rc:save-edits', args: ['C:\\p', 'a.py', [{ source: {}, newValue: 'x' }], 'abc'] },
    { channel: 'rc:get-settings', args: [] },
    { channel: 'rc:set-settings', args: [{ view: 'map' }] },
    { channel: 'rc:open-project', args: [] },
  ]);
});

test('a successful reply resolves with its value; a failed one rejects with its plain message', async () => {
  const inventory = { version: 1, calls: [] };
  const { rc } = loadPreload({
    'rc:scan': (root) => (root === 'good' ? { ok: true, value: inventory } : { ok: false, code: 'CANCELLED', message: 'The scan was stopped.' }),
    'rc:verify': { ok: false },
    'rc:get-settings': undefined,
  });
  assert.equal(await rc.scan('good'), inventory);
  await assert.rejects(rc.scan('bad'), (err) => err instanceof Error && err.message === 'The scan was stopped.');
  await assert.rejects(rc.verify('x'), { message: 'Something went wrong.' });
  await assert.rejects(rc.getSettings(), { message: 'Something went wrong.' });
});

test('saveEdits and openProject pass their { ok, ... } replies through without throwing', async () => {
  const refused = { ok: false, code: 'FILE_CHANGED', message: 'The file changed since the scan; scan again.' };
  const { rc } = loadPreload({ 'rc:save-edits': refused, 'rc:open-project': { ok: false, canceled: true } });
  assert.deepEqual(await rc.saveEdits('r', 'f', [], 's'), refused);
  assert.deepEqual(await rc.openProject(), { ok: false, canceled: true });
});

test('progress subscriptions get the payload only and can be removed', () => {
  const { rc, emit, listeners } = loadPreload();
  const scan = [];
  const verify = [];
  const offScan = rc.onScanProgress((p) => scan.push(p));
  const offVerify = rc.onVerifyProgress((p) => verify.push(p));
  rc.onScanProgress(() => { throw new Error('a broken listener'); });
  const original = console.error;
  console.error = () => {};
  try {
    emit('rc:scan-progress', { phase: 'reading', done: 1, total: 2 });
  } finally {
    console.error = original;
  }
  emit('rc:verify-progress', { phase: 'verifying', done: 1, total: 1 });
  assert.deepEqual(scan, [{ phase: 'reading', done: 1, total: 2 }], 'the IPC event object is not passed to the page');
  assert.deepEqual(verify, [{ phase: 'verifying', done: 1, total: 1 }]);
  offScan();
  offVerify();
  emit('rc:scan-progress', { phase: 'done', done: 2, total: 2 });
  assert.equal(scan.length, 1);
  assert.equal(listeners.get('rc:verify-progress').size, 0);
  assert.throws(() => rc.onScanProgress('not a function'), TypeError);
});
