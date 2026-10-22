'use strict';

/**
 * Test helper: writes a small project to a fresh temp folder, scans it with the real
 * scanProject (the same pipeline as the app and the CLI), and removes the folder. withProject
 * keeps the folder for the callback, so a test can save edits into it and scan again.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { scanProject } = require('../../src/core/index.js');
const { applyEdits } = require('../../src/core/edit.js');
const { renderPrompt, sha256 } = require('../../src/core/model.js');

/**
 * Writes files (relative path → text, or a Buffer for exact bytes) into a new temp folder.
 * @param {Record<string, string|Buffer>} files
 * @returns {string}  the folder
 */
function writeProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-fixcore-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

/**
 * Scans a folder and returns the inventory with short views of its calls and issues.
 * @param {string} dir
 * @returns {Promise<{inv: object, calls: object[], issues: object[]}>}
 */
async function scanDir(dir) {
  const inv = await scanProject(dir, { verify: false });
  const calls = inv.calls.map((c) => ({
    at: `${c.file}:${c.line}`, api: c.api.id, kind: c.api.kind, status: c.prompt.status,
    render: renderPrompt(c.prompt), qualname: c.enclosing.qualname, name: c.name, call: c,
  }));
  const issues = inv.issues.map((i) => ({ at: `${i.file}:${i.line}`, kind: i.kind, message: i.message }));
  return { inv, calls, issues };
}

/**
 * Scans the given files in a temp folder that is removed afterwards.
 * @param {Record<string, string|Buffer>} files
 * @returns {Promise<{inv: object, calls: object[], issues: object[]}>}
 */
async function scanFiles(files) {
  return withProject(files, (dir) => scanDir(dir));
}

/**
 * Runs fn(dir, tools) with the files written to a temp folder, then removes the folder.
 * tools.scan() scans it; tools.save(file, edits, options) saves edits with the file's current sha256.
 * @param {Record<string, string|Buffer>} files
 * @param {(dir: string, tools: {scan: () => Promise<object>, save: Function, read: (rel: string) => string}) => Promise<any>} fn
 * @returns {Promise<any>}
 */
async function withProject(files, fn) {
  const dir = writeProject(files);
  const tools = {
    scan: () => scanDir(dir),
    read: (rel) => fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8'),
    save: (rel, edits, options = {}) => applyEdits(dir, rel, edits, {
      ...options, expectedSha256: sha256(fs.readFileSync(path.join(dir, ...rel.split('/')))),
    }),
  };
  try {
    return await fn(dir, tools);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The one call at `at` (file:line), or a failed assertion listing what was found.
 * @param {{calls: object[]}} out
 * @param {string} at
 * @returns {object}
 */
function callAt(out, at) {
  const found = out.calls.filter((c) => c.at === at);
  if (found.length !== 1) {
    throw new Error(`expected one call at ${at}, found ${found.length}; calls: ${out.calls.map((c) => c.at).join(', ')}`);
  }
  return found[0];
}

/**
 * Every text segment of an inventory whose value is `value`.
 * @param {object} inv
 * @param {string} value
 * @returns {object[]}
 */
function textSegments(inv, value) {
  return inv.calls.flatMap((c) => c.prompt.parts.flatMap((p) => p.segments)).filter((s) => s.type === 'text' && s.value === value);
}

module.exports = { scanFiles, scanDir, withProject, writeProject, callAt, textSegments };
