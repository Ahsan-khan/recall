'use strict';
// main.js against a mocked electron module: the window and its security settings, the IPC
// checks, settings and the API key, recent projects, readSource, saveEdits and verify.
// Scans and saves run in real worker threads against a fake src/core in a temp folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');

const MAIN = path.join(__dirname, '..', '..', 'src', 'main', 'main.js');
const { start, _test, NO_KEY_MESSAGE } = require(MAIN);

const IS_WIN = process.platform === 'win32';
const KEY = 'sk-test-key-123';
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The owner's environment must not leak into these tests.
const savedEnv = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, IRIS_DATA_DIR: process.env.IRIS_DATA_DIR };
delete process.env.ANTHROPIC_API_KEY;
delete process.env.IRIS_DATA_DIR;

// ------------------------------------------------------------------------------------------------
// A fake core (scan, edit, verify). A value starting with "RO:" is read-only.

const FAKE_INDEX = `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function scanProject(root, { onProgress = () => {}, signal, discovery } = {}) {
  if (fs.existsSync(path.join(root, 'discovery-options.flag'))) {
    if (!discovery || discovery.enabled !== true || discovery.apiKey !== '${KEY}') throw new Error('fake discovery did not receive configured credentials');
    if (!discovery.cacheDir || path.resolve(discovery.cacheDir).toLowerCase().startsWith(path.resolve(root).toLowerCase())) throw new Error('fake discovery cache is in the project');
  }
  if (fs.existsSync(path.join(root, 'disabled-discovery.flag')) && (!discovery || discovery.enabled !== false || discovery.apiKey !== undefined)) throw new Error('fake discovery was not disabled');
  if (fs.existsSync(path.join(root, 'slow.flag'))) {
    for (let i = 0; i < 300; i++) { if (signal && signal.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; } await sleep(10); }
  }
  const names = fs.readdirSync(root).filter((n) => n.endsWith('.py')).sort();
  onProgress({ phase: 'reading', done: 0, total: names.length });
  const files = [];
  const calls = [];
  for (const name of names) {
    const bytes = fs.readFileSync(path.join(root, name));
    files.push({ path: name, language: 'python', sha256: sha(bytes), size: bytes.length, ai: true });
    let from = 0;
    let n = 0;
    for (;;) {
      const open = bytes.indexOf(0x22, from);
      const close = open < 0 ? -1 : bytes.indexOf(0x22, open + 1);
      if (open < 0 || close < 0) break;
      from = close + 1;
      const value = bytes.subarray(open + 1, close).toString('utf8');
      const ro = value.startsWith('RO:');
      calls.push({
        id: sha(Buffer.from(name + '#' + n)).slice(0, 16), file: name, line: 1, column: 1, endLine: 1, language: 'python',
        api: { id: 'anthropic.messages.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message' },
        model: { value: null }, enclosing: { kind: 'module', name: '', qualname: '' }, name: 'Prompt ' + n,
        prompt: { status: 'complete', parts: [{ slot: 'system', role: 'system', segments: [{
          type: 'text', value, editable: !ro, ...(ro ? { readonlyReason: 'Read-only for the test.' } : {}),
          source: { file: name, start: open, end: close + 1, line: 1, column: open + 1, endLine: 1, endColumn: close + 2,
            literal: { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: open + 1, contentEnd: close, transforms: [], newline: '\\n' } },
        }] }] },
        verification: { state: 'unchecked' },
      });
      n++;
    }
  }
  onProgress({ phase: 'done', done: names.length, total: names.length });
  return {
    version: 1, root, scannedAt: new Date().toISOString(), durationMs: 1,
    stats: { files: names.length, aiFiles: names.length, calls: calls.length, complete: calls.length, partial: 0, unresolved: 0,
      verified: 0, mismatch: 0, unchecked: calls.length, issues: 1 },
    files, calls, issues: [{ file: names[0] || 'none', line: 1, kind: 'possible-call', message: 'a fake issue' }],
  };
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
  if (edits.some((e) => e.newValue.includes('"'))) return { ok: false, code: 'CANNOT_ENCODE', message: 'This fake cannot write a quote.' };
  if (edits.some((e) => e.newValue === 'SLOW')) await new Promise((r) => setTimeout(r, 600));
  let out = bytes;
  const sorted = [...edits].sort((a, b) => b.source.literal.contentStart - a.source.literal.contentStart);
  for (const e of sorted) {
    out = Buffer.concat([out.subarray(0, e.source.literal.contentStart), Buffer.from(e.newValue, 'utf8'), out.subarray(e.source.literal.contentEnd)]);
  }
  fs.writeFileSync(abs, out);
  return { ok: true, sha256: sha(out), changed: sorted.map((e) => ({ start: e.source.literal.contentStart, end: e.source.literal.contentStart + Buffer.byteLength(e.newValue) })) };
}
module.exports = { applyEdits };
`;

const FAKE_VERIFY = `'use strict';
// Behaves like core/verify.js: callIds pick the files, the result is a VerifyResult, and a stop
// resolves with what was finished (aborted: true).
const fs = require('node:fs');
const path = require('node:path');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function verifyInventory(inventory, options = {}) {
  const { apiKey, cacheDir, onProgress = () => {}, signal, concurrency, root, callIds } = options;
  if (apiKey !== '${KEY}') throw new Error('fake verifier got the wrong key');
  if (!cacheDir || !fs.existsSync(cacheDir)) throw new Error('fake verifier: no cache folder');
  if (concurrency !== 4) throw new Error('fake verifier: concurrency');
  if (path.resolve(cacheDir).toLowerCase().startsWith(path.resolve(root).toLowerCase())) throw new Error('cache inside the project');
  if (fs.existsSync(path.join(root, 'keyerror.flag'))) throw new Error('401 invalid x-api-key ' + apiKey);
  if (inventory.issues.some((i) => i.kind === 'reader-missed')) throw new Error('earlier reader findings were passed in as scanner issues');
  const wanted = Array.isArray(callIds) ? new Set(callIds) : null;
  const files = [...new Set((wanted ? inventory.calls.filter((c) => wanted.has(c.id)) : inventory.calls).map((c) => c.file))].sort();
  const slow = fs.existsSync(path.join(root, 'slowverify.flag'));
  const out = { calls: [], issues: [], files: [], message: null, aborted: false, warnings: [] };
  for (const [i, file] of files.entries()) {
    if (slow && i > 0) for (let k = 0; k < 300 && !(signal && signal.aborted); k++) await sleep(10);
    const fileCalls = inventory.calls.filter((c) => c.file === file);
    if (signal && signal.aborted) {
      out.aborted = true;
      for (const c of fileCalls) out.calls.push({ id: c.id, verification: { state: 'unchecked', message: 'Stopped before Claude read this file.' } });
      out.files.push({ file, state: 'unchecked', message: 'Stopped before Claude read this file.', calls: fileCalls.length, missed: 0 });
      continue;
    }
    for (const c of fileCalls) {
      const state = c.prompt.parts[0].segments[0].value.includes('MISMATCH') ? 'mismatch' : 'verified';
      out.calls.push({ id: c.id, verification: { state, checkedAt: '2026-10-16T00:00:00.000Z' } });
    }
    out.issues.push({ file, line: 99, kind: 'reader-missed', message: 'possible prompt the scanner did not read' });
    out.files.push({ file, state: 'checked', message: null, calls: fileCalls.length, missed: 1 });
    onProgress({ phase: 'verifying', done: i + 1, total: files.length, file });
  }
  return out;
}
module.exports = { verifyInventory };
`;

let tmp;
let coreDir;

test.before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-main-'));
  coreDir = path.join(tmp, 'core');
  fs.mkdirSync(coreDir);
  fs.writeFileSync(path.join(coreDir, 'index.js'), FAKE_INDEX);
  fs.writeFileSync(path.join(coreDir, 'edit.js'), FAKE_EDIT);
  fs.writeFileSync(path.join(coreDir, 'verify.js'), FAKE_VERIFY);
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) if (v !== undefined) process.env[k] = v;
});

let projectCount = 0;
function makeProject(files) {
  const dir = path.join(tmp, `project-${++projectCount}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}

// ------------------------------------------------------------------------------------------------
// The electron mock

function createElectron({ appData, encryption = true, lock = true, isPackaged = false } = {}) {
  const handlers = new Map();
  const log = { setPath: [], quit: 0, enableSandbox: 0, appUserModelId: null, name: null, menus: [], opened: [], dialogs: [] };
  const windows = [];
  let userData = null;

  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.sent = [];
      this.destroyed = false;
      this.reloads = 0;
      this.mainFrame = { parent: null, url: pathToFileURL(path.join(__dirname, 'index.html')).href };
      this.session = { addWordToSpellCheckerDictionary() {} };
    }
    send(channel, payload) { this.sent.push({ channel, payload }); }
    isDestroyed() { return this.destroyed; }
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn; }
    reload() { this.reloads++; }
    toggleDevTools() { this.devtools = (this.devtools || 0) + 1; }
    replaceMisspelling() {}
    setZoomFactor(value) { this.zoom = value; }
  }

  class FakeBrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new FakeWebContents();
      this.destroyed = false;
      this.visible = false;
      windows.push(this);
    }
    loadFile(file) { this.loadedFile = file; return Promise.resolve(); }
    show() { this.visible = true; }
    focus() { this.focused = (this.focused || 0) + 1; }
    restore() {}
    maximize() { this.maximizeCalled = true; }
    setTitleBarOverlay(value) { this.titleBarOverlay = value; }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    isMaximized() { return false; }
    isMinimized() { return false; }
    isFullScreen() { return false; }
    getBounds() { return { x: 40, y: 50, width: 1111, height: 777 }; }
  }

  const app = new EventEmitter();
  Object.assign(app, {
    isPackaged,
    getPath(name) {
      if (name === 'appData') return appData;
      if (name === 'userData') return userData;
      throw new Error('unexpected getPath ' + name);
    },
    setPath(name, value) {
      log.setPath.push([name, value]);
      if (name === 'userData') userData = value;
    },
    setName(name) { log.name = name; },
    enableSandbox() { log.enableSandbox++; },
    requestSingleInstanceLock() { return lock; },
    whenReady() { return Promise.resolve(); },
    quit() { log.quit++; },
    setAppUserModelId(id) { log.appUserModelId = id; },
  });

  const defaultSession = Object.assign(new EventEmitter(), {
    setPermissionRequestHandler(fn) { log.permissionRequest = fn; },
    setPermissionCheckHandler(fn) { log.permissionCheck = fn; },
    webRequest: { onBeforeRequest(filter, fn) { log.requestFilter = filter; log.onBeforeRequest = fn; } },
  });

  const electron = {
    app,
    BrowserWindow: FakeBrowserWindow,
    ipcMain: { handle(channel, fn) { handlers.set(channel, fn); } },
    dialog: {
      next: { canceled: true, filePaths: [] },
      async showOpenDialog(...args) {
        log.dialogs.push(args);
        return electron.dialog.next;
      },
    },
    safeStorage: {
      available: encryption,
      isEncryptionAvailable() { return electron.safeStorage.available; },
      encryptString: (s) => Buffer.from('enc:' + Buffer.from(s, 'utf8').toString('hex'), 'utf8'),
      decryptString: (b) => {
        const t = b.toString('utf8');
        if (!t.startsWith('enc:')) throw new Error('cannot decrypt');
        return Buffer.from(t.slice(4), 'hex').toString('utf8');
      },
    },
    session: { defaultSession },
    Menu: {
      setApplicationMenu(menu) { log.menus.push(menu); },
      buildFromTemplate(template) { return { template, popup() {} }; },
    },
    screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
    shell: { async openExternal(url) { log.opened.push(url); } },
  };
  return { electron, handlers, log, windows, getUserData: () => userData };
}

/** Starts main.js with a fresh mock; returns helpers to call the IPC handlers as the page. */
async function boot(options = {}) {
  const appData = options.appData || fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const mock = createElectron({ appData, ...options });
  const started = start({ electron: mock.electron, coreDir, graceMs: 300, progressIntervalMs: 5 });
  await started.ready;
  const win = () => mock.windows.at(-1);
  const event = () => ({ sender: win().webContents, senderFrame: win().webContents.mainFrame });
  const invoke = (channel, ...args) => mock.handlers.get(channel)(event(), ...args);
  const value = async (channel, ...args) => {
    const reply = await invoke(channel, ...args);
    assert.equal(reply.ok, true, `${channel} failed: ${reply.message}`);
    return reply.value;
  };
  const open = async (dir) => {
    mock.electron.dialog.next = { canceled: false, filePaths: [dir] };
    const reply = await invoke('rc:open-project');
    assert.equal(reply.ok, true);
    return reply.root;
  };
  return { ...mock, appData, started, win, invoke, value, open, settingsFile: started.internals && started.internals.settingsFile };
}

const segmentOf = (inventory, i = 0) => inventory.calls[i].prompt.parts[0].segments[0];

/** Main's own copy of a project's last scan. */
function storedInventory(ctx, root) {
  for (const project of ctx.started.internals.projects.values()) if (project.root === root) return project.inventory;
  return null;
}

// ------------------------------------------------------------------------------------------------
// Start-up and the window

test('start pins the data folder, names the app, enables the sandbox and takes the lock', async () => {
  const ctx = await boot();
  assert.deepEqual(ctx.log.setPath, [['userData', path.join(ctx.appData, 'Iris')]]);
  assert.equal(ctx.log.name, 'Iris');
  assert.equal(ctx.log.enableSandbox, 1);
  if (IS_WIN) assert.equal(ctx.log.appUserModelId, 'com.akhan.iris');
  assert.equal(ctx.started.internals.cacheDir, path.join(ctx.appData, 'Iris', 'verify-cache'));
  for (const other of ['recaller', 'recaller code']) {
    assert.ok(!ctx.started.internals.userData.toLowerCase().endsWith(path.join('appdata', 'roaming', other)), 'never a Recaller data folder');
  }
  if (process.platform !== 'darwin') assert.deepEqual(ctx.log.menus, [null]);
});

test('the first start as Iris copies the old Recall settings, key state and check cache once', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const old = path.join(appData, 'Recall');
  fs.mkdirSync(path.join(old, 'verify-cache'), { recursive: true });
  fs.mkdirSync(path.join(old, 'Cache'), { recursive: true });
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ theme: 'nord', recentProjects: [] }));
  fs.writeFileSync(path.join(old, 'Local State'), '{"os_crypt":{}}');
  fs.writeFileSync(path.join(old, 'verify-cache', 'abc.json'), '{}');
  fs.writeFileSync(path.join(old, 'Cache', 'data_0'), 'chromium cache');
  const ctx = await boot({ appData });
  const now = path.join(appData, 'Iris');
  assert.equal(ctx.started.internals.userData, now);
  assert.equal(JSON.parse(fs.readFileSync(path.join(now, 'settings.json'), 'utf8')).theme, 'nord');
  assert.equal(fs.readFileSync(path.join(now, 'Local State'), 'utf8'), '{"os_crypt":{}}');
  assert.ok(fs.existsSync(path.join(now, 'verify-cache', 'abc.json')));
  assert.ok(!fs.existsSync(path.join(now, 'Cache')), "Chromium's own cache is not copied");
  assert.ok(fs.existsSync(path.join(old, 'settings.json')), 'the old folder is left as it was');
  // once the new folder exists, nothing is copied again
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ theme: 'royal' }));
  assert.deepEqual(_test.carryOldData(old, now), []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(now, 'settings.json'), 'utf8')).theme, 'nord');
  // no old folder: nothing happens
  const fresh = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  assert.deepEqual(_test.carryOldData(path.join(fresh, 'Recall'), path.join(fresh, 'Iris')), []);
  assert.ok(!fs.existsSync(path.join(fresh, 'Iris')));
});

test('IRIS_DATA_DIR never copies the old Recall data', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  fs.mkdirSync(path.join(appData, 'Recall'));
  fs.writeFileSync(path.join(appData, 'Recall', 'settings.json'), '{}');
  const dev = path.join(tmp, 'dev-data-nocopy');
  process.env.IRIS_DATA_DIR = dev;
  try {
    await boot({ appData });
    assert.ok(!fs.existsSync(path.join(dev, 'settings.json')) || fs.readFileSync(path.join(dev, 'settings.json'), 'utf8') !== '{}');
    assert.ok(!fs.existsSync(path.join(appData, 'Iris')));
  } finally {
    delete process.env.IRIS_DATA_DIR;
  }
});

test('a second instance quits at once and registers nothing', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const mock = createElectron({ appData, lock: false });
  const started = start({ electron: mock.electron, coreDir });
  assert.equal(await started.ready, false);
  assert.equal(mock.log.quit, 1);
  assert.equal(mock.handlers.size, 0);
  assert.equal(mock.windows.length, 0);
});

test('IRIS_DATA_DIR moves the data folder in development only', async () => {
  const dev = path.join(tmp, 'dev-data');
  process.env.IRIS_DATA_DIR = dev;
  try {
    const devCtx = await boot();
    assert.equal(devCtx.getUserData(), dev);
    const packaged = await boot({ isPackaged: true });
    assert.equal(packaged.getUserData(), path.join(packaged.appData, 'Iris'));
  } finally {
    delete process.env.IRIS_DATA_DIR;
  }
});

test('the window is isolated and sandboxed, with the hidden title bar and overlay', async () => {
  const ctx = await boot();
  assert.equal(ctx.windows.length, 1);
  const o = ctx.win().options;
  assert.equal(o.title, 'Iris');
  assert.equal(o.show, false);
  assert.equal(o.titleBarStyle, 'hidden');
  if (process.platform !== 'darwin') assert.deepEqual(o.titleBarOverlay, { color: '#f5f3ee', symbolColor: '#33282b', height: 60 });
  assert.equal(o.backgroundColor, '#f5f3ee');
  const w = o.webPreferences;
  assert.equal(w.contextIsolation, true);
  assert.equal(w.sandbox, true);
  assert.equal(w.nodeIntegration, false);
  assert.equal(w.nodeIntegrationInWorker, false);
  assert.equal(w.nodeIntegrationInSubFrames, false);
  assert.equal(w.webviewTag, false);
  assert.equal(w.navigateOnDragDrop, false);
  assert.equal(w.preload, path.join(path.dirname(MAIN), 'preload.js'));
  assert.ok(fs.existsSync(w.preload));
  assert.equal(ctx.win().loadedFile, path.join(path.dirname(MAIN), '..', 'renderer', 'index.html'));
  ctx.win().emit('ready-to-show');
  assert.equal(ctx.win().visible, true);
});

test('every window.rc channel is registered', async () => {
  const ctx = await boot();
  assert.deepEqual([...ctx.handlers.keys()].sort(), [
    'rc:cancel-scan', 'rc:get-settings', 'rc:open-project', 'rc:read-source', 'rc:recent-projects',
    'rc:save-edits', 'rc:scan', 'rc:set-settings', 'rc:verify',
  ]);
});

test('the page cannot navigate, open windows or attach webviews; https links open in the browser', async () => {
  const ctx = await boot();
  const contents = new EventEmitter();
  contents.setWindowOpenHandler = (fn) => { contents.openHandler = fn; };
  ctx.electron.app.emit('web-contents-created', {}, contents);
  for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
    let prevented = false;
    contents.emit(name, { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true, `${name} is prevented`);
  }
  for (const url of ['https://console.anthropic.com/settings/keys', 'http://example.com', 'file:///C:/Windows/win.ini', 'javascript:alert(1)']) {
    assert.deepEqual(contents.openHandler({ url }), { action: 'deny' });
  }
  await sleep(0);
  assert.deepEqual(ctx.log.opened, ['https://console.anthropic.com/settings/keys']);
});

test('the session refuses permissions, downloads and network requests', async () => {
  const ctx = await boot();
  const answer = (permission) => new Promise((resolve) => ctx.log.permissionRequest({}, permission, resolve));
  assert.equal(await answer('media'), false);
  assert.equal(await answer('geolocation'), false);
  assert.equal(await answer('clipboard-sanitized-write'), true);
  assert.equal(ctx.log.permissionCheck({}, 'notifications'), false);
  let prevented = false;
  ctx.electron.session.defaultSession.emit('will-download', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(ctx.log.requestFilter, { urls: ['<all_urls>'] });
  const verdict = (url) => new Promise((resolve) => ctx.log.onBeforeRequest({ url }, (r) => resolve(r.cancel)));
  assert.equal(await verdict('https://api.anthropic.com/v1/messages'), true);
  assert.equal(await verdict('wss://example.com/'), true);
  assert.equal(await verdict(pathToFileURL(path.join(path.dirname(MAIN), '..', 'renderer', 'styles.css')).href), false);
});

test('isAllowedRequest: no network, and files only from the app folder', () => {
  const appDir = path.join(tmp, 'app');
  const inside = pathToFileURL(path.join(appDir, 'src', 'renderer', 'fonts', 'geist.woff2')).href;
  assert.equal(_test.isAllowedRequest(inside, appDir), true);
  assert.equal(_test.isAllowedRequest(pathToFileURL(path.join(tmp, 'project', 'secret.env')).href, appDir), false);
  assert.equal(_test.isAllowedRequest(pathToFileURL(appDir).href, appDir), false);
  for (const url of ['http://localhost:3000/', 'https://a.b/', 'ws://x/', 'wss://x/', 'ftp://x/', 'not a url']) {
    assert.equal(_test.isAllowedRequest(url, appDir), false, url);
  }
  assert.equal(_test.isAllowedRequest('devtools://devtools/bundled/inspector.html', appDir), true);
  assert.equal(_test.isAllowedRequest('data:text/plain,hi', appDir), true);
  if (IS_WIN) assert.equal(_test.isAllowedRequest('file://server/share/x.txt', appDir), false);
});

test('IPC from another window or a subframe is refused', async () => {
  const ctx = await boot();
  const handler = ctx.handlers.get('rc:get-settings');
  const other = new EventEmitter();
  other.isDestroyed = () => false;
  assert.deepEqual(await handler({ sender: other, senderFrame: { parent: null, url: 'file:///x' } }),
    { ok: false, code: 'NOT_ALLOWED', message: 'Not allowed.' });
  const contents = ctx.win().webContents;
  assert.equal((await handler({ sender: contents, senderFrame: { parent: {}, url: 'file:///x' } })).ok, false);
  assert.equal((await handler({ sender: contents, senderFrame: { parent: null, url: 'https://evil.example/' } })).ok, false);
  assert.equal((await handler({ sender: contents, senderFrame: null })).ok, false);
  assert.equal((await handler({ sender: contents, senderFrame: contents.mainFrame })).ok, true);
});

// ------------------------------------------------------------------------------------------------
// Projects

test('openProject: a cancelled picker changes nothing; a picked folder becomes a recent project', async () => {
  const ctx = await boot();
  ctx.electron.dialog.next = { canceled: true, filePaths: [] };
  assert.deepEqual(await ctx.invoke('rc:open-project'), { ok: false, canceled: true });
  assert.deepEqual(await ctx.value('rc:recent-projects'), []);
  const dir = makeProject({ 'a.py': 'x = "hi"\n' });
  ctx.electron.dialog.next = { canceled: false, filePaths: [dir] };
  assert.deepEqual(await ctx.invoke('rc:open-project'), { ok: true, root: dir, name: path.basename(dir) });
  assert.deepEqual(ctx.log.dialogs[1][1].properties, ['openDirectory', 'dontAddToRecent']);
  assert.equal(ctx.log.dialogs[1][0], ctx.win(), 'the picker belongs to the window');
  assert.deepEqual(await ctx.value('rc:recent-projects'), [{ root: dir, name: path.basename(dir), lastScan: null, missing: false }]);
  const saved = JSON.parse(fs.readFileSync(ctx.settingsFile, 'utf8'));
  assert.deepEqual(saved.recentProjects, [{ root: dir, name: path.basename(dir), lastScan: null }]);
  assert.deepEqual(fs.readdirSync(path.dirname(ctx.settingsFile)).filter((n) => n.includes('.tmp-')), [], 'no temporary files left');
  ctx.electron.dialog.next = { canceled: false, filePaths: [path.join(dir, 'a.py')] };
  assert.deepEqual(await ctx.invoke('rc:open-project'), { ok: false, code: 'NOT_A_FOLDER', message: 'That is not a folder.' });
});

test('scan refuses folders that were not opened, relative paths and odd values', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hi"\n' });
  for (const root of [dir, 'relative/folder', '', 42, null, { root: dir }, dir + '\0x']) {
    const reply = await ctx.invoke('rc:scan', root);
    assert.equal(reply.ok, false, `refused: ${String(root)}`);
  }
  const reply = await ctx.invoke('rc:scan', dir);
  assert.deepEqual(reply, { ok: false, code: 'NOT_ALLOWED', message: 'Open this folder with "Open a project folder" first.' });
});

test('scan returns the inventory, streams progress to the page and records lastScan', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\n', 'b.py': 'y = "RO:fixed"\n' });
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', IS_WIN ? root.toUpperCase() : root);
  assert.equal(inventory.root, root, 'the scan uses the folder as it was opened');
  assert.equal(inventory.calls.length, 2);
  const progress = ctx.win().webContents.sent.filter((m) => m.channel === 'rc:scan-progress').map((m) => m.payload);
  assert.ok(progress.length >= 2);
  assert.deepEqual({ root: progress.at(-1).root, job: progress.at(-1).job, phase: progress.at(-1).phase }, { root, job: 'scan', phase: 'done' });
  const recent = await ctx.value('rc:recent-projects');
  assert.equal(recent[0].lastScan, inventory.scannedAt);
});

test('Claude discovery defaults on, passes configured credentials only to the worker, and respects the saved opt-out', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const ctx = await boot({ appData });
  assert.equal((await ctx.value('rc:get-settings')).discoveryOnScan, true);
  await ctx.value('rc:set-settings', { apiKey: KEY });
  const root = await ctx.open(makeProject({ 'a.py': 'x = "synthetic kite"\n', 'discovery-options.flag': '' }));
  const inv = await ctx.value('rc:scan', root);
  assert.equal(inv.calls.length, 1);
  assert.ok(!JSON.stringify(inv).includes(KEY));
  assert.ok(!JSON.stringify(ctx.win().webContents.sent).includes(KEY));
  for (const discoveryOnScan of [null, 'true', 1, {}, []]) {
    assert.equal((await ctx.invoke('rc:set-settings', { discoveryOnScan })).code, 'INVALID_INPUT');
  }
  await ctx.value('rc:set-settings', { discoveryOnScan: false });
  const restarted = await boot({ appData });
  assert.equal((await restarted.value('rc:get-settings')).discoveryOnScan, false);
  const other = await restarted.open(makeProject({ 'a.py': 'x = "synthetic boat"\n', 'disabled-discovery.flag': '' }));
  assert.equal((await restarted.value('rc:scan', other)).calls.length, 1);
});

test('cancelScan stops a running scan with a plain message', async () => {
  const ctx = await boot();
  const root = await ctx.open(makeProject({ 'slow.flag': '', 'a.py': 'x = "hi"\n' }));
  const scanning = ctx.invoke('rc:scan', root);
  await sleep(100);
  assert.deepEqual(await ctx.value('rc:cancel-scan'), true);
  assert.deepEqual(await scanning, { ok: false, code: 'CANCELLED', message: 'The scan was stopped.' });
  assert.deepEqual(await ctx.value('rc:cancel-scan'), false);
});

test('a missing src/core gives a plain message instead of a crash', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const mock = createElectron({ appData });
  await start({ electron: mock.electron, coreDir: path.join(tmp, 'no-core-here') }).ready;
  const dir = makeProject({ 'a.py': 'x = "hi"\n' });
  mock.electron.dialog.next = { canceled: false, filePaths: [dir] };
  const event = { sender: mock.windows[0].webContents, senderFrame: mock.windows[0].webContents.mainFrame };
  await mock.handlers.get('rc:open-project')(event);
  assert.deepEqual(await mock.handlers.get('rc:scan')(event, dir),
    { ok: false, code: 'CORE_MISSING', message: 'Scanning is not available yet: src/core/index.js is missing.' });
});

test('recent projects survive a restart and stay allowed; a corrupt settings file falls back', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const first = await boot({ appData });
  const dir = makeProject({ 'a.py': 'x = "hi"\n' });
  await first.open(dir);
  await first.value('rc:set-settings', { view: 'map' });
  const second = await boot({ appData });
  assert.equal((await second.value('rc:scan', dir)).calls.length, 1, 'a recent project may be scanned without the picker');
  assert.equal((await second.value('rc:get-settings')).view, 'map');
  fs.writeFileSync(second.settingsFile, '{ not json');
  const third = await boot({ appData });
  assert.equal((await third.value('rc:get-settings')).view, 'map', 'read from settings.json.bak');
  fs.writeFileSync(third.settingsFile, '{ not json');
  fs.writeFileSync(third.settingsFile + '.bak', '[]');
  const fourth = await boot({ appData });
  assert.deepEqual(await fourth.value('rc:get-settings'), { hasKey: false, keySource: null, verifyOnScan: false, discoveryOnScan: true, view: 'list', zoom: 0.9 });
  assert.equal((await fourth.invoke('rc:scan', dir)).code, 'NOT_ALLOWED');
});

// ------------------------------------------------------------------------------------------------
// readSource

test('readSource refuses paths that leave the project or that Windows treats specially', async () => {
  const ctx = await boot();
  const root = await ctx.open(makeProject({ 'a.py': 'x = "hi"\n', 'sub/b.py': 'y = 1\n' }));
  const bad = ['../a.py', 'sub/../../a.py', '/etc/passwd', '', 'sub//b.py', './a.py', 'a.py\0', 42, null,
    path.join(root, 'a.py')];
  if (IS_WIN) bad.push('..\\a.py', 'C:/Windows/win.ini', 'C:a.py', '\\\\server\\share\\a.py', 'a.py:stream', 'NUL', 'con.py', 'sub/aux', 'a.py.', 'a.py ', 'a?.py');
  for (const file of bad) {
    const reply = await ctx.invoke('rc:read-source', root, file, 1, 5);
    assert.equal(reply.ok, false, `refused: ${JSON.stringify(file)}`);
  }
  assert.equal((await ctx.invoke('rc:read-source', root, 'missing.py', 1, 5)).code, 'NOT_FOUND');
  assert.equal((await ctx.invoke('rc:read-source', root, 'sub', 1, 5)).code, 'NOT_A_FILE');
  for (const [a, b] of [[0, 5], [1.5, 2], [5, 1], ['1', 2], [1, Infinity], [-1, 2]]) {
    assert.equal((await ctx.invoke('rc:read-source', root, 'a.py', a, b)).code, 'INVALID_INPUT', `lines ${a}-${b}`);
  }
  assert.equal((await ctx.invoke('rc:read-source', root, IS_WIN ? 'sub\\b.py' : 'sub/b.py', 1, 1)).ok, true);
});

test('readSource refuses a link that leads outside the project', async (t) => {
  const ctx = await boot();
  const outside = makeProject({ 'secret.py': 'TOKEN = "x"\n' });
  const dir = makeProject({ 'a.py': 'x = "hi"\n' });
  try {
    fs.symlinkSync(outside, path.join(dir, 'linked'), 'junction');
  } catch (err) {
    t.skip(`links can't be made here (${err.code})`);
    return;
  }
  const root = await ctx.open(dir);
  const reply = await ctx.invoke('rc:read-source', root, 'linked/secret.py', 1, 1);
  assert.equal(reply.ok, false);
  assert.equal(reply.code, 'OUTSIDE_PROJECT');
});

test('readSource returns exact lines and byte offsets (BOM, CRLF, lone CR, emoji, CJK)', async () => {
  const ctx = await boot();
  const text = '\uFEFFfirst 😀\r\nsecond 中文\rthird\n\nlast';
  const dir = makeProject({});
  fs.writeFileSync(path.join(dir, 'p.md'), text, 'utf8');
  const root = await ctx.open(dir);
  const bytes = fs.readFileSync(path.join(dir, 'p.md'));
  const all = await ctx.value('rc:read-source', root, 'p.md', 1, 100);
  assert.deepEqual(all.lines, ['first 😀', 'second 中文', 'third', '', 'last']);
  assert.equal(all.startLine, 1);
  assert.equal(all.endLine, 5);
  assert.equal(all.totalLines, 5);
  assert.equal(all.sha256, sha(bytes));
  assert.equal(all.bom, true);
  assert.equal(all.invalidUtf8, false);
  assert.equal(all.lineStarts[0], 3, 'the BOM counts in byte offsets');
  all.lines.forEach((line, i) => {
    assert.equal(bytes.subarray(all.lineStarts[i], all.lineEnds[i]).toString('utf8'), line, `line ${i + 1} sits at its bytes`);
  });
  const some = await ctx.value('rc:read-source', root, 'p.md', 2, 3);
  assert.deepEqual(some.lines, ['second 中文', 'third']);
  assert.equal(some.lineStarts[0], all.lineStarts[1]);
  const past = await ctx.value('rc:read-source', root, 'p.md', 9, 12);
  assert.deepEqual([past.lines, past.startLine, past.endLine, past.totalLines], [[], 9, 8, 5]);
});

test('readSourceLines marks invalid UTF-8 and counts a final newline as an empty line', () => {
  const file = path.join(tmp, 'bad-utf8.txt');
  fs.writeFileSync(file, Buffer.from([0x61, 0xff, 0x62, 0x0a]));
  const out = _test.readSourceLines(file, 1, 10);
  assert.equal(out.invalidUtf8, true);
  assert.deepEqual(out.lines, ['a\uFFFDb', '']);
  assert.equal(out.bom, false);
  assert.equal(out.lineStarts[1], 4);
});

// ------------------------------------------------------------------------------------------------
// saveEdits

test('saveEdits writes scanned, editable text into the file and returns the fresh inventory', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\ny = "second"\n' });
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', root);
  const seg = segmentOf(inventory, 1);
  const reply = await ctx.invoke('rc:save-edits', root, 'a.py', [{ source: seg.source, newValue: 'changed 😀' }], inventory.files[0].sha256);
  assert.equal(reply.ok, true, reply.message);
  const bytes = fs.readFileSync(path.join(dir, 'a.py'));
  assert.equal(bytes.toString('utf8'), 'x = "hello"\ny = "changed 😀"\n');
  assert.equal(reply.sha256, sha(bytes));
  assert.equal(segmentOf(reply.inventory, 1).value, 'changed 😀');
  assert.deepEqual(fs.readdirSync(dir), ['a.py'], 'nothing new in the project');
  const progress = ctx.win().webContents.sent.filter((m) => m.channel === 'rc:scan-progress' && m.payload.job === 'save');
  assert.ok(progress.length >= 1, 'the rescan after saving reports progress');
  // The next save starts from the fresh scan.
  const again = await ctx.invoke('rc:save-edits', root, 'a.py', [{ source: segmentOf(reply.inventory, 0).source, newValue: 'hi' }], reply.inventory.files[0].sha256);
  assert.equal(again.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.py'), 'utf8'), 'x = "hi"\ny = "changed 😀"\n');
});

test('saveEdits refuses text the scan did not find, read-only text, and stale or bad hashes', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\ny = "RO:fixed"\n', 'b.py': 'z = "other"\n' });
  const root = await ctx.open(dir);
  assert.equal((await ctx.invoke('rc:save-edits', root, 'a.py', [], 'a'.repeat(64))).code, 'NOT_SCANNED');
  const inventory = await ctx.value('rc:scan', root);
  const a = inventory.files.find((f) => f.path === 'a.py').sha256;
  const seg = segmentOf(inventory, 0);
  const save = (file, edits, hash = a) => ctx.invoke('rc:save-edits', root, file, edits, hash);
  const original = fs.readFileSync(path.join(dir, 'a.py'), 'utf8');

  const moved = { ...seg.source, start: seg.source.start + 1 };
  assert.equal((await save('a.py', [{ source: moved, newValue: 'x' }])).code, 'UNKNOWN_SOURCE');
  const otherLiteral = { ...seg.source, literal: { ...seg.source.literal, transforms: ['dedent'] } };
  assert.equal((await save('a.py', [{ source: otherLiteral, newValue: 'x' }])).code, 'UNKNOWN_SOURCE');
  const ro = segmentOf(inventory, 1);
  assert.deepEqual(await save('a.py', [{ source: ro.source, newValue: 'x' }]), { ok: false, code: 'NOT_EDITABLE', message: 'Read-only for the test.' });
  assert.equal((await save('b.py', [{ source: seg.source, newValue: 'x' }])).code, 'INVALID_INPUT', 'an edit for another file');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 'x' }], 'f'.repeat(64))).code, 'FILE_CHANGED');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 'x' }], 'not-a-hash')).code, 'INVALID_INPUT');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 42 }])).code, 'INVALID_INPUT');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 'broken \uD800' }])).code, 'INVALID_INPUT');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 'one' }, { source: seg.source, newValue: 'two' }])).code, 'INVALID_INPUT');
  assert.equal((await save('a.py', 'not a list')).code, 'INVALID_INPUT');
  assert.equal((await save('../a.py', [{ source: seg.source, newValue: 'x' }])).code, 'INVALID_INPUT');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 'has "quote"' }])).code, 'CANNOT_ENCODE', "edit.js's refusal comes through");
  assert.equal(fs.readFileSync(path.join(dir, 'a.py'), 'utf8'), original, 'nothing was written');

  // The file changes behind the app's back: edit.js refuses, and the old scan is forgotten.
  fs.writeFileSync(path.join(dir, 'b.py'), 'z = "edited elsewhere"\n');
  const bSeg = inventory.calls.find((c) => c.file === 'b.py').prompt.parts[0].segments[0];
  const stale = await save('b.py', [{ source: bSeg.source, newValue: 'mine' }], inventory.files.find((f) => f.path === 'b.py').sha256);
  assert.equal(stale.code, 'FILE_CHANGED');
  assert.equal((await save('a.py', [{ source: seg.source, newValue: 'x' }])).code, 'NOT_SCANNED');
  assert.equal(fs.readFileSync(path.join(dir, 'b.py'), 'utf8'), 'z = "edited elsewhere"\n');
});

test('saveEdits with no real change writes nothing; the same change twice counts once', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\n' });
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', root);
  const seg = segmentOf(inventory);
  const mtime = fs.statSync(path.join(dir, 'a.py')).mtimeMs;
  const same = await ctx.invoke('rc:save-edits', root, 'a.py', [{ source: seg.source, newValue: 'hello' }], inventory.files[0].sha256);
  assert.equal(same.ok, true);
  assert.equal(same.unchanged, true);
  assert.equal(fs.statSync(path.join(dir, 'a.py')).mtimeMs, mtime);
  const twice = await ctx.invoke('rc:save-edits', root, 'a.py',
    [{ source: seg.source, newValue: 'new' }, { source: structuredClone(seg.source), newValue: 'new' }], inventory.files[0].sha256);
  assert.equal(twice.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.py'), 'utf8'), 'x = "new"\n');
});

test('saveEdits is refused while a scan runs', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\n' });
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', root);
  fs.writeFileSync(path.join(dir, 'slow.flag'), '');
  const scanning = ctx.invoke('rc:scan', root);
  await sleep(50);
  const reply = await ctx.invoke('rc:save-edits', root, 'a.py', [{ source: segmentOf(inventory).source, newValue: 'x' }], inventory.files[0].sha256);
  assert.deepEqual(reply, { ok: false, code: 'BUSY', message: 'A scan is running. Save again when it finishes.' });
  await ctx.value('rc:cancel-scan');
  await scanning;
  assert.equal(fs.readFileSync(path.join(dir, 'a.py'), 'utf8'), 'x = "hello"\n');
});

test('saveEdits refuses a file that is itself a link', async (t) => {
  const ctx = await boot();
  const dir = makeProject({ 'real.py': 'x = "hello"\n' });
  try {
    fs.symlinkSync(path.join(dir, 'real.py'), path.join(dir, 'link.py'), 'file');
  } catch (err) {
    t.skip(`file links can't be made here (${err.code})`);
    return;
  }
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', root);
  const call = inventory.calls.find((c) => c.file === 'link.py');
  const reply = await ctx.invoke('rc:save-edits', root, 'link.py', [{ source: call.prompt.parts[0].segments[0].source, newValue: 'x' }],
    inventory.files.find((f) => f.path === 'link.py').sha256);
  assert.equal(reply.code, 'LINKED_FILE');
});

test('saveEdits refuses a file that is a link, also where links need special rights (simulated)', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\n' });
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', root);
  // Windows makes file links only in Developer Mode, so here lstat simply reports one.
  const target = path.join(dir, 'a.py');
  const realLstat = fs.lstatSync;
  fs.lstatSync = function lstatSync(p, ...rest) {
    const stat = realLstat.call(fs, p, ...rest);
    if (path.resolve(String(p)) === target) stat.isSymbolicLink = () => true;
    return stat;
  };
  let reply;
  try {
    reply = await ctx.invoke('rc:save-edits', root, 'a.py', [{ source: segmentOf(inventory).source, newValue: 'changed' }], inventory.files[0].sha256);
  } finally {
    fs.lstatSync = realLstat;
  }
  assert.deepEqual(reply, { ok: false, code: 'LINKED_FILE', message: 'a.py is a link to another file. Iris only saves into real files.' });
  assert.equal(fs.readFileSync(target, 'utf8'), 'x = "hello"\n');
});

test('quitting waits for a save that is writing, then quits', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "hello"\n' });
  const root = await ctx.open(dir);
  const inventory = await ctx.value('rc:scan', root);
  const saving = ctx.invoke('rc:save-edits', root, 'a.py', [{ source: segmentOf(inventory).source, newValue: 'SLOW' }], inventory.files[0].sha256);
  await sleep(150);
  let prevented = 0;
  ctx.electron.app.emit('before-quit', { preventDefault: () => { prevented++; } });
  assert.equal(prevented, 1, 'the quit waits');
  assert.equal(ctx.log.quit, 0);
  const reply = await saving;
  assert.equal(reply.ok, true);
  await sleep(20);
  assert.equal(ctx.log.quit, 1, 'and then quits');
  ctx.electron.app.emit('before-quit', { preventDefault: () => { prevented++; } });
  assert.equal(prevented, 1, 'the second before-quit goes through');
  assert.equal(fs.readFileSync(path.join(dir, 'a.py'), 'utf8'), 'x = "SLOW"\n');
});

// ------------------------------------------------------------------------------------------------
// verify and the API key

test('verify without a key leaves every call unchecked and says how to turn it on', async () => {
  const ctx = await boot();
  const root = await ctx.open(makeProject({ 'a.py': 'x = "hello"\n' }));
  assert.equal((await ctx.invoke('rc:verify', root)).code, 'NOT_SCANNED');
  const inventory = await ctx.value('rc:scan', root);
  const out = await ctx.value('rc:verify', root);
  assert.equal(out.message, NO_KEY_MESSAGE);
  assert.deepEqual(out.calls, [{ id: inventory.calls[0].id, verification: { state: 'unchecked' } }]);
  assert.deepEqual(out.issues, []);
  assert.equal(out.stats.unchecked, 1);
});

test('verify with a key merges the results; a second check replaces the reader findings', async () => {
  const ctx = await boot();
  const root = await ctx.open(makeProject({ 'a.py': 'x = "hello"\ny = "MISMATCH here"\n', 'b.py': 'z = "fine"\n' }));
  await ctx.value('rc:set-settings', { apiKey: KEY });
  const inventory = await ctx.value('rc:scan', root);
  const out = await ctx.value('rc:verify', root);
  assert.equal(out.calls.length, 3);
  const states = Object.fromEntries(out.calls.map((c) => [c.id, c.verification.state]));
  assert.equal(states[inventory.calls[1].id], 'mismatch');
  assert.equal(states[inventory.calls[0].id], 'verified');
  assert.equal(out.stats.verified, 2);
  assert.equal(out.stats.mismatch, 1);
  assert.equal(out.stats.unchecked, 0);
  assert.deepEqual(out.issues.map((i) => [i.file, i.kind]), [['a.py', 'reader-missed'], ['b.py', 'reader-missed']],
    "the reply's issues are what this check found");
  const stored = () => storedInventory(ctx, root);
  assert.deepEqual(stored().issues.map((i) => i.kind).sort(), ['possible-call', 'reader-missed', 'reader-missed'], "main keeps the scanner's issue too");
  assert.equal(out.stats.issues, 3);
  const progress = ctx.win().webContents.sent.filter((m) => m.channel === 'rc:verify-progress');
  assert.ok(progress.length >= 1);
  assert.equal(progress[0].payload.root, root);
  assert.ok(fs.existsSync(ctx.started.internals.cacheDir), 'the cache lives in the data folder');
  const again = await ctx.value('rc:verify', root);
  assert.equal(again.issues.length, 2);
  assert.equal(stored().issues.length, 3, 'reader findings were replaced, not added again');
  assert.equal(again.stats.issues, 3);
});

test('verify of some calls checks every call in their files, and nothing else', async () => {
  const ctx = await boot();
  const root = await ctx.open(makeProject({ 'a.py': 'x = "one"\ny = "two"\n', 'b.py': 'z = "three"\n' }));
  await ctx.value('rc:set-settings', { apiKey: KEY });
  const inventory = await ctx.value('rc:scan', root);
  const aIds = inventory.calls.filter((c) => c.file === 'a.py').map((c) => c.id);
  const out = await ctx.value('rc:verify', root, [aIds[0]]);
  assert.deepEqual(out.calls.map((c) => c.id).sort(), [...aIds].sort());
  assert.equal(out.stats.verified, 2);
  assert.equal(out.stats.unchecked, 1);
  assert.deepEqual(out.issues.filter((i) => i.kind === 'reader-missed').map((i) => i.file), ['a.py']);
  assert.deepEqual((await ctx.value('rc:verify', root, ['unknown-id'])).calls, []);
  for (const bad of ['a', [1], [''], ['x'.repeat(65)], { 0: 'a' }]) {
    assert.equal((await ctx.invoke('rc:verify', root, bad)).code, 'INVALID_INPUT', JSON.stringify(bad));
  }
});

test('a new scan stops a running check, and its half-finished result is not used', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "one"\n', 'b.py': 'y = "two"\n', 'slowverify.flag': '' });
  const root = await ctx.open(dir);
  await ctx.value('rc:set-settings', { apiKey: KEY });
  await ctx.value('rc:scan', root);
  const checking = ctx.invoke('rc:verify', root);
  await sleep(150);
  const rescan = await ctx.invoke('rc:scan', root);
  assert.equal(rescan.ok, true);
  assert.deepEqual(await checking, { ok: false, code: 'CANCELLED', message: 'Checking with Claude was stopped.' });
  assert.ok(rescan.value.calls.every((c) => c.verification.state === 'unchecked'));
});

test('Stop during a check keeps what Claude finished, and the earlier findings of files it did not read', async () => {
  const ctx = await boot();
  const dir = makeProject({ 'a.py': 'x = "one"\n', 'b.py': 'y = "two"\n' });
  const root = await ctx.open(dir);
  await ctx.value('rc:set-settings', { apiKey: KEY });
  const inventory = await ctx.value('rc:scan', root);
  const first = await ctx.value('rc:verify', root);
  assert.deepEqual(first.issues.filter((i) => i.kind === 'reader-missed').map((i) => i.file), ['a.py', 'b.py']);
  fs.writeFileSync(path.join(dir, 'slowverify.flag'), '');
  const checking = ctx.value('rc:verify', root);
  await sleep(150);
  assert.equal(await ctx.value('rc:cancel-scan'), true);
  const out = await checking;
  assert.equal(out.aborted, true);
  const byFile = Object.fromEntries(out.calls.map((c) => [inventory.calls.find((k) => k.id === c.id).file, c.verification]));
  assert.equal(byFile['a.py'].state, 'verified');
  assert.deepEqual(byFile['b.py'], { state: 'unchecked', message: 'Stopped before Claude read this file.' });
  assert.deepEqual(out.issues.map((i) => i.file), ['a.py'], 'only a.py was read this time');
  assert.deepEqual(storedInventory(ctx, root).issues.filter((i) => i.kind === 'reader-missed').map((i) => i.file), ['a.py', 'b.py'],
    "b.py's earlier finding stays");
  assert.deepEqual(out.files.map((f) => [f.file, f.state]), [['a.py', 'checked'], ['b.py', 'unchecked']]);
  assert.equal(out.stats.verified, 1);
});

test('the API key is saved encrypted and never reaches the page, not even in an error', async () => {
  const ctx = await boot();
  const root = await ctx.open(makeProject({ 'a.py': 'x = "hello"\n', 'keyerror.flag': '' }));
  const replies = [];
  const record = async (channel, ...args) => {
    const reply = await ctx.invoke(channel, ...args);
    replies.push(reply);
    return reply;
  };
  const set = await record('rc:set-settings', { apiKey: `  ${KEY}\n` });
  assert.deepEqual(set.value, { hasKey: true, keySource: 'saved', verifyOnScan: true, discoveryOnScan: true, view: 'list', zoom: 0.9 });
  await record('rc:get-settings');
  await record('rc:scan', root);
  const failed = await record('rc:verify', root);
  assert.equal(failed.ok, false);
  assert.match(failed.message, /\[API key\]/, 'the key in the error was replaced');
  for (const reply of replies) assert.ok(!JSON.stringify(reply).includes(KEY), 'no reply carries the key');
  for (const m of ctx.win().webContents.sent) assert.ok(!JSON.stringify(m).includes(KEY));
  const onDisk = fs.readFileSync(ctx.settingsFile, 'utf8');
  assert.ok(!onDisk.includes(KEY), 'not in plain text on disk');
  assert.ok(JSON.parse(onDisk).apiKey.enc);
  // A restart decrypts it; removing it clears it.
  const restarted = await boot({ appData: ctx.appData });
  assert.equal((await restarted.value('rc:get-settings')).keySource, 'saved');
  assert.deepEqual(await restarted.value('rc:set-settings', { apiKey: '' }), { hasKey: false, keySource: null, verifyOnScan: false, discoveryOnScan: true, view: 'list', zoom: 0.9 });
  assert.equal(JSON.parse(fs.readFileSync(ctx.settingsFile, 'utf8')).apiKey, null);
});

test('without OS encryption the key is kept for this session only, never written', async () => {
  const ctx = await boot({ encryption: false });
  const s = await ctx.value('rc:set-settings', { apiKey: KEY });
  assert.equal(s.hasKey, true);
  assert.equal(s.keySource, 'session');
  assert.match(s.keyProblem, /only until Iris closes/);
  assert.ok(!fs.readFileSync(ctx.settingsFile, 'utf8').includes(KEY));
  assert.equal(JSON.parse(fs.readFileSync(ctx.settingsFile, 'utf8')).apiKey, null);
});

test('a saved key that cannot be decrypted is reported, not used', async () => {
  const appData = fs.mkdtempSync(path.join(tmp, 'appdata-'));
  const dir = path.join(appData, 'Iris');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ apiKey: { enc: Buffer.from('garbage').toString('base64') } }));
  const ctx = await boot({ appData });
  const s = await ctx.value('rc:get-settings');
  assert.equal(s.hasKey, false);
  assert.match(s.keyProblem, /can't be read on this computer/);
});

test('ANTHROPIC_API_KEY is used in development only', async () => {
  process.env.ANTHROPIC_API_KEY = KEY;
  try {
    const dev = await boot();
    assert.equal((await dev.value('rc:get-settings')).keySource, 'env');
    const packaged = await boot({ isPackaged: true });
    assert.equal((await packaged.value('rc:get-settings')).hasKey, false);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('setSettings checks every field before changing anything', async () => {
  const ctx = await boot();
  for (const patch of [null, 'x', [], { unknown: 1 }, { view: 'grid' }, { verifyOnScan: 'yes' }, { apiKey: 42 },
    { apiKey: 'has space' }, { apiKey: 'line\nbreak' }, { apiKey: 'k'.repeat(513) }, { view: 'map', apiKey: 'bad key' }]) {
    assert.equal((await ctx.invoke('rc:set-settings', patch)).code, 'INVALID_INPUT', JSON.stringify(patch));
  }
  assert.equal((await ctx.value('rc:get-settings')).view, 'list', 'a refused patch changed nothing');
  assert.deepEqual(await ctx.value('rc:set-settings', { verifyOnScan: false, view: 'map' }), { hasKey: false, keySource: null, verifyOnScan: false, discoveryOnScan: true, view: 'map', zoom: 0.9 });
  assert.equal((await ctx.value('rc:set-settings', { apiKey: KEY })).verifyOnScan, false, 'an explicit choice stays');
  assert.equal((await ctx.value('rc:set-settings', { verifyOnScan: null })).verifyOnScan, true, 'null goes back to the default');
});

test('the chosen theme persists and updates the native title bar with the page', async () => {
  const ctx = await boot();
  assert.equal((await ctx.value('rc:set-settings', { theme: 'royal' })).theme, 'royal');
  if (process.platform !== 'darwin') assert.equal(ctx.win().titleBarOverlay.color, '#160f2e');
  const again = await boot({ appData: ctx.appData });
  assert.equal(again.win().options.backgroundColor, '#160f2e');
  assert.equal((await again.value('rc:set-settings', { theme: 'stone' })).theme, 'stone');
  if (process.platform !== 'darwin') assert.equal(again.win().titleBarOverlay.color, '#f5f3ee');
});

test('window bounds are saved on close and reused', async () => {
  const ctx = await boot();
  ctx.win().visible = true;
  ctx.win().emit('close');
  assert.deepEqual(JSON.parse(fs.readFileSync(ctx.settingsFile, 'utf8')).bounds, { x: 40, y: 50, width: 1111, height: 777 });
  const again = await boot({ appData: ctx.appData });
  assert.equal(again.win().options.width, 1111);
  assert.equal(again.win().options.x, 40);
});

test('view size is applied natively, bounded, saved, and restored after reload and restart', async () => {
  const first = await boot();
  assert.equal(first.win().webContents.zoom, 0.9);
  assert.equal((await first.value('rc:set-settings', { zoom: 0.8 })).zoom, 0.8);
  assert.equal(first.win().webContents.zoom, 0.8);
  for (const zoom of [0, 0.69, 1.31, Infinity, NaN, '80%', null]) {
    assert.equal((await first.invoke('rc:set-settings', { zoom })).code, 'INVALID_INPUT');
  }
  assert.equal(first.win().webContents.zoom, 0.8, 'invalid values do not change the window');
  const restarted = await boot({ appData: first.appData });
  assert.equal((await restarted.value('rc:get-settings')).zoom, 0.8);
  assert.equal(restarted.win().webContents.zoom, 0.8);
  restarted.win().webContents.zoom = 1;
  restarted.win().webContents.emit('did-finish-load');
  assert.equal(restarted.win().webContents.zoom, 0.8);
});

test('a second launch focuses the window; a crashed page reloads, but not in a loop', async () => {
  const ctx = await boot();
  ctx.electron.app.emit('second-instance');
  assert.equal(ctx.win().focused, 1);
  const contents = ctx.win().webContents;
  for (let i = 0; i < 5; i++) contents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(contents.reloads, 3);
  contents.emit('render-process-gone', {}, { reason: 'clean-exit' });
  assert.equal(contents.reloads, 3);
});

// ------------------------------------------------------------------------------------------------
// Pure helpers

test('cleanRelativePath accepts plain project paths only', () => {
  assert.equal(_test.cleanRelativePath('src/app.py'), 'src/app.py');
  if (IS_WIN) assert.equal(_test.cleanRelativePath('src\\app.py'), 'src/app.py');
  assert.equal(_test.cleanRelativePath('prompts/日本語 😀.md'), 'prompts/日本語 😀.md');
  for (const bad of ['..', '../x', 'a/./b', 'a/', '/a', '', 'x'.repeat(5000)]) {
    assert.throws(() => _test.cleanRelativePath(bad), { code: 'INVALID_INPUT' }, bad);
  }
});

test('isInside never counts the folder itself or a sibling with a longer name', () => {
  const root = path.join(tmp, 'proj');
  assert.equal(_test.isInside(root, path.join(root, 'a.py')), true);
  assert.equal(_test.isInside(root, root), false);
  assert.equal(_test.isInside(root, root + '-other'), false);
  assert.equal(_test.isInside(root, path.join(root, '..', 'x')), false);
  assert.equal(_test.isInside(root, path.join(root, '..foo')), true, 'a name that starts with two dots is inside');
});

test('trustedEdits uses the scan\'s copy of each source and refuses overlaps', () => {
  const lit = (start, end, extra = {}) => ({ lang: 'python', kind: 'fstring-chunk', prefix: 'f', quote: '"', contentStart: start, contentEnd: end, transforms: [], newline: '\n', ...extra });
  const seg = (start, end, value, extra = {}) => ({
    type: 'text', value, editable: true,
    source: { file: 'a.py', start, end, line: 1, column: 1, endLine: 1, endColumn: 1, literal: lit(start, end), ...extra },
  });
  const inventory = {
    calls: [
      { id: '1', file: 'a.py', prompt: { parts: [{ segments: [seg(4, 10, 'abcdef'), { type: 'placeholder', expr: 'x' }, seg(12, 15, 'xyz')] }] } },
      { id: '2', file: 'a.py', prompt: { parts: [{ segments: [seg(4, 10, 'abcdef')] }] } },
      { id: '3', file: 'a.py', prompt: { parts: [{ segments: [{ ...seg(20, 30, 'other'), source: { ...seg(20, 30, '').source, literal: lit(8, 30) } }] }] } },
    ],
  };
  const first = inventory.calls[0].prompt.parts[0].segments[0];
  const pageCopy = structuredClone(first.source);
  pageCopy.extraFromThePage = true;
  const out = _test.trustedEdits(inventory, 'a.py', [{ source: pageCopy, newValue: 'new' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].source, first.source, 'the scan\'s own object, not the page\'s');
  assert.throws(() => _test.trustedEdits(inventory, 'a.py', [
    { source: first.source, newValue: 'one' },
    { source: inventory.calls[2].prompt.parts[0].segments[0].source, newValue: 'two' },
  ]), /overlap/);
  const conflicting = {
    calls: [
      { id: '1', prompt: { parts: [{ segments: [seg(4, 10, 'abcdef')] }] } },
      { id: '2', prompt: { parts: [{ segments: [seg(4, 10, 'different')] }] } },
    ],
  };
  assert.throws(() => _test.trustedEdits(conflicting, 'a.py', [{ source: seg(4, 10, '').source, newValue: 'x' }]), { code: 'NOT_EDITABLE' });
  assert.throws(() => _test.trustedEdits(inventory, 'a.py', new Array(501).fill({ source: first.source, newValue: 'x' })), /Too many/);
});

test('a possible AI finding cannot authorize edits or veto an independently editable source', () => {
  const source = { file: 'a.py', start: 4, end: 8, line: 1, column: 5, endLine: 1, endColumn: 9,
    literal: { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: 5, contentEnd: 7, transforms: [], newline: '\n' } };
  const known = { id: 'known', file: 'a.py', prompt: { parts: [{ segments: [{ type: 'text', value: 'ok', source, editable: true }] }] } };
  const possible = { ...structuredClone(known), id: 'possible', analysis: { discovery: { confidence: 'possible', sourceChecked: false } } };
  possible.prompt.parts[0].segments[0].editable = false;
  const edits = [{ source: structuredClone(source), newValue: 'new' }];
  assert.throws(() => _test.trustedEdits({ calls: [possible] }, 'a.py', edits), { code: 'UNKNOWN_SOURCE' });
  const authorized = _test.trustedEdits({ calls: [known, possible] }, 'a.py', edits);
  assert.equal(authorized.length, 1);
  assert.equal(authorized[0].source, source);
});

test('mergeVerification accepts a whole inventory or { calls, issues }, within the checked files only', () => {
  const make = () => ({
    calls: [{ id: 'a1', file: 'a.py', verification: { state: 'unchecked' } }, { id: 'b1', file: 'b.py', verification: { state: 'verified' } }],
    issues: [{ file: 'a.py', line: 1, kind: 'reader-missed', message: 'old' }, { file: 'b.py', line: 1, kind: 'reader-extra', message: 'keep' },
      { file: 'a.py', line: 2, kind: 'parse-error', message: 'scanner' }],
    stats: { calls: 2 },
  });
  const inv = make();
  const { changed, added } = _test.mergeVerification(inv, { files: new Set(['a.py']) }, {
    calls: [{ id: 'a1', verification: { state: 'mismatch' } }, { id: 'b1', verification: { state: 'error' } }, { id: 'zz', verification: {} }, null],
    issues: [{ file: 'a.py', line: 5, kind: 'reader-missed', message: 'new' }, { file: 'b.py', line: 9, kind: 'reader-missed', message: 'outside' },
      { file: 'a.py', line: 2, kind: 'parse-error', message: 'scanner' }],
  });
  assert.deepEqual(changed.map((c) => c.id), ['a1']);
  assert.deepEqual(added.map((i) => i.message), ['new'], 'a copy of an issue main already has is not new');
  assert.equal(inv.calls[1].verification.state, 'verified', 'b.py was not checked');
  assert.deepEqual(inv.issues.map((i) => i.message), ['scanner', 'new', 'keep'], 'sorted by file, then line');
  assert.deepEqual(inv.stats, { calls: 2, verified: 1, mismatch: 1, unchecked: 0, issues: 3 });
  assert.throws(() => _test.mergeVerification(make(), { files: null }, null), { code: 'BAD_RESULT' });

  // With a files list, only files Claude read (checked or cached) get their findings replaced.
  const listed = make();
  _test.mergeVerification(listed, { files: null }, {
    calls: [{ id: 'a1', verification: { state: 'error', message: 'network' } }, { id: 'b1', verification: { state: 'verified' } }],
    issues: [{ file: 'b.py', line: 3, kind: 'reader-extra', message: 'fresh' }],
    files: [{ file: 'a.py', state: 'error' }, { file: 'b.py', state: 'cached' }],
  });
  assert.deepEqual(listed.issues.map((i) => i.message), ['old', 'scanner', 'fresh'], "a.py wasn't read, so its finding stays");
  assert.equal(listed.calls[0].verification.state, 'error');
});

test('verifyScope sends the whole inventory without earlier reader findings, and the known ids', () => {
  const inv = {
    calls: [{ id: 'a1', file: 'a.py' }, { id: 'a2', file: 'a.py' }, { id: 'b1', file: 'b.py' }],
    files: [{ path: 'a.py' }, { path: 'b.py' }],
    issues: [{ file: 'a.py', kind: 'reader-missed' }, { file: 'a.py', kind: 'parse-error' }],
  };
  const all = _test.verifyScope(inv, null);
  assert.equal(all.files, null);
  assert.equal(all.callIds, null);
  assert.equal(all.inventory.calls, inv.calls, 'every call goes, so no file looks like it has missing calls');
  assert.deepEqual(all.inventory.issues, [{ file: 'a.py', kind: 'parse-error' }]);
  assert.equal(inv.issues.length, 2, 'the stored inventory is not changed');
  const some = _test.verifyScope(inv, new Set(['a2', 'nope']));
  assert.deepEqual([...some.files], ['a.py']);
  assert.deepEqual(some.callIds, ['a2']);
  assert.equal(some.inventory.calls.length, 3);
});

test('sanitizeSettings keeps only what it knows', () => {
  const s = _test.sanitizeSettings({
    apiKey: { plain: 'sk-never' }, verifyOnScan: 'yes', view: 'grid', bounds: { x: 1, y: 2, width: 10, height: 10 },
    recentProjects: [{ root: 'relative' }, { root: path.join(tmp, 'A') }, { root: path.join(tmp, 'A') }, 'junk', { root: path.join(tmp, 'B'), lastScan: 5 }],
    maximized: 'true', extra: 1,
  });
  assert.equal(s.apiKey, null, 'a plain-text key is never accepted');
  assert.equal(s.verifyOnScan, null);
  assert.equal(s.view, 'list');
  assert.equal(s.bounds, null);
  assert.equal(s.maximized, false);
  assert.equal(s.extra, undefined);
  assert.deepEqual(s.recentProjects.map((r) => [path.basename(r.root), r.lastScan]), [['A', null], ['B', null]]);
});

test('writeJsonAtomic replaces the file and leaves no temporary file, even when it fails', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'atomic-'));
  const file = path.join(dir, 's.json');
  _test.writeJsonAtomic(file, { a: 1 });
  _test.writeJsonAtomic(file, { a: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 2 });
  assert.deepEqual(fs.readdirSync(dir), ['s.json']);
  const blocked = path.join(dir, 'folder.json');
  fs.mkdirSync(blocked);
  fs.writeFileSync(path.join(blocked, 'keep'), 'x');
  assert.throws(() => _test.writeJsonAtomic(blocked, { a: 3 }));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['folder.json', 's.json']);
});

test('scrubSecret, isExternalLink and visibleBounds', () => {
  assert.equal(_test.scrubSecret('bad key sk-abcdefgh!', 'sk-abcdefgh'), 'bad key [API key]!');
  assert.equal(_test.scrubSecret('short k', 'k'), 'short k');
  assert.equal(_test.isExternalLink('https://docs.claude.com/'), true);
  for (const url of ['http://x', 'file:///c:/x', 'javascript:1', 42, 'https://' + 'a'.repeat(3000)]) assert.equal(_test.isExternalLink(url), false);
  const screen = { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] };
  assert.deepEqual(_test.visibleBounds(screen, { x: 10, y: 10, width: 800, height: 600 }), { x: 10, y: 10, width: 800, height: 600 });
  assert.equal(_test.visibleBounds(screen, { x: 5000, y: 10, width: 800, height: 600 }), null);
  assert.equal(_test.visibleBounds(screen, null), null);
});
