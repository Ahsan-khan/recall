'use strict';
// Preload for previews and UI tests: exposes the fake bridge as window.rc, exactly where the
// real preload (src/main/preload.js) puts the real one. Options come from the window's
// additionalArguments as --rc-fake=<url-encoded JSON>. Needs sandbox: false (it requires files).
//
// With options.projectFile (a JSON file { root, name, inventory }), the fake serves that
// project instead of the sample: its files are read once from disk, read-only, and any save
// only changes the in-memory copies.

const fs = require('node:fs');
const path = require('node:path');
const { contextBridge } = require('electron');
const { createFakeRc } = require('./fake-rc.js');

const arg = process.argv.find((a) => a.startsWith('--rc-fake='));
const options = arg ? JSON.parse(decodeURIComponent(arg.slice('--rc-fake='.length))) : {};

if (options.projectFile) {
  const p = JSON.parse(fs.readFileSync(options.projectFile, 'utf8'));
  const files = new Map();
  const paths = new Set([...(p.inventory.files || []).map((f) => f.path), ...(p.inventory.textFiles || []).map((f) => f.path)]);
  for (const rel of paths) {
    try { files.set(rel, fs.readFileSync(path.join(p.root, rel))); } catch { /* a file that is gone reads as an error */ }
  }
  options.project = { root: p.root, name: p.name, inventory: p.inventory, files };
  if (!options.recents) options.recents = [{ root: p.root, name: p.name, lastScan: p.inventory.scannedAt }];
}

contextBridge.exposeInMainWorld('rc', createFakeRc(options));
