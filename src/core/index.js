'use strict';

/**
 * scanProject() (SPEC.md section 4): lists and reads the project, runs the Python and JS analyzers,
 * and merges their call sites into one deterministic Inventory (section 2). Re-exports
 * applyEdits (./edit) and verifyInventory (./verify) when those modules exist.
 *
 * Nothing here writes to the project. One bad file never stops a scan: it becomes an issue.
 */

const path = require('node:path');
const catalog = require('./catalog');
const model = require('./model');
const files = require('./files');
const { buildFlows } = require('./flows');
const { otherLanguageIssues } = require('./otherlangs');

const {
  INVENTORY_VERSION, ISSUE_KINDS, SEGMENT_TYPES, VERIFICATION_STATES, PROMPT_STATUSES, API_KINDS,
  makeCallId, humanizeName, labelForExpr, promptStatus, renderPrompt,
} = model;

const ANALYZERS = [
  { key: 'python', module: './python', dir: 'python', fn: 'analyzePython', languages: ['python'], label: 'Python' },
  { key: 'javascript', module: './js', dir: 'js', fn: 'analyzeJs', languages: ['javascript', 'typescript'], label: 'JavaScript and TypeScript' },
];
const GENERIC_STEMS = new Set(['index', '__init__', '__main__', 'main', 'mod', 'app']);
const LANGUAGE_OF_EXT = { python: 'python', javascript: 'javascript', typescript: 'typescript' };

// ---------------------------------------------------------------------------------------------
// The scan

/**
 * Scans a project folder and returns its Inventory (SPEC sections 2 and 4).
 * Rejects only when the folder does not exist or `signal` aborts (with the signal's reason).
 * @param {string} root
 * @param {{
 *   onProgress?: (event: {phase: string, done: number, total: number, file?: string}) => void,
 *   signal?: AbortSignal,
 *   verify?: boolean|object,      // true, or verifyInventory options ({ apiKey, cacheDir, client, concurrency })
 *   apiKey?: string, cacheDir?: string,
 *   discovery?: false|{enabled?: boolean, apiKey?: string, client?: object, cacheDir?: string, concurrency?: number},
 *   discoveryDescriptors?: object[], discoveryCoverage?: object, // server-owned source evidence, save rereading only
 *   analyzers?: { python?: Function|null, javascript?: Function|null },   // replaces ./python, ./js (tests)
 *   catalog?: object,             // replaces core/catalog.js (tests)
 * }} [options]
 * @returns {Promise<object>} the Inventory
 */
async function scanProject(root, options = {}) {
  const started = Date.now();
  const scannedAt = new Date(started).toISOString();
  const { signal } = options;
  if (signal) signal.throwIfAborted();
  const absRoot = path.resolve(String(root));
  const emit = progressSink(options.onProgress);
  const catalogData = options.catalog ? structuredClone(options.catalog) : catalog.cloneCatalog();
  const opened = await files.openProject(absRoot, { signal, onProgress: emit, catalog: options.catalog });
  const issues = [...readIssues(opened), ...skippedIssues(opened)];
  // Claude reads source before the catalogue-based readers. Those readers still
  // run independently, so an AI omission can never remove a known code finding.
  const discovered = await discoverSources(opened, options, emit);
  issues.push(...discovered.issues);
  const results = await analyzeAll(opened.project, catalogData, { signal, emit, overrides: options.analyzers, forceFunctions: discovered.calls.length > 0 });
  if (signal) signal.throwIfAborted();
  const rawCalls = [];
  const rawTemplates = [];
  const functions = [];
  for (const r of results) {
    rawCalls.push(...r.calls);
    rawTemplates.push(...(r.templates || []));
    issues.push(...r.issues);
    if (Array.isArray(r.functions)) functions.push(...r.functions);
  }
  issues.push(...unsupportedFrameworkIssues(opened, catalogData, issues));
  issues.push(...configFileIssues(opened, catalogData, issues));
  issues.push(...await otherLanguageIssues(absRoot, opened.allPaths, catalogData, { signal }));
  if (signal) signal.throwIfAborted();
  mergeDiscoveredCalls(rawCalls, discovered.calls);
  const covered = new Set(rawCalls.filter(({ raw }) => {
    if (!usableRawCall(raw)) return false;
    const d = raw.analysis && raw.analysis.discovery;
    return raw.api.id !== 'discovery.prompt' || d && d.sourceChecked === true && d.confidence === 'likely';
  }).flatMap(({ raw }) => sourceKeys(raw)));
  const templates = rawTemplates.filter(({ raw }) => !sourceKeys(raw).some((key) => covered.has(key)));
  const inventory = buildInventory(absRoot, opened, rawCalls, issues, { scannedAt, catalog: catalogData, functions, templates });
  if (discovered.coverage) inventory.discovery = discovered.coverage;
  addDiscoveryConnections(inventory);
  if (options.verify) await verifyInto(inventory, options, emit);
  if (signal) signal.throwIfAborted();
  inventory.durationMs = Date.now() - started;
  emit({ phase: 'done', done: inventory.calls.length, total: inventory.calls.length }, true);
  return inventory;
}

async function discoverSources(opened, options, emit) {
  const empty = { calls: [], issues: [], coverage: null };
  const totalFiles = opened.project.list().length;
  if (Array.isArray(options.discoveryDescriptors)) {
    emit({ phase: 'validating', done: 0, total: options.discoveryDescriptors.length });
    const out = await require('./discovery-source').rereadDiscoveries(opened.project, options.discoveryDescriptors, { signal: options.signal });
    emit({ phase: 'validating', done: options.discoveryDescriptors.length, total: options.discoveryDescriptors.length });
    const previous = options.discoveryCoverage || {};
    const needsClaude = ['disabled', 'unavailable'].includes(previous.state);
    return { ...out, coverage: { ...previous, state: needsClaude ? previous.state : 'reused', totalFiles,
      message: needsClaude ? previous.message : 'Prompt text was rechecked after saving. Run a full scan to refresh Claude’s explanations and possible connections.' } };
  }
  if (options.discovery === undefined) return empty;
  const config = options.discovery && typeof options.discovery === 'object' ? options.discovery : {};
  if (options.discovery === false || config.enabled === false) return { ...empty,
    coverage: { state: 'disabled', totalFiles, reviewedFiles: 0, totalChunks: 0, reviewedChunks: 0, cachedChunks: 0, files: [],
      message: 'Claude discovery is switched off. These results come from the code scanner only.' } };
  try {
    const reading = await require('./discover').discoverProject(opened.project, { ...config, signal: options.signal, onProgress: emit });
    if (options.signal) options.signal.throwIfAborted();
    emit({ phase: 'validating', done: 0, total: reading.candidates.length });
    const grounded = await require('./discovery-source').groundDiscoveries(opened.project, reading.candidates, { signal: options.signal });
    emit({ phase: 'validating', done: reading.candidates.length, total: reading.candidates.length });
    return { ...grounded, issues: [...reading.issues, ...grounded.issues], coverage: { ...reading.coverage, message: reading.message || reading.coverage.message || null } };
  } catch (error) {
    if (options.signal && options.signal.aborted) throw options.signal.reason || error;
    if (error && error.name === 'AbortError') throw error;
    const secret = typeof config.apiKey === 'string' ? config.apiKey : '';
    const detail = firstLine(error);
    const message = 'Claude discovery could not finish. The independent code scanner is still shown. ' + (secret ? detail.split(secret).join('[key removed]') : detail);
    return { ...empty, coverage: { state: 'unavailable', totalFiles, reviewedFiles: 0, totalChunks: 0, reviewedChunks: 0, cachedChunks: 0, files: [], message } };
  }
}

function sourceKeys(call) {
  return ((call && call.prompt && call.prompt.parts) || []).flatMap((p) => p.segments || [])
    .filter((s) => s.type === 'text' && s.source).map((s) => `${s.source.file}:${s.source.start}:${s.source.end}`);
}

function usableRawCall(raw) {
  return Boolean(raw && typeof raw.file === 'string' && Number.isInteger(raw.line) && raw.line > 0
    && raw.api && typeof raw.api.id === 'string' && raw.api.id);
}

function mergeDiscoveredCalls(tagged, discovered) {
  for (const found of discovered) {
    const sources = new Set(sourceKeys(found));
    const matches = tagged.filter(({ raw }) => usableRawCall(raw) && raw.api.id !== 'discovery.prompt' && raw.file === found.file && (
      raw.line === found.line && (raw.column || 1) === (found.column || 1)
      || raw.line <= found.endLine && found.line <= (raw.endLine || raw.line) && sourceKeys(raw).some((key) => sources.has(key))))
      .filter(({ raw }) => {
        // A known destination is not necessarily a complete reading. Keep a new
        // source recovery when the catalogue reader did not recover those bytes.
        const known = new Set(sourceKeys(raw));
        return sources.size ? [...sources].every((key) => known.has(key)) : raw.prompt && raw.prompt.status !== 'unresolved';
      });
    if (matches.length) {
      for (const record of matches) {
        const raw = record.raw;
        const original = raw.analysis || {};
        const candidate = found.analysis.discovery;
        const corroborated = raw.api.id !== 'discovery.prompt';
        const discovery = { ...candidate,
          candidateIds: [...new Set([...(original.discovery && original.discovery.candidateIds || []), candidate.candidateId])],
          upstreamIds: [...new Set([...(original.discovery && original.discovery.upstreamIds || []), ...(candidate.upstreamIds || [])])],
          ...(corroborated ? { independentlyDetected: true, sourceChecked: true, confidence: 'likely' } : {}) };
        record.raw = { ...raw, name: original.conditions && original.conditions.length ? raw.name : found.name,
          analysis: { ...original, discovery, discoveryDescriptor: found.analysis.discoveryDescriptor } };
      }
    } else {
      const spec = ANALYZERS.find((s) => s.languages.includes(found.language)) || ANALYZERS[1];
      tagged.push({ raw: found, spec });
    }
  }
}

function addDiscoveryConnections(inventory) {
  const byCandidate = new Map();
  for (const c of inventory.calls) {
    const d = c.analysis && c.analysis.discovery;
    if (!d) continue;
    for (const id of [...new Set([d.candidateId, ...(d.candidateIds || [])])]) {
      if (!byCandidate.has(id)) byCandidate.set(id, []);
      byCandidate.get(id).push(c);
    }
  }
  const seen = new Set((inventory.connections || []).map((e) => `${e.from}:${e.to}`));
  for (const target of inventory.calls) {
    const d = target.analysis && target.analysis.discovery;
    for (const id of d && d.upstreamIds || []) for (const source of byCandidate.get(id) || []) {
      const key = `${source.id}:${target.id}`;
      if (source.id === target.id || seen.has(key)) continue;
      inventory.connections.push({ from: source.id, to: target.id, kind: 'ai-inferred', certainty: 'possible' });
      seen.add(key);
    }
  }
  const byId = new Map(inventory.calls.map((c) => [c.id, c]));
  for (const flow of inventory.flows || []) for (const step of flow.steps) {
    const list = step.callIds.map((id) => byId.get(id)).filter(Boolean);
    if (list.length && list.every((c) => c.analysis && c.analysis.discovery && c.analysis.discovery.confidence === 'likely')
      && new Set(list.map((c) => c.name)).size === 1) step.name = list[0].name;
  }
}

/**
 * Wraps onProgress: always safe to call, never throws into the scan.
 * @param {Function} [fn]
 * @returns {(event: object) => void}
 */
function progressSink(fn) {
  if (typeof fn !== 'function') return () => {};
  return (event) => {
    try { fn(event); } catch { /* a progress listener must not break the scan */ }
  };
}

// ---------------------------------------------------------------------------------------------
// Analyzers

/**
 * Loads one analyzer: { fn }, { missing: true } when its module does not exist, or { error }.
 * @param {object} spec
 * @param {object} [overrides]
 * @returns {{fn?: Function, missing?: boolean, error?: string}}
 */
function loadAnalyzer(spec, overrides) {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, spec.key)) {
    const fn = overrides[spec.key];
    return typeof fn === 'function' ? { fn } : { missing: true };
  }
  try {
    const mod = require(spec.module);
    if (mod && typeof mod[spec.fn] === 'function') return { fn: mod[spec.fn] };
    return { error: `src/core/${spec.dir}/index.js does not export ${spec.fn}().` };
  } catch (error) {
    const missing = error && error.code === 'MODULE_NOT_FOUND'
      && String(error.message).includes(`'${spec.module}'`);
    return missing ? { missing: true } : { error: `The ${spec.label} reader failed to load: ${firstLine(error)}` };
  }
}

/**
 * Runs every analyzer that has files to read, one after the other (deterministic order).
 * @param {object} project
 * @param {object} catalogData
 * @param {{signal?: AbortSignal, emit: Function, overrides?: object}} ctx
 * @returns {Promise<Array<{calls: object[], issues: object[]}>>}
 */
async function analyzeAll(project, catalogData, ctx) {
  const plans = ANALYZERS.map((spec) => {
    const all = project.list().filter((rel) => spec.languages.includes(project.language(rel)));
    return { spec, all, candidates: all.filter((rel) => project.isCandidate(rel)) };
  }).filter((plan) => plan.all.length > 0);
  const total = plans.reduce((n, plan) => n + plan.candidates.length, 0);
  let base = 0;
  ctx.emit({ phase: 'analyzing', done: 0, total });
  const results = [];
  for (const plan of plans) {
    const share = plan.candidates.length;
    const onProgress = (e) => {
      const done = base + Math.min(share, Math.max(0, Number(e && e.done) || 0));
      ctx.emit({ phase: 'analyzing', done, total, ...(e && typeof e.file === 'string' ? { file: e.file } : {}) });
    };
    results.push(await runAnalyzer(plan, project, catalogData, { ...ctx, onProgress }));
    base += share;
    ctx.emit({ phase: 'analyzing', done: base, total });
  }
  return results;
}

/**
 * Runs one analyzer. A missing or failing analyzer gives one issue per AI-candidate file of its
 * languages, so nothing is skipped silently. An abort is passed through.
 * @param {{spec: object, candidates: string[]}} plan
 * @param {object} project
 * @param {object} catalogData
 * @param {{signal?: AbortSignal, onProgress: Function, overrides?: object}} ctx
 * @returns {Promise<{calls: object[], issues: object[]}>}
 */
async function runAnalyzer(plan, project, catalogData, ctx) {
  const { spec, candidates } = plan;
  const loaded = loadAnalyzer(spec, ctx.overrides);
  if (!loaded.fn) {
    const message = loaded.missing
      ? `The ${spec.label} reader is not installed (src/core/${spec.dir}/index.js is missing), so this file was not read.`
      : `${loaded.error} This file was not read.`;
    return { calls: [], issues: candidates.map((file) => ({ file, line: 1, kind: loaded.missing ? 'unsupported' : 'read-error', message })) };
  }
  let out;
  try {
    // skipIdleFunctions: a full scan needs no call graph when a language has no AI call
    out = await loaded.fn(project, catalogData, { signal: ctx.signal, onProgress: ctx.onProgress, language: spec.key, skipIdleFunctions: !ctx.forceFunctions });
  } catch (error) {
    if (ctx.signal && ctx.signal.aborted) throw ctx.signal.reason || error;
    if (error && error.name === 'AbortError') throw error;
    const message = `The ${spec.label} reader stopped with an error (${firstLine(error)}), so this file was not fully read.`;
    return { calls: [], issues: candidates.map((file) => ({ file, line: 1, kind: 'read-error', message })) };
  }
  if (ctx.signal) ctx.signal.throwIfAborted();
  return analyzerOutput(out, spec);
}

/**
 * Accepts an analyzer result as `{ calls, issues }` or a bare array of calls.
 * @param {unknown} out
 * @param {object} spec
 * @returns {{calls: object[], issues: object[], functions?: object[]}}
 */
function analyzerOutput(out, spec) {
  if (Array.isArray(out)) return { calls: out.map((c) => tag(c, spec)), issues: [] };
  if (out && typeof out === 'object') {
    return {
      calls: (Array.isArray(out.calls) ? out.calls : []).map((c) => tag(c, spec)),
      templates: (Array.isArray(out.templates) ? out.templates : []).map((t) => tag(t, spec)),
      issues: Array.isArray(out.issues) ? out.issues : [],
      functions: Array.isArray(out.functions) ? out.functions : undefined,
    };
  }
  return { calls: [], issues: [] };
}

/**
 * Remembers which analyzer produced a call (for messages), without changing the caller's object.
 * @param {object} call
 * @param {object} spec
 * @returns {{raw: object, spec: object}}
 */
function tag(call, spec) {
  return { raw: call, spec };
}

/**
 * The first line of an error's message.
 * @param {unknown} error
 * @returns {string}
 */
function firstLine(error) {
  const text = error && error.message ? error.message : String(error);
  return text.split('\n')[0].slice(0, 300);
}

// ---------------------------------------------------------------------------------------------
// Issues from listing and reading

/**
 * One read-error issue per file that could not be read.
 * @param {{readErrors: Array<{path: string, message: string}>}} opened
 * @returns {object[]}
 */
function readIssues(opened) {
  return opened.readErrors.map((e) => ({ file: e.path, line: 1, kind: 'read-error', message: e.message }));
}

/**
 * One 'unsupported' issue per skipped file (too large, minified) that looks AI-related, so no AI
 * call disappears without a word.
 * @param {{skipped: Array<{path: string, reason: string, detail: string, ai: boolean}>}} opened
 * @returns {object[]}
 */
function skippedIssues(opened) {
  return opened.skipped.filter((s) => s.ai).map((s) => ({
    file: s.path, line: 1, kind: 'unsupported',
    message: s.reason === 'too-large'
      ? `Not scanned: this file is ${s.detail}. It mentions AI, so check it by hand.`
      : `Not scanned: this file looks minified or bundled (${s.detail}). It mentions AI, so check it by hand.`,
  }));
}

/**
 * One 'unsupported' issue per file that imports a recognised-but-unsupported framework (DSPy...),
 * unless the analyzer already reported it for that file.
 * @param {object} opened
 * @param {object} catalogData
 * @param {object[]} existing
 * @returns {object[]}
 */
function unsupportedFrameworkIssues(opened, catalogData, existing) {
  const out = [];
  for (const rel of opened.project.list()) {
    const record = opened.records.get(rel);
    const key = record.language === 'python' ? 'python' : 'javascript';
    for (const group of ((catalogData.unsupported || {})[key]) || []) {
      const line = Math.min(...group.packages.map((pkg) => files.findImportLine(record.text, pkg, record.language) || Infinity));
      if (!Number.isFinite(line)) continue;
      const already = existing.some((i) => i.file === rel && i.kind === 'unsupported'
        && String(i.message).toLowerCase().includes(group.label.toLowerCase()));
      if (!already) out.push({ file: rel, line, kind: 'unsupported', message: `${group.label}: ${group.message}` });
    }
  }
  return out;
}

/**
 * One 'unsupported' issue per framework config file that holds prompts (CrewAI's config/agents.yaml,
 * config/tasks.yaml, crew.jsonc) when the project imports that framework.
 * @param {object} opened
 * @param {object} catalogData
 * @param {object[]} existing
 * @returns {object[]}
 */
function configFileIssues(opened, catalogData, existing) {
  const out = [];
  for (const rule of catalogData.configFiles || []) {
    const used = opened.project.list().some((rel) => {
      const record = opened.records.get(rel);
      return (record.language === 'python') === (rule.language === 'python')
        && rule.packages.some((pkg) => files.findImportLine(record.text, pkg, record.language) > 0);
    });
    if (!used) continue;
    for (const rel of opened.allPaths) {
      const hit = rule.patterns.some((p) => rel === p || rel.endsWith('/' + p));
      const already = existing.some((i) => i.file === rel && i.kind === 'unsupported');
      if (hit && !already) out.push({ file: rel, line: 1, kind: 'unsupported', message: rule.message });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Merge: calls, ids, names, sharedBy, files, issues, stats

/**
 * Builds the Inventory from the analyzers' raw output. Deterministic for the same input.
 * @param {string} root
 * @param {object} opened
 * @param {Array<{raw: object, spec: object}>} rawCalls
 * @param {object[]} rawIssues
 * @param {{scannedAt: string, catalog?: object, functions?: object[]}} meta  catalog: the one the analyzers used (default core/catalog.js);
 *   functions: the analyzers' function lists, for the workflow map (core/flows.js)
 * @returns {object}
 */
function buildInventory(root, opened, rawCalls, rawIssues, meta) {
  const issues = [];
  const tempIds = new Map();
  const calls = [];
  for (const { raw, spec } of rawCalls) {
    const call = normalizeCall(raw, spec, issues, meta.catalog);
    if (call) {
      calls.push(call);
      if (raw && typeof raw.id === 'string') tempIds.set(raw.id, call);
    }
  }
  const unique = dedupeCalls(calls.sort(compareCalls));
  assignIds(unique);
  assignNames(unique);
  fillSharedBy(unique);
  // A call with no prompt part was read and passes none of its prompt arguments (a transcription
  // with no prompt): it is listed with no parts, and no issue claims a read failure. Anything the
  // analyzers cannot read (a spread, **kwargs, an unknown object) is a dynamic part instead.
  const mergedIssues = normalizeIssues([...rawIssues, ...issues], tempIds);
  const inventory = {
    version: INVENTORY_VERSION,
    root,
    scannedAt: meta.scannedAt,
    durationMs: 0,
    stats: null,
    files: fileMetadata(opened, unique, mergedIssues),
    calls: unique,
    issues: mergedIssues,
  };
  inventory.stats = computeStats(inventory);
  inventory.templates = (meta.templates || []).map(({ raw, spec }) => {
    const template = normalizeCall(raw, spec, [], meta.catalog);
    if (!template) return null;
    template.id = makeCallId(template.file, template.enclosing.qualname, 'source.template', 0);
    template.api.kind = 'template';
    template.sourceOnly = true;
    template.symbol = raw.symbol;
    template.verification = { state: 'unchecked', message: 'Text defined in your source. Your app may replace or format it before sending.' };
    return template;
  }).filter(Boolean).sort(compareCalls);
  fillSharedBy(inventory.calls.concat(inventory.templates));
  Object.assign(inventory, flowsOf(inventory, meta.functions));
  inventory.connections = [];
  const callsAt = new Map();
  for (const c of inventory.calls) {
    const key = `${c.file}:${c.line}:${c.column}`;
    if (!callsAt.has(key)) callsAt.set(key, []);
    callsAt.get(key).push(c);
  }
  for (const target of inventory.calls) for (const ref of (target.analysis && target.analysis.upstream) || []) {
    for (const source of callsAt.get(`${ref.file}:${ref.line}:${ref.column}`) || []) {
      if (source.id === target.id) continue;
      inventory.connections.push({ from: source.id, to: target.id, kind: 'model-output', certainty: ref.certainty });
    }
  }
  return inventory;
}

/**
 * The workflow map's flows, standalone and testCalls (core/flows.js). A failure there never costs
 * the scan: the calls are then all listed outside workflows.
 * @param {object} inventory
 * @param {object[]|undefined} functions
 * @returns {{flows: object[], standalone: string[], testCalls: string[]}}
 */
function flowsOf(inventory, functions) {
  try {
    return buildFlows(inventory, functions);
  } catch {
    return buildFlows(inventory, []);
  }
}

/**
 * Validates and completes one raw CallSite. Returns null (and adds an issue) when the call is too
 * incomplete to show. Malformed segments become dynamic pieces, never silently dropped.
 * @param {object} raw
 * @param {object} spec
 * @param {object[]} issues
 * @param {object} [catalogData]  the catalog the analyzers used (default core/catalog.js)
 * @returns {object|null}
 */
function normalizeCall(raw, spec, issues, catalogData = catalog) {
  if (!raw || typeof raw !== 'object' || typeof raw.file !== 'string' || !raw.file) {
    issues.push({ file: '', line: 1, kind: 'read-error', message: `The ${spec.label} reader returned a call without a file.` });
    return null;
  }
  const file = files.toPosix(raw.file);
  const line = positiveInt(raw.line, 0);
  const apiId = raw.api && typeof raw.api.id === 'string' ? raw.api.id : '';
  if (!line || !apiId) {
    issues.push({ file, line: line || 1, kind: 'read-error', message: `The ${spec.label} reader returned a call without a line or API, so it is not shown.` });
    return null;
  }
  const call = {
    id: '',
    file,
    line,
    column: positiveInt(raw.column, 1),
    endLine: Math.max(line, positiveInt(raw.endLine, line)),
    language: LANGUAGE_OF_EXT[raw.language] || files.languageOf(file) || spec.languages[0],
    api: normalizeApi(raw.api, spec, catalogData),
    model: normalizeModel(raw.model),
    enclosing: normalizeEnclosing(raw.enclosing),
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    prompt: normalizePrompt(raw.prompt),
    verification: normalizeVerification(raw.verification),
  };
  if (Array.isArray(raw.via) && raw.via.length) {
    call.via = raw.via.filter((v) => v && typeof v === 'object').map((v) => ({
      file: files.toPosix(String(v.file || '')), line: positiveInt(v.line, 1), function: String(v.function || ''),
    }));
  }
  if (raw.analysis && typeof raw.analysis === 'object') call.analysis = plainCopy(raw.analysis);
  if (call.api.provider === 'comfyui' && !call.analysis) {
    call.analysis = { kind: 'model-input', nodeClass: call.api.id.slice(6), downstream: [], conditions: [] };
    call.name = require('./comfy').inputTitle(call.prompt);
  }
  return orderKeys(call);
}

/**
 * A copy of plain data only (strings, numbers, booleans, null, arrays and plain objects), at most
 * 8 levels deep. Anything else (parser nodes, functions, class instances) is dropped, so the
 * inventory always survives JSON and structured cloning between threads.
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown}
 */
function plainCopy(value, depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (depth >= 8 || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) return value.map((v) => plainCopy(v, depth + 1)).filter((v) => v !== undefined);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    const copy = plainCopy(v, depth + 1);
    if (copy !== undefined) out[key] = copy;
  }
  return out;
}

/**
 * Keeps the CallSite fields in the SPEC's order, extras last (stable JSON output).
 * @param {object} call
 * @returns {object}
 */
function orderKeys(call) {
  const order = ['id', 'file', 'line', 'column', 'endLine', 'language', 'api', 'via', 'model', 'enclosing', 'name', 'prompt', 'verification'];
  const out = {};
  for (const key of order) if (key in call) out[key] = call[key];
  for (const key of Object.keys(call)) if (!(key in out)) out[key] = call[key];
  return out;
}

/**
 * @param {unknown} v
 * @param {number} fallback
 * @returns {number}
 */
function positiveInt(v, fallback) {
  return Number.isInteger(v) && v >= 1 ? v : fallback;
}

/**
 * Completes api from the catalog entry with the same id when fields are missing.
 * @param {object} api
 * @param {object} spec
 * @param {object} catalogData
 * @returns {{id: string, provider: string, kind: string, label: string}}
 */
function normalizeApi(api, spec, catalogData) {
  const list = (spec.key === 'python' ? catalogData.python : catalogData.javascript) || [];
  const entry = list.find((e) => e && e.id === api.id) || {};
  const kind = API_KINDS.includes(api.kind) ? api.kind : (entry.kind || 'sdk');
  return {
    id: api.id,
    provider: typeof api.provider === 'string' && api.provider ? api.provider : (entry.provider || 'unknown'),
    kind,
    label: typeof api.label === 'string' && api.label ? api.label : (entry.label || api.id),
  };
}

/**
 * @param {unknown} m
 * @returns {{value: string|null, source?: object}}
 */
function normalizeModel(m) {
  if (!m || typeof m !== 'object') return { value: null };
  const out = { value: typeof m.value === 'string' ? m.value : null };
  const source = plainCopy(m.source);
  if (source && typeof source === 'object' && !Array.isArray(source)) out.source = source;
  return out;
}

/**
 * @param {unknown} e
 * @returns {{kind: string, name: string, qualname: string}}
 */
function normalizeEnclosing(e) {
  if (!e || typeof e !== 'object') return { kind: 'module', name: '', qualname: '' };
  const kind = ['function', 'method', 'class', 'module'].includes(e.kind) ? e.kind : 'module';
  const name = typeof e.name === 'string' ? e.name : '';
  const qualname = typeof e.qualname === 'string' ? e.qualname : name;
  return { kind, name, qualname };
}

/**
 * Validates parts and segments and recomputes the status from them (SPEC 2), so every analyzer
 * reports status the same way.
 * @param {unknown} p
 * @returns {{parts: object[], status: string}}
 */
function normalizePrompt(p) {
  const parts = (p && Array.isArray(p.parts) ? p.parts : []).filter((part) => part && typeof part === 'object').map((part) => ({
    slot: String(part.slot == null ? '' : part.slot),
    role: String(part.role == null ? '' : part.role),
    segments: (Array.isArray(part.segments) ? part.segments : []).map(normalizeSegment),
  }));
  const prompt = { parts, status: 'unresolved' };
  prompt.status = promptStatus(prompt);
  return prompt;
}

/**
 * Validates one segment (a plain-data copy). Text without literal info is never editable. Anything
 * unreadable becomes a dynamic piece that says so.
 * @param {unknown} s
 * @returns {object}
 */
function normalizeSegment(s) {
  const seg = plainCopy(s);
  if (!seg || typeof seg !== 'object' || Array.isArray(seg) || !SEGMENT_TYPES.includes(seg.type)) {
    const source = seg && typeof seg === 'object' && seg.source && typeof seg.source === 'object' ? seg.source : null;
    return { type: 'dynamic', expr: '', reason: 'the scanner could not describe this piece', source };
  }
  delete seg.sharedBy;
  if (seg.type === 'text') {
    seg.value = String(seg.value == null ? '' : seg.value);
    const hasLiteral = Boolean(seg.source && seg.source.literal);
    if (seg.editable !== true || !hasLiteral) {
      seg.editable = false;
      if (!seg.readonlyReason) {
        seg.readonlyReason = hasLiteral ? 'The scanner did not mark this text as safe to edit.' : 'The scanner did not record where this text sits in the file.';
      }
    }
  } else if (seg.type === 'placeholder') {
    seg.expr = String(seg.expr == null ? '' : seg.expr);
    if (typeof seg.label !== 'string' || !seg.label) seg.label = labelForExpr(seg.expr);
  } else {
    seg.expr = String(seg.expr == null ? '' : seg.expr);
    seg.reason = String(seg.reason || 'not readable before the app runs');
  }
  return seg;
}

/**
 * @param {unknown} v
 * @returns {object}
 */
function normalizeVerification(v) {
  if (v && typeof v === 'object' && VERIFICATION_STATES.includes(v.state) && v.state !== 'unchecked') return { ...v };
  return { state: 'unchecked' };
}

/**
 * The deterministic call order: file, line, column, end line, API, wrapper chain, prompt text.
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
function compareCalls(a, b) {
  return files.compareStrings(a.file, b.file) || a.line - b.line || a.column - b.column || a.endLine - b.endLine
    || files.compareStrings(a.api.id, b.api.id) || files.compareStrings(viaKey(a), viaKey(b))
    || files.compareStrings(JSON.stringify(a.analysis && a.analysis.conditions || []), JSON.stringify(b.analysis && b.analysis.conditions || []))
    || files.compareStrings(discoveryOrder(a), discoveryOrder(b))
    || files.compareStrings(renderPrompt(a.prompt), renderPrompt(b.prompt))
    || files.compareStrings(a.enclosing.qualname, b.enclosing.qualname);
}

function discoveryOrder(call) {
  if (call.api.id !== 'discovery.prompt') return '';
  const descriptor = call.analysis && call.analysis.discoveryDescriptor;
  return descriptor && Array.isArray(descriptor.inputs) ? JSON.stringify(descriptor.inputs.map((i) => [i.file, i.path, i.slot, i.role])) : '';
}

/**
 * @param {object} call
 * @returns {string}
 */
function viaKey(call) {
  return (call.via || []).map((v) => `${v.file}:${v.line}:${v.function}`).join('>');
}

/**
 * Drops exact duplicates (same place, API, wrapper chain and prompt): one call reported twice.
 * Expects sorted input.
 * @param {object[]} calls
 * @returns {object[]}
 */
function dedupeCalls(calls) {
  const out = [];
  let prevKey = null;
  for (const call of calls) {
    const key = JSON.stringify([call.file, call.line, call.column, call.endLine, call.api.id, viaKey(call), renderPrompt(call.prompt), call.analysis && call.analysis.conditions]);
    if (key !== prevKey) out.push(call);
    prevKey = key;
  }
  return out;
}

/**
 * Gives every call its stable id (SPEC 2): the ordinal counts calls with the same file, enclosing
 * qualname and API, from 0, in sorted order.
 * @param {object[]} calls  sorted
 */
function assignIds(calls) {
  const counts = new Map();
  const used = new Set();
  for (const call of calls) {
    const group = `${call.file}\0${call.enclosing.qualname}\0${call.api.id}`;
    let ordinal = counts.get(group) || 0;
    let id = makeCallId(call.file, call.enclosing.qualname, call.api.id, ordinal);
    while (used.has(id)) id = makeCallId(call.file, call.enclosing.qualname, call.api.id, ++ordinal);
    counts.set(group, ordinal + 1);
    used.add(id);
    call.id = id;
  }
}

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const ROUTE_ROOTS = new Set(['app', 'pages', 'api', 'routes', 'src']);
const ROUTE_STEMS = new Set(['route', '+server', '+page.server', 'index']);

/**
 * A route handler's label from its path (Next.js, SvelteKit...): "src/app/api/meal-plan/chat/route.ts"
 * → "Meal plan chat". Route groups "(x)" and parameters "[x]" are left out; '' when nothing is left.
 * @param {string} file
 * @returns {string}
 */
function routeLabel(file) {
  const parts = String(file).split('/');
  const stem = parts.pop().replace(/\.[^.]+$/, '');
  if (!ROUTE_STEMS.has(stem)) parts.push(stem);
  let start = 0;
  parts.forEach((p, i) => { if (ROUTE_ROOTS.has(p)) start = i + 1; });
  const words = parts.slice(start).filter((p) => p && !/^[([]/.test(p)).slice(-2);
  return humanizeName(words.join('_').replace(/[-.]/g, '_'));
}

/**
 * The human label before numbering: the analyzer's name, else the enclosing function, method or
 * class (a GET/POST... route handler: its route; an unnamed callback: the wrapper it calls), else the
 * file (or its folder for index/main/__init__ files).
 * @param {object} call
 * @returns {string}
 */
function baseName(call) {
  if (call.name) return call.name;
  const enc = call.enclosing;
  if (enc.kind !== 'module') {
    if (HTTP_METHODS.has(enc.name)) {
      const route = routeLabel(call.file);
      if (route) return route;
    }
    const meaningful = [enc.name, ...String(enc.qualname).split('.').reverse()].find((n) => n && !/^<.*>$/.test(n));
    const name = meaningful ? humanizeName(meaningful) : '';
    if (name) return name;
    // an unnamed callback (an Express route, say) that calls a wrapper: the wrapper says what it does
    const via = Array.isArray(call.via) && call.via[0] && call.via[0].function;
    const viaName = via ? humanizeName(String(via).split('.').pop()) : '';
    if (viaName) return viaName;
  }
  const stem = path.posix.basename(call.file).replace(/\.[^.]+$/, '');
  const dir = path.posix.basename(path.posix.dirname(call.file));
  const label = GENERIC_STEMS.has(stem.toLowerCase()) && dir && dir !== '.' ? dir : stem;
  return humanizeName(label) || 'Prompt';
}

/**
 * Names every call; repeated names within one file get " (2)", " (3)" in file order.
 * @param {object[]} calls  sorted
 */
function assignNames(calls) {
  const seen = new Map();
  for (const call of calls) {
    const name = baseName(call);
    const key = `${call.file}\0${name}`;
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    call.name = n === 1 ? name : `${name} (${n})`;
  }
}

/**
 * The key that makes two text segments "the same literal" (SPEC 2: same file + byte range): the
 * file and the byte range of the literal token. Readings of different parts of one literal (the
 * text between .format fields, a trimmed edge, a whole text file) share the key, because editing
 * one part changes the literal every one of them reads.
 * @param {object} seg
 * @returns {string|null}
 */
function literalKey(seg) {
  const s = seg.source;
  if (!s || typeof s.file !== 'string' || !Number.isInteger(s.start) || !Number.isInteger(s.end)) return null;
  return `${files.toPosix(s.file)}\0${s.start}\0${s.end}`;
}

/**
 * Fills sharedBy on text segments: the ids of every OTHER call whose prompt has the same literal.
 * @param {object[]} calls
 */
function fillSharedBy(calls) {
  const users = new Map();
  const each = (fn) => {
    for (const call of calls) {
      for (const part of call.prompt.parts) {
        for (const seg of part.segments) if (seg.type === 'text') fn(call, seg);
      }
    }
  };
  each((call, seg) => {
    const key = literalKey(seg);
    if (!key) return;
    if (!users.has(key)) users.set(key, new Set());
    users.get(key).add(call.id);
  });
  each((call, seg) => {
    const key = literalKey(seg);
    const others = key ? [...users.get(key)].filter((id) => id !== call.id).sort(files.compareStrings) : [];
    if (others.length) seg.sharedBy = others;
    else delete seg.sharedBy;
  });
}

/**
 * inventory.files: every scanned source file. `ai` is true when the prefilter saw a strong or weak
 * AI signal (an AI package import, host or API path; a catalog method-chain tail, function or class
 * name, event type, prompt keyword or chat-message role; not a generic import such as boto3 alone);
 * when a call site (or a wrapper chain) is in the file; or when the analyzer saw a call it could not
 * read there (possible-call, unresolved-call). The second reader reads the `ai` files, so it can
 * catch a prompt the scanner missed.
 * @param {object} opened
 * @param {object[]} calls
 * @param {object[]} issues
 * @returns {object[]}
 */
function fileMetadata(opened, calls, issues) {
  const aiFiles = new Set();
  for (const call of calls) {
    aiFiles.add(call.file);
    for (const v of call.via || []) aiFiles.add(v.file);
  }
  for (const issue of issues) if (issue.kind === 'possible-call' || issue.kind === 'unresolved-call') aiFiles.add(issue.file);
  return opened.project.files.map((f) => ({ ...f, ai: Boolean(f.ai || aiFiles.has(f.path)) }));
}

/**
 * Validates, links (callId), deduplicates and sorts issues. An analyzer that gave its calls ids of
 * its own may point an issue at one with callId; the link is rewritten to the merged id.
 * @param {object[]} raw
 * @param {Map<string, object>} tempIds  analyzer-given call id → merged call
 * @returns {object[]}
 */
function normalizeIssues(raw, tempIds) {
  const seen = new Set();
  const out = [];
  for (const i of raw) {
    if (!i || typeof i !== 'object') continue;
    const issue = {
      file: files.toPosix(String(i.file || '')),
      line: positiveInt(i.line, 1),
      kind: ISSUE_KINDS.includes(i.kind) ? i.kind : 'unsupported',
      message: String(i.message || 'The scanner noted something here.'),
    };
    const linked = typeof i.callId === 'string' ? tempIds.get(i.callId) : null;
    if (linked && linked.id) issue.callId = linked.id;
    else if (typeof i.callId === 'string' && /^[0-9a-f]{16}$/.test(i.callId)) issue.callId = i.callId;
    const key = JSON.stringify([issue.file, issue.line, issue.kind, issue.message, issue.callId || '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(issue);
  }
  return out.sort((a, b) => files.compareStrings(a.file, b.file) || a.line - b.line
    || files.compareStrings(a.kind, b.kind) || files.compareStrings(a.message, b.message));
}

/**
 * The stats block of SPEC 2. 'pending' and 'error' count as unchecked.
 * @param {{files: object[], calls: object[], issues: object[]}} inventory
 * @returns {object}
 */
function computeStats(inventory) {
  const calls = inventory.calls || [];
  const count = (pred) => calls.filter(pred).length;
  const verified = count((c) => c.verification && c.verification.state === 'verified');
  const mismatch = count((c) => c.verification && c.verification.state === 'mismatch');
  return {
    files: (inventory.files || []).length,
    aiFiles: (inventory.files || []).filter((f) => f.ai).length,
    calls: calls.length,
    complete: count((c) => c.prompt && c.prompt.status === PROMPT_STATUSES[0]),
    partial: count((c) => c.prompt && c.prompt.status === PROMPT_STATUSES[1]),
    unresolved: count((c) => c.prompt && c.prompt.status === PROMPT_STATUSES[2]),
    verified,
    mismatch,
    unchecked: calls.length - verified - mismatch,
    issues: (inventory.issues || []).length,
  };
}

// ---------------------------------------------------------------------------------------------
// Verification

/**
 * Applies a verifyInventory() result to an inventory: each call's verification, the reader's new
 * issues (replacing earlier reader-missed / reader-extra issues of the files it read), new stats.
 * @param {object} inventory
 * @param {{calls?: Array<{id: string, verification: object}>, issues?: object[], files?: Array<{file: string, state: string}>}} result
 * @returns {object} the same inventory
 */
function mergeVerification(inventory, result) {
  if (!result || typeof result !== 'object') return inventory;
  const byId = new Map(inventory.calls.map((c) => [c.id, c]));
  for (const r of Array.isArray(result.calls) ? result.calls : []) {
    const call = r && byId.get(r.id);
    if (call && r.verification && typeof r.verification === 'object') call.verification = r.verification;
  }
  const readFiles = Array.isArray(result.files)
    ? new Set(result.files.filter((f) => f && (f.state === 'checked' || f.state === 'cached')).map((f) => f.file))
    : null;
  const readerKinds = new Set(['reader-missed', 'reader-extra']);
  const kept = inventory.issues.filter((i) => !(readerKinds.has(i.kind) && (!readFiles || readFiles.has(i.file))));
  const added = Array.isArray(result.issues) ? result.issues : [];
  inventory.issues = normalizeIssues([...kept, ...added], new Map());
  inventory.stats = computeStats(inventory);
  return inventory;
}

/**
 * Loads ./verify and runs it on the inventory (scanProject's `verify` option). Without the module
 * the calls stay 'unchecked'.
 * @param {object} inventory
 * @param {object} options
 * @param {Function} emit
 */
async function verifyInto(inventory, options, emit) {
  const verifyInventory = optional('./verify', 'verifyInventory');
  if (!verifyInventory) return;
  const extra = typeof options.verify === 'object' ? options.verify : {};
  const result = await verifyInventory(inventory, {
    root: inventory.root,
    apiKey: options.apiKey,
    cacheDir: options.cacheDir,
    ...extra,
    signal: options.signal,
    onProgress: (e) => { if (e && e.phase === 'verifying') emit(e); },
  });
  mergeVerification(inventory, result);
}

// ---------------------------------------------------------------------------------------------
// Exports

/**
 * Loads `name` from an optional sibling module, or returns undefined when the module is missing.
 * @param {string} modulePath
 * @param {string} name
 * @returns {Function|undefined}
 */
function optional(modulePath, name) {
  try {
    const mod = require(modulePath);
    return mod && typeof mod[name] === 'function' ? mod[name] : undefined;
  } catch (error) {
    if (error && error.code === 'MODULE_NOT_FOUND' && String(error.message).includes(`'${modulePath}'`)) return undefined;
    throw error;
  }
}

module.exports = {
  scanProject,
  computeStats,
  mergeVerification,
  buildInventory,
  normalizeCall,
  compareCalls,
  renderPrompt,
  humanizeName,
  labelForExpr,
  model,
  catalog,
  files,
};

for (const [name, modulePath] of [['applyEdits', './edit'], ['verifyInventory', './verify']]) {
  Object.defineProperty(module.exports, name, { enumerable: true, get: () => optional(modulePath, name) });
}
