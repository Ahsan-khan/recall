#!/usr/bin/env node
'use strict';

/**
 * Runs every corpus case under test/corpus (SPEC.md section 9) and diffs the scan against the
 * case's expectations.
 *
 *   node test/run-corpus.js [filter ...]     (every case, sample repos included; a filter keeps the cases whose name contains it)
 *   node test/run-corpus.js --samples [filter ...]   (only the sample repos in test/corpus/samples)
 *
 * The sample repos (test/corpus/samples/<name>/) run with everything else; --samples runs only them.
 *
 * Cases:
 * - single file: <case>.<ext> next to <case>.expected.json (or <case>.<ext>.expected.json);
 * - project: any folder with expected.json at its root (test/corpus/projects/<name>/,
 *   test/corpus/adversarial/...). Its files are scanned together.
 * Each case is copied into a fresh temp folder (so nothing else interferes) and scanned twice: the
 * two inventories must be the same apart from scannedAt and durationMs (SPEC 4.6).
 *
 * expected.json:
 *   { "calls":  [ { "line": 12, "api": "anthropic.messages.create", "status": "complete", "render": "..." } ],
 *     "issues": [ { "line": 30, "kind": "possible-call" } ] }
 * - Every actual call must match an expected one and the other way round (by line and api; `file`
 *   and `column` too when given), with equal status and render. Optional checks: name, model
 *   (model.value), kind (api.kind), via ([{ file?, line?, function? }]), textSources
 *   ([{ contentStart, contentEnd }]: the UTF-8 byte range of each non-empty text segment's literal
 *   content, in render order, BOM included), contains (an array of strings that must each appear,
 *   exactly, in the rendered prompt: used by test/corpus/synthetic, whose keys check that the fixed
 *   text is found without spelling out the whole render).
 * - `render` may be an array of lines (joined with "\n"). A dynamic piece written ⟦*: expr⟧
 *   matches that expression with any reason.
 * - Issues must match one to one by line and kind (and file when given). A missing "issues"
 *   means none are expected.
 * Prints a readable diff for each failure and "N cases, M passed, K failed". Exits 1 on any failure.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanProject } = require('../src/core/index.js');
const { renderPrompt } = require('../src/core/model.js');
const catalog = require('../src/core/catalog.js');

const CATALOG_IDS = new Set([...catalog.python, ...catalog.javascript].map((e) => e.id));

const CORPUS_DIR = path.join(__dirname, 'corpus');
const SOURCE_EXT = new Set(['.py', '.pyi', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const SAMPLES_PREFIX = 'samples/';
const WILDCARD_OPEN = '⟦*: ';
const DYN_OPEN = '⟦';
const DYN_CLOSE = '⟧';

// ---------------------------------------------------------------------------------------------
// Finding cases

/**
 * Compares strings by code unit.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function byName(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/**
 * Finds every case below `dir`, sorted by name. Problems (an expectation without its source, two
 * sources for one expectation) come back as cases with `error`; sources with no expectation as
 * `orphans`.
 * @param {string} [dir]
 * @returns {{cases: Array<{name: string, type: 'file'|'project', expected: string, source?: string, folder?: string, error?: string}>, orphans: string[]}}
 */
function findCases(dir = CORPUS_DIR) {
  const cases = [];
  const orphans = [];
  if (!fs.existsSync(dir)) return { cases, orphans };
  const visit = (folder) => {
    const entries = fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => byName(a.name, b.name));
    const rel = (p) => path.relative(dir, p).split(path.sep).join('/');
    if (folder !== dir && entries.some((e) => e.isFile() && e.name === 'expected.json')) {
      cases.push({ name: rel(folder), type: 'project', folder, expected: path.join(folder, 'expected.json') });
      return;
    }
    const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    const claimed = new Set();
    for (const name of [...names].sort(byName)) {
      if (!name.endsWith('.expected.json')) continue;
      const stem = name.slice(0, -'.expected.json'.length);
      const expected = path.join(folder, name);
      const direct = SOURCE_EXT.has(path.extname(stem).toLowerCase()) && names.has(stem) ? [stem] : null;
      const sources = direct || [...names].filter((n) => SOURCE_EXT.has(path.extname(n).toLowerCase())
        && n.slice(0, -path.extname(n).length) === stem).sort(byName);
      const caseName = rel(path.join(folder, stem));
      if (sources.length === 1) {
        claimed.add(sources[0]);
        cases.push({ name: rel(path.join(folder, sources[0])), type: 'file', source: path.join(folder, sources[0]), expected });
      } else if (sources.length === 0) {
        cases.push({ name: caseName, type: 'file', expected, error: `no source file for ${name}` });
      } else {
        sources.forEach((s) => claimed.add(s));
        cases.push({ name: caseName, type: 'file', expected, error: `${name} matches several sources (${sources.join(', ')}); name it <file>.expected.json` });
      }
    }
    for (const name of [...names].sort(byName)) {
      if (SOURCE_EXT.has(path.extname(name).toLowerCase()) && !claimed.has(name)) orphans.push(rel(path.join(folder, name)));
    }
    for (const e of entries) if (e.isDirectory()) visit(path.join(folder, e.name));
  };
  visit(dir);
  return { cases: cases.sort((a, b) => byName(a.name, b.name)), orphans };
}

/**
 * Copies a folder tree, skipping the case's own expected.json at the top.
 * @param {string} from
 * @param {string} to
 * @param {boolean} top
 */
function copyTree(from, to, top) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (top && e.name === 'expected.json') continue;
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) copyTree(src, dst, false);
    else if (e.isFile()) fs.copyFileSync(src, dst);
  }
}

// ---------------------------------------------------------------------------------------------
// Comparing

/**
 * Escapes text for a RegExp.
 * @param {string} s
 * @returns {string}
 */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * Splits an expected render into literal text and ⟦*: expr⟧ wildcards.
 * @param {string} expected
 * @returns {Array<{text?: string, wildExpr?: string}>}
 */
function splitWildcards(expected) {
  const pieces = [];
  let i = 0;
  while (i < expected.length) {
    const at = expected.indexOf(WILDCARD_OPEN, i);
    if (at === -1) break;
    const close = expected.indexOf(DYN_CLOSE, at + WILDCARD_OPEN.length);
    if (close === -1) break;
    if (at > i) pieces.push({ text: expected.slice(i, at) });
    pieces.push({ wildExpr: expected.slice(at + WILDCARD_OPEN.length, close) });
    i = close + 1;
  }
  if (i < expected.length) pieces.push({ text: expected.slice(i) });
  return pieces;
}

/**
 * True when an actual render equals the expected one, where each ⟦*: expr⟧ in the expected text
 * matches ⟦<any reason>: expr⟧.
 * @param {string} expected
 * @param {string} actual
 * @returns {boolean}
 */
function matchRender(expected, actual) {
  if (!expected.includes(WILDCARD_OPEN)) return expected === actual;
  const source = splitWildcards(expected).map((p) => (p.wildExpr === undefined
    ? escapeRe(p.text)
    : `${DYN_OPEN}[^${DYN_OPEN}${DYN_CLOSE}]*?: ${escapeRe(p.wildExpr)}${DYN_CLOSE}`)).join('');
  return new RegExp(`^${source}$`, 'u').test(actual);
}

/**
 * The actual render with the reasons of wildcarded expressions replaced by '*', so a diff shows
 * only the differences that matter.
 * @param {string} expected
 * @param {string} actual
 * @returns {string}
 */
function maskReasons(expected, actual) {
  let out = actual;
  for (const p of splitWildcards(expected)) {
    if (p.wildExpr === undefined) continue;
    const re = new RegExp(`${DYN_OPEN}[^${DYN_OPEN}${DYN_CLOSE}]*?: ${escapeRe(p.wildExpr)}${DYN_CLOSE}`, 'u');
    out = out.replace(re, `${WILDCARD_OPEN}${p.wildExpr}${DYN_CLOSE}`);
  }
  return out;
}

/**
 * Shows control characters and trailing spaces, so invisible differences can be seen.
 * @param {string} line
 * @returns {string}
 */
function show(line) {
  return line
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, (c) => (c === '\u007f' ? '␡' : String.fromCharCode(0x2400 + c.charCodeAt(0))))
    .replace(/\t/g, '→')
    .replace(/ +$/, (spaces) => '·'.repeat(spaces.length));
}

/**
 * A line diff (LCS) of two texts: '  ' same, '- ' expected only, '+ ' actual only.
 * @param {string} expected
 * @param {string} actual
 * @returns {string[]}
 */
function lineDiff(expected, actual) {
  const a = expected.split('\n');
  const b = actual.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push(`  ${show(a[i])}`); i++; j++; }
    else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) { out.push(`+ ${show(b[j])}`); j++; }
    else { out.push(`- ${show(a[i])}`); i++; }
  }
  return out;
}

/**
 * Where two texts first differ, with JSON-quoted snippets.
 * @param {string} expected
 * @param {string} actual
 * @returns {string}
 */
function firstDifference(expected, actual) {
  let k = 0;
  while (k < expected.length && k < actual.length && expected[k] === actual[k]) k++;
  const before = expected.slice(0, k);
  const line = before.split('\n').length;
  const column = k - before.lastIndexOf('\n');
  const snippet = (s) => JSON.stringify(s.slice(k, k + 40));
  return `first difference at line ${line}, column ${column}: expected ${snippet(expected)}, got ${snippet(actual)}`;
}

/**
 * The expected render as one string (an array of lines is joined with "\n").
 * @param {unknown} render
 * @returns {string|undefined}
 */
function expectedRender(render) {
  if (Array.isArray(render)) return render.join('\n');
  return typeof render === 'string' ? render : undefined;
}

/**
 * A short label for a call: "file:line api".
 * @param {{file?: string, line: number, api: string|{id: string}}} c
 * @returns {string}
 */
function callLabel(c) {
  const api = typeof c.api === 'string' ? c.api : c.api.id;
  return `${c.file ? `${c.file}:` : 'line '}${c.line} ${api}`;
}

/**
 * Pairs expected calls with actual ones and lists every difference.
 * @param {object[]} expectedCalls
 * @param {object[]} actualCalls
 * @returns {string[]} failure messages (empty when everything matches)
 */
function compareCalls(expectedCalls, actualCalls) {
  const problems = [];
  const used = new Set();
  for (const exp of expectedCalls) {
    const idx = actualCalls.findIndex((act, i) => !used.has(i) && act.line === exp.line && act.api.id === exp.api
      && (exp.file === undefined || act.file === exp.file) && (exp.column === undefined || act.column === exp.column));
    if (idx === -1) {
      const near = actualCalls.filter((act) => act.line === exp.line || act.api.id === exp.api).map(callLabel);
      const unknown = CATALOG_IDS.has(exp.api) ? '' : ` (no catalog entry has the id ${exp.api})`;
      problems.push(`missing call ${callLabel(exp)}${unknown}${near.length ? ` (found instead: ${near.join(', ')})` : ''}`);
      continue;
    }
    used.add(idx);
    problems.push(...callFieldProblems(exp, actualCalls[idx]));
  }
  actualCalls.forEach((act, i) => {
    if (!used.has(i)) {
      problems.push(`unexpected call ${callLabel(act)} (${act.prompt.status}):\n${indent(renderPrompt(act.prompt).split('\n').map(show).join('\n'), '      ')}`);
    }
  });
  return problems;
}

/**
 * Differences between one expected call and its actual call.
 * @param {object} exp
 * @param {object} act
 * @returns {string[]}
 */
function callFieldProblems(exp, act) {
  const problems = [];
  const label = callLabel(act);
  if (exp.status !== undefined && exp.status !== act.prompt.status) {
    problems.push(`call ${label}: status is ${act.prompt.status}, expected ${exp.status}`);
  }
  const render = expectedRender(exp.render);
  const actual = renderPrompt(act.prompt);
  if (render !== undefined && !matchRender(render, actual)) {
    const masked = maskReasons(render, actual);
    problems.push([
      `call ${label}: the prompt differs`,
      ...lineDiff(render, masked).map((l) => `      ${l}`),
      `      ${firstDifference(render, masked)}`,
    ].join('\n'));
  }
  if (exp.name !== undefined && exp.name !== act.name) problems.push(`call ${label}: name is ${JSON.stringify(act.name)}, expected ${JSON.stringify(exp.name)}`);
  if (exp.model !== undefined && exp.model !== act.model.value) {
    problems.push(`call ${label}: model is ${JSON.stringify(act.model.value)}, expected ${JSON.stringify(exp.model)}`);
  }
  if (exp.kind !== undefined && exp.kind !== act.api.kind) problems.push(`call ${label}: api kind is ${act.api.kind}, expected ${exp.kind}`);
  if (Array.isArray(exp.via)) problems.push(...viaProblems(exp.via, act.via || [], label));
  if (Array.isArray(exp.textSources)) problems.push(...textSourceProblems(exp.textSources, act, label));
  if (Array.isArray(exp.contains)) {
    for (const text of exp.contains) {
      if (actual.includes(text)) continue;
      const shown = indent(actual.split('\n').map(show).join('\n'), '      ');
      problems.push(`call ${label}: the prompt does not contain ${JSON.stringify(text)}\n${shown}`);
    }
  }
  return problems;
}

/**
 * The literal content ranges of a call's non-empty text segments, in render order: what an
 * expected.json "textSources" lists (UTF-8 byte offsets into the raw file, BOM included; SPEC 2).
 * @param {object} call
 * @returns {Array<{contentStart: number|null, contentEnd: number|null}>}
 */
function textSourcesOf(call) {
  const out = [];
  for (const part of call.prompt.parts) {
    for (const seg of part.segments) {
      if (seg.type !== 'text' || seg.value === '') continue;
      const lit = seg.source && seg.source.literal;
      out.push({ contentStart: lit ? lit.contentStart : null, contentEnd: lit ? lit.contentEnd : null });
    }
  }
  return out;
}

/**
 * Differences between expected textSources and the call's text segments' byte ranges.
 * @param {Array<{contentStart: number, contentEnd: number}>} expected
 * @param {object} act
 * @param {string} label
 * @returns {string[]}
 */
function textSourceProblems(expected, act, label) {
  const actual = textSourcesOf(act);
  const show = (list) => list.map((r) => `[${r.contentStart}, ${r.contentEnd})`).join(' ');
  const same = expected.length === actual.length
    && expected.every((e, i) => e.contentStart === actual[i].contentStart && e.contentEnd === actual[i].contentEnd);
  return same ? [] : [`call ${label}: text byte ranges are ${show(actual) || '(none)'}, expected ${show(expected) || '(none)'}`];
}

/**
 * Differences in a wrapper chain.
 * @param {object[]} expected
 * @param {object[]} actual
 * @param {string} label
 * @returns {string[]}
 */
function viaProblems(expected, actual, label) {
  const same = expected.length === actual.length && expected.every((e, i) => ['file', 'line', 'function']
    .every((k) => e[k] === undefined || e[k] === actual[i][k]));
  return same ? [] : [`call ${label}: via is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`];
}

/**
 * Pairs expected issues with actual ones (line and kind, file when given), one to one.
 * @param {object[]} expectedIssues
 * @param {object[]} actualIssues
 * @returns {string[]}
 */
function compareIssues(expectedIssues, actualIssues) {
  const problems = [];
  const used = new Set();
  for (const exp of expectedIssues) {
    const idx = actualIssues.findIndex((act, i) => !used.has(i) && act.line === exp.line && act.kind === exp.kind
      && (exp.file === undefined || act.file === exp.file));
    if (idx === -1) problems.push(`missing issue ${exp.file ? `${exp.file}:` : 'line '}${exp.line} ${exp.kind}`);
    else used.add(idx);
  }
  actualIssues.forEach((act, i) => {
    if (!used.has(i)) problems.push(`unexpected issue ${act.file}:${act.line} ${act.kind}: ${act.message}`);
  });
  return problems;
}

/**
 * The inventory without the fields that may differ between two scans of the same files.
 * @param {object} inventory
 * @returns {string}
 */
function stableJson(inventory) {
  const { scannedAt, durationMs, root, ...rest } = inventory;
  return JSON.stringify(rest);
}

/**
 * Indents every line.
 * @param {string} text
 * @param {string} pad
 * @returns {string}
 */
function indent(text, pad) {
  return text.split('\n').map((l) => pad + l).join('\n');
}

// ---------------------------------------------------------------------------------------------
// Running

/**
 * Runs one case in a fresh temp folder. Returns the problems found (empty = passed).
 * @param {object} kase
 * @returns {Promise<string[]>}
 */
async function runCase(kase) {
  if (kase.error) return [kase.error];
  let expected;
  try {
    expected = JSON.parse(fs.readFileSync(kase.expected, 'utf8'));
  } catch (error) {
    return [`${path.basename(kase.expected)} is not valid JSON: ${error.message}`];
  }
  const shape = expectationProblems(expected);
  if (shape.length) return shape;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-corpus-'));
  try {
    if (kase.type === 'file') fs.copyFileSync(kase.source, path.join(temp, path.basename(kase.source)));
    else copyTree(kase.folder, temp, true);
    const first = await scanProject(temp);
    const second = await scanProject(temp);
    const problems = [
      ...compareCalls(expected.calls || [], first.calls),
      ...compareIssues(expected.issues || [], first.issues),
      ...(expected.templates ? compareCalls(expected.templates, first.templates || []).map((p) => 'source template: ' + p) : []),
    ];
    if (stableJson(first) !== stableJson(second)) problems.push('two scans of the same files gave different inventories (SPEC 4.6)');
    return problems;
  } catch (error) {
    return [`the scan failed: ${error && error.stack ? error.stack : error}`];
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * Checks the shape of an expected.json.
 * @param {unknown} expected
 * @returns {string[]}
 */
function expectationProblems(expected) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return ['expected.json must be an object'];
  const problems = [];
  if (expected.calls !== undefined && !Array.isArray(expected.calls)) problems.push('"calls" must be an array');
  if (expected.issues !== undefined && !Array.isArray(expected.issues)) problems.push('"issues" must be an array');
  if (expected.templates !== undefined && !Array.isArray(expected.templates)) problems.push('"templates" must be an array');
  for (const [i, c] of (Array.isArray(expected.templates) ? expected.templates : []).entries()) {
    if (!Number.isInteger(c && c.line) || typeof (c && c.api) !== 'string') problems.push(`templates[${i}] needs a whole-number "line" and an "api" string`);
  }
  for (const [i, c] of (Array.isArray(expected.calls) ? expected.calls : []).entries()) {
    if (!Number.isInteger(c && c.line) || typeof (c && c.api) !== 'string') problems.push(`calls[${i}] needs a whole-number "line" and an "api" string`);
    if (c && c.contains !== undefined && (!Array.isArray(c.contains) || !c.contains.every((t) => typeof t === 'string' && t !== ''))) {
      problems.push(`calls[${i}].contains must be an array of non-empty strings`);
    }
  }
  for (const [i, c] of (Array.isArray(expected.issues) ? expected.issues : []).entries()) {
    if (!Number.isInteger(c && c.line) || typeof (c && c.kind) !== 'string') problems.push(`issues[${i}] needs a whole-number "line" and a "kind" string`);
  }
  return problems;
}

/**
 * Runs the corpus. Returns the exit code (1 when any case failed).
 * @param {string[]} filters
 * @param {{dir?: string, log?: (line: string) => void}} [options]
 * @returns {Promise<number>}
 */
async function main(filters = [], options = {}) {
  const log = options.log || ((line) => process.stdout.write(`${line}\n`));
  const samples = filters.includes('--samples') || Boolean(options.samples);
  filters = filters.filter((f) => f !== '--samples');
  const isSample = (name) => name.startsWith(SAMPLES_PREFIX);
  const found = findCases(options.dir || CORPUS_DIR);
  const cases = samples ? found.cases.filter((c) => isSample(c.name)) : found.cases;
  const orphans = samples ? found.orphans.filter((o) => isSample(o)) : found.orphans;
  const chosen = filters.length ? cases.filter((c) => filters.some((f) => c.name.includes(f))) : cases;
  let passed = 0;
  for (const kase of chosen) {
    const problems = await runCase(kase);
    if (problems.length === 0) {
      passed++;
      log(`ok    ${kase.name}`);
    } else {
      log(`FAIL  ${kase.name}`);
      for (const p of problems) log(indent(p, '    '));
    }
  }
  if (!filters.length) for (const o of orphans) log(`note  ${o} has no expected.json, so it was not checked`);
  const failed = chosen.length - passed;
  log(`${chosen.length} cases, ${passed} passed, ${failed} failed`);
  return failed ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    process.stderr.write(`run-corpus crashed: ${error && error.stack ? error.stack : error}\n`);
    process.exitCode = 1;
  });
}

module.exports = { findCases, runCase, matchRender, maskReasons, compareCalls, compareIssues, lineDiff, textSourcesOf, main };
