'use strict';
// Drives the renderer in an offscreen Electron window (never shown on screen) with the fake
// bridge from fake-rc.js. Used by ui.e2e.js and by preview capture scripts. Electron main
// process only. Input goes through webContents.sendInputEvent, so the page gets trusted
// events, exactly like real typing; nothing touches the system clipboard.

const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');

const RENDERER_DIR = path.join(__dirname, '..');

/**
 * Opens index.html offscreen with the fake bridge.
 * @param {object} [fake]  createFakeRc options
 * @param {{width?: number, height?: number}} [size]
 * @returns {Promise<BrowserWindow>}
 */
async function openPage(fake = {}, size = {}) {
  const win = new BrowserWindow({
    show: false,
    width: size.width || 1280,
    height: size.height || 820,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      preload: path.join(__dirname, 'fake-preload.js'),
      additionalArguments: ['--rc-fake=' + encodeURIComponent(JSON.stringify(fake))],
    },
  });
  win.webContents.setFrameRate(30);
  const errors = [];
  win.webContents.on('console-message', (event) => {
    const level = event.level !== undefined ? event.level : event.params && event.params.level;
    if (level === 'error' || level === 3) errors.push(event.message || (event.params && event.params.message));
  });
  win.pageErrors = errors;
  for (let attempt = 1; ; attempt++) {
    try {
      await win.loadFile(path.join(RENDERER_DIR, 'index.html'));
      break;
    } catch (err) {
      if (attempt >= 3) { win.destroy(); throw err; }
      await sleep(300);
    }
  }
  // Most input tests use CSS coordinates at 100%. Dedicated zoom checks change
  // the native scale explicitly; do not inherit a previous synthetic page's zoom.
  win.webContents.setZoomFactor(1);
  // An offscreen window never has system focus, so focus events wouldn't fire; the DevTools
  // protocol's focus emulation makes the page behave as the focused window it is in the app.
  if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await js(win, 'document.fonts.ready.then(() => true)');
  await sleep(120);
  return win;
}

/**
 * Closes a page window and waits until it is gone (so the next one starts clean).
 * @param {BrowserWindow} win
 * @returns {Promise<void>}
 */
function closePage(win) {
  if (!win || win.isDestroyed()) return Promise.resolve();
  return new Promise((resolve) => {
    win.once('closed', () => setTimeout(resolve, 150));
    win.destroy();
  });
}

/**
 * Runs code in the page and returns its (structured-clone) result.
 * @param {BrowserWindow} win
 * @param {string} code
 * @returns {Promise<*>}
 */
function js(win, code) {
  return win.webContents.executeJavaScript(code, true);
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Waits until an expression in the page is truthy; throws after the timeout.
 * @param {BrowserWindow} win
 * @param {string} expr
 * @param {number} [timeoutMs]
 * @returns {Promise<*>}
 */
async function waitFor(win, expr, timeoutMs = 6000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await js(win, `(() => { try { return (${expr}); } catch { return false; } })()`);
    if (value) return value;
    if (Date.now() > until) throw new Error('Timed out waiting for: ' + expr);
    await sleep(40);
  }
}

/**
 * The centre of an element (CSS px), scrolled into view first.
 * @param {BrowserWindow} win
 * @param {string} selectorExpr  an expression that returns the element
 * @returns {Promise<{x: number, y: number}>}
 */
async function centre(win, selectorExpr) {
  const r = await js(win, `(() => { const el = ${selectorExpr}; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + Math.min(b.width / 2, 40)), y: Math.round(b.top + b.height / 2) }; })()`);
  if (!r) throw new Error('No element for: ' + selectorExpr);
  return r;
}

/**
 * Clicks an element with real mouse events.
 * @param {BrowserWindow} win
 * @param {string} selectorExpr  e.g. "document.querySelector('#scan-btn')"
 * @returns {Promise<void>}
 */
async function click(win, selectorExpr) {
  const { x, y } = await centre(win, selectorExpr);
  win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  await sleep(60);
}

/**
 * Presses one key (with optional modifiers), as keyDown + char + keyUp.
 * @param {BrowserWindow} win
 * @param {string} keyCode  e.g. 'Backspace', 'Enter', 'z'
 * @param {string[]} [modifiers]  e.g. ['control']
 * @returns {Promise<void>}
 */
async function key(win, keyCode, modifiers = []) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  const plain = !modifiers.includes('control') && !modifiers.includes('meta');
  if (plain && keyCode.length === 1) win.webContents.sendInputEvent({ type: 'char', keyCode, modifiers });
  if (plain && keyCode === 'Enter') win.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers }); // a real Enter sends a CR char too
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await sleep(25);
}

/**
 * Types text character by character (trusted input events).
 * @param {BrowserWindow} win
 * @param {string} text
 * @returns {Promise<void>}
 */
async function type(win, text) {
  for (const ch of text) {
    if (ch === '\n') { await key(win, 'Enter'); continue; }
    win.webContents.sendInputEvent({ type: 'char', keyCode: ch });
    await sleep(8);
  }
  await sleep(40);
}

/**
 * Saves a PNG of the page.
 * @param {BrowserWindow} win
 * @param {string} file
 * @returns {Promise<string>}
 */
async function shot(win, file) {
  await sleep(150);
  const img = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, img.toPNG());
  return file;
}

/**
 * Opens the sample project from the first-run screen and waits for the map's nodes.
 * @param {BrowserWindow} win
 * @returns {Promise<void>}
 */
async function openSample(win, options = {}) {
  await click(win, 'document.querySelector(\'#open-folder\')');
  await waitFor(win, 'document.querySelectorAll(\'#map .node\').length > 0');
  await sleep(150);
  if (!options.overview) {
    const view = !options.library && await js(win, 'window.IrisUI.state.model.promptFlows.length > 0') ? 'workflows' : 'all';
    await click(win, `document.querySelector('[data-browse="${view}"]')`);
  }
}

/**
 * Opens a node by its name (a real click) and waits for its panel.
 * @param {BrowserWindow} win
 * @param {string} name
 * @returns {Promise<void>}
 */
async function selectPrompt(win, name) {
  await click(win, `[...document.querySelectorAll('#map .node')].find((n) => n.querySelector('.nm').textContent === ${JSON.stringify(name)}).querySelector('.dot')`);
  await waitFor(win, `document.querySelector('#panel .ph h1') && document.querySelector('#panel .ph h1').textContent === ${JSON.stringify(name)}`);
  await sleep(80);
}

/**
 * Puts the caret at an offset of a text piece (found by the start of its text).
 * @param {BrowserWindow} win
 * @param {string} startsWith
 * @param {number|'end'} offset
 * @returns {Promise<void>}
 */
async function caretIn(win, startsWith, offset) {
  if (!await js(win, 'window.IrisUI.state.editing')) {
    await click(win, 'document.querySelector(\'.prompt-source-strip [data-act="edit-prompt"]\')');
  }
  const ok = await js(win, `(() => {
    const span = [...document.querySelectorAll('#pb .t[data-k]')].find((s) => s.textContent.startsWith(${JSON.stringify(startsWith)}));
    if (!span) return false;
    span.focus();
    const t = span.firstChild;
    const r = document.createRange();
    const at = ${JSON.stringify(offset)} === 'end' ? (t ? t.data.length : 0) : ${JSON.stringify(offset)};
    if (t) r.setStart(t, at); else r.setStart(span, 0);
    r.collapse(true);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    return true;
  })()`);
  if (!ok) throw new Error('No text piece starting with: ' + startsWith);
  await sleep(40);
}

module.exports = { openPage, closePage, js, sleep, waitFor, click, key, type, shot, openSample, selectPrompt, caretIn, RENDERER_DIR };
