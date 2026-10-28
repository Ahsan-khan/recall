'use strict';
// The window.rc bridge (SPEC section 8). The page gets these functions and nothing else: no Node,
// no ipcRenderer, no file system, no network. Main checks every argument; this file only
// forwards them. It runs sandboxed, so it may require nothing but 'electron'.
//
// Errors: a failed call rejects with an Error whose message is plain and can be shown as is
// (only the message crosses the context bridge). saveEdits and openProject never reject: they
// resolve with { ok: false, code, message } as SPEC section 8 describes.

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Turns main's { ok: true, value } | { ok: false, message } reply into a value or a thrown Error.
 * @param {any} reply
 * @returns {any}
 */
function unwrap(reply) {
  if (reply && reply.ok === true) return reply.value;
  const message = reply && typeof reply.message === 'string' && reply.message ? reply.message : 'Something went wrong.';
  throw new Error(message);
}

/**
 * @param {string} channel
 * @param {...any} args
 * @returns {Promise<any>}
 */
function call(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args).then(unwrap);
}

/**
 * Makes an onX(fn) subscriber for one event channel; it returns the unsubscribe function.
 * @param {string} channel
 * @returns {(fn: Function) => () => void}
 */
function subscriber(channel) {
  return (fn) => {
    if (typeof fn !== 'function') throw new TypeError('Pass a function to be called with each update.');
    const listener = (_event, payload) => {
      try {
        fn(payload);
      } catch (err) {
        console.error(err);
      }
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };
}

contextBridge.exposeInMainWorld('rc', {
  /** Folder picker. → { ok: true, root, name } | { ok: false, canceled: true } | { ok: false, code, message } */
  openProject: () => ipcRenderer.invoke('rc:open-project'),
  /** → [{ root, name, lastScan, missing }] */
  recentProjects: () => call('rc:recent-projects'),
  /** → Promise<Inventory>; progress through onScanProgress */
  scan: (root) => call('rc:scan', root),
  /** Stops the scan, the scan after a save (never the write itself) and checking with Claude. → boolean */
  cancelScan: () => call('rc:cancel-scan'),
  /** fn({ phase, done, total, file?, root, job: 'scan'|'save' }) → unsubscribe */
  onScanProgress: subscriber('rc:scan-progress'),
  /** → { calls: [{ id, verification }], issues, stats, message? } */
  verify: (root, callIds) => call('rc:verify', root, callIds),
  /** fn({ phase, done, total, file?, root }) → unsubscribe */
  onVerifyProgress: subscriber('rc:verify-progress'),
  /** → { lines, startLine, endLine, totalLines, lineStarts, lineEnds, sha256, size, bom, invalidUtf8 } */
  readSource: (root, file, startLine, endLine) => call('rc:read-source', root, file, startLine, endLine),
  /** → { ok: true, sha256, changed, inventory? , message? } | { ok: false, code, message } */
  saveEdits: (root, file, edits, expectedSha256) => ipcRenderer.invoke('rc:save-edits', root, file, edits, expectedSha256),
  /** → { hasKey, keySource, verifyOnScan, view, keyProblem? } (never the key) */
  getSettings: () => call('rc:get-settings'),
    /** ({ apiKey?, verifyOnScan?, discoveryOnScan?, view?, theme?, zoom? }) → the same as getSettings() */
  setSettings: (patch) => call('rc:set-settings', patch),
  platform: process.platform,
});
