#!/usr/bin/env node
'use strict';

/**
 * Command-line scan (SPEC.md section 1):
 *   node src/cli/scan.js <dir> [--json] [--verify] [--out <file>] [--cache-dir <dir>]
 *
 * Prints a readable summary (one block per prompt, then the issues), or with --json the
 * Inventory. --out writes the Inventory JSON to a file outside the scanned folder. --verify
 * checks every prompt with the second reader (Claude), using ANTHROPIC_API_KEY.
 * It never writes anything into the scanned folder.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const core = require('../core/index.js');
const { renderPrompt } = require('../core/model.js');
const { isInside } = require('../core/files.js');

const USAGE = `Usage: node src/cli/scan.js <folder> [--json] [--verify] [--out <file>] [--cache-dir <dir>]

  <folder>          the project to scan (read only: nothing in it is ever changed)
  --json            print the inventory as JSON instead of the summary
  --out <file>      also write the inventory JSON to <file> (must be outside the folder)
  --verify          check each prompt with Claude, the second reader (needs ANTHROPIC_API_KEY)
  --cache-dir <dir> where --verify keeps its cache (default: the app's data folder)
  --help            show this help

In the summary, control characters in prompt text are shown as symbols (\\r as ␍).`;

/**
 * Parses the command line.
 * @param {string[]} argv  arguments after the script name
 * @returns {{root?: string, json: boolean, verify: boolean, out?: string, cacheDir?: string, help: boolean, error?: string}}
 */
function parseArgs(argv) {
  const opts = { json: false, verify: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--verify') opts.verify = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--out' || arg === '--cache-dir') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) return { ...opts, error: `${arg} needs a path.` };
      opts[arg === '--out' ? 'out' : 'cacheDir'] = value;
    } else if (arg.startsWith('--out=')) opts.out = arg.slice(6);
    else if (arg.startsWith('--cache-dir=')) opts.cacheDir = arg.slice(12);
    else if (arg.startsWith('-')) return { ...opts, error: `Unknown option ${arg}.` };
    else if (opts.root === undefined) opts.root = arg;
    else return { ...opts, error: `Only one folder can be scanned at a time (got ${opts.root} and ${arg}).` };
  }
  if (!opts.help && opts.root === undefined) return { ...opts, error: 'Give the folder to scan.' };
  return opts;
}

/**
 * The folder Electron's app.getPath('appData') names on this OS (where the app keeps its data).
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
function appDataDir(env) {
  if (process.platform === 'win32') return env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

/**
 * True when `target` would land inside `root`, following links of the parts that exist.
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
function landsInside(root, target) {
  const absRoot = path.resolve(root);
  const absTarget = path.resolve(target);
  if (isInside(absRoot, absTarget)) return true;
  let realRoot;
  try { realRoot = fs.realpathSync(absRoot); } catch { return false; }
  let probe = absTarget;
  const tail = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) return false;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  let realProbe;
  try { realProbe = fs.realpathSync(probe); } catch { return false; }
  return isInside(realRoot, path.join(realProbe, ...tail));
}

/**
 * Shows control characters as visible symbols (␍ for CR, ␀ for NUL...), keeping LF and tab.
 * @param {string} text
 * @returns {string}
 */
function visible(text) {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, (c) => (c === '\u007f' ? '␡' : String.fromCharCode(0x2400 + c.charCodeAt(0))));
}

/**
 * Indents every line of text.
 * @param {string} text
 * @param {string} pad
 * @returns {string}
 */
function indent(text, pad) {
  return text.split('\n').map((line) => pad + line).join('\n');
}

/**
 * A count with its word: "1 prompt", "3 prompts".
 * @param {number} n
 * @param {string} word
 * @returns {string}
 */
function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * The readable summary: a header, one block per call (status, file:line, api, name, then the
 * prompt as renderPrompt gives it, indented), then the issues.
 * @param {object} inventory
 * @returns {string}
 */
function formatSummary(inventory) {
  const s = inventory.stats;
  const lines = [];
  lines.push(`Recall scan of ${inventory.root}`);
  const seconds = (inventory.durationMs / 1000).toFixed(1);
  const kinds = [`${s.complete} complete`, `${s.partial} partly built at runtime`, `${s.unresolved} unresolved`];
  const checks = s.verified || s.mismatch ? `, ${s.verified} verified, ${s.mismatch} need a look` : '';
  lines.push(`${plural(s.files, 'source file')} read in ${seconds} s (${s.aiFiles} use AI): ${plural(s.calls, 'prompt')} (${kinds.join(', ')}${checks}), ${plural(s.issues, 'issue')}.`);
  lines.push('');
  if (!inventory.calls.length) lines.push('No prompts found.', '');
  inventory.calls.forEach((call, i) => {
    const state = call.verification && call.verification.state !== 'unchecked' ? ` · ${call.verification.state}` : '';
    lines.push(`[${i + 1}] ${call.prompt.status}${state}  ${call.file}:${call.line}  ${call.api.id}  ${call.name}`);
    if (call.via && call.via.length) lines.push(`    via ${call.via.map((v) => `${v.function} (${v.file}:${v.line})`).join(' → ')}`);
    const text = renderPrompt(call.prompt);
    lines.push(text ? indent(visible(text), '    ') : '    (no prompt text found)');
    if (call.verification && call.verification.message) lines.push(`    note: ${call.verification.message}`);
    lines.push('');
  });
  if (inventory.templates && inventory.templates.length) {
    lines.push(`Source templates (${inventory.templates.length})`, 'These are definitions in your code; runtime text may differ.', '');
    for (const template of inventory.templates) {
      lines.push(`${template.name}  ${template.file}:${template.line}`);
      lines.push(indent(visible(renderPrompt(template.prompt)), '    '), '');
    }
  }
  if (!inventory.issues.length) {
    lines.push('No issues.');
  } else {
    lines.push(`Issues (${inventory.issues.length})`);
    for (const issue of inventory.issues) lines.push(`  ${issue.file}:${issue.line}  ${issue.kind}  ${issue.message}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * A progress printer for stderr (only on a terminal): "Reading 120 of 340 files…".
 * @param {NodeJS.WriteStream} stderr
 * @returns {{onProgress: Function, clear: Function}}
 */
function progressLine(stderr) {
  if (!stderr || !stderr.isTTY) return { onProgress: () => {}, clear: () => {} };
  const words = { listing: 'Listing files', reading: 'Reading', analyzing: 'Reading prompts in', verifying: 'Checking with Claude:' };
  let shown = false;
  return {
    onProgress: (e) => {
      if (!words[e.phase]) return;
      const count = e.total ? ` ${e.done} of ${e.total} files` : '';
      stderr.write(`\r\x1b[2K${words[e.phase]}${count}…`);
      shown = true;
    },
    clear: () => { if (shown) stderr.write('\r\x1b[2K'); },
  };
}

/**
 * Runs the second reader on the inventory and merges its results. Prints what it could not do.
 * @param {object} inventory
 * @param {object} opts
 * @param {{stderr: NodeJS.WritableStream, env: NodeJS.ProcessEnv, onProgress: Function, signal: AbortSignal}} io
 */
async function runVerify(inventory, opts, io) {
  const apiKey = io.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    io.stderr.write('--verify needs ANTHROPIC_API_KEY in the environment, so the prompts stay unchecked.\n');
    return;
  }
  const verifyInventory = core.verifyInventory;
  if (typeof verifyInventory !== 'function') {
    io.stderr.write('The second reader (src/core/verify.js) is not installed, so the prompts stay unchecked.\n');
    return;
  }
  let cacheDir = path.resolve(opts.cacheDir || path.join(appDataDir(io.env), 'Recall', 'verify-cache'));
  if (landsInside(inventory.root, cacheDir)) {
    io.stderr.write('The cache folder is inside the scanned folder, so --verify runs without a cache.\n');
    cacheDir = undefined;
  } else {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  const result = await verifyInventory(inventory, {
    root: inventory.root, apiKey, cacheDir, concurrency: 4, onProgress: io.onProgress, signal: io.signal,
  });
  core.mergeVerification(inventory, result);
  if (result && result.message) io.stderr.write(`${result.message}\n`);
  for (const warning of (result && result.warnings) || []) io.stderr.write(`${warning}\n`);
}

/**
 * The CLI. Returns the exit code: 0 done, 1 the scan failed or --out could not be written, 2 a
 * usage problem or a refused --out, 130 stopped with Ctrl+C.
 * @param {string[]} argv
 * @param {{stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, env?: NodeJS.ProcessEnv, signal?: AbortSignal}} [io]
 * @returns {Promise<number>}
 */
async function main(argv, io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  const env = io.env || process.env;
  const opts = parseArgs(argv);
  if (opts.help) {
    stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (opts.error) {
    stderr.write(`${opts.error}\n\n${USAGE}\n`);
    return 2;
  }
  const root = path.resolve(opts.root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    stderr.write(`The folder ${root} does not exist.\n`);
    return 2;
  }
  if (opts.out && landsInside(root, opts.out)) {
    stderr.write(`Refusing to write ${path.resolve(opts.out)}: it is inside the scanned folder, and Recall never writes into a project. Choose a path outside ${root}.\n`);
    return 2;
  }
  const progress = progressLine(stderr);
  let inventory;
  try {
    inventory = await core.scanProject(root, { onProgress: progress.onProgress, signal: io.signal });
    if (opts.verify) await runVerify(inventory, opts, { stderr, env, onProgress: progress.onProgress, signal: io.signal });
  } catch (error) {
    progress.clear();
    if (io.signal && io.signal.aborted) {
      stderr.write('The scan was stopped.\n');
      return 130;
    }
    stderr.write(`The scan failed: ${error && error.message ? error.message : error}\n`);
    return 1;
  }
  progress.clear();
  const json = `${JSON.stringify(inventory, null, 2)}\n`;
  if (opts.out) {
    const outPath = path.resolve(opts.out);
    try {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, json);
    } catch (error) {
      stderr.write(`Could not write the inventory to ${outPath}: ${error && error.message ? error.message : error}\n`);
      return 1;
    }
    stderr.write(`Wrote the inventory to ${outPath}\n`);
  }
  stdout.write(opts.json ? json : formatSummary(inventory));
  return 0;
}

if (require.main === module) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  main(process.argv.slice(2), { signal: controller.signal }).then((code) => {
    process.exitCode = code;
  });
}

module.exports = { main, parseArgs, formatSummary, visible, landsInside, appDataDir, USAGE };
