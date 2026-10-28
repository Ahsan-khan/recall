'use strict';
// A fake window.rc (SPEC section 8) for previews and UI tests, backed by the sample project.
//
// It never touches the disk and never calls a network: the sample files live in memory, and
// saveEdits splices those copies (encoding with the same SPEC section 7 rules the code view's
// preview uses), then moves every byte offset, line and column of that file the way a rescan
// would. Options shape each scenario (no recent projects, a key, a slow scan, a failing save).
// The sample comes with hand-made workflows (sample-flows.js); flows: false leaves them out, the
// way an inventory looks before the core finds workflows. A screenshot can pass its own project
// ({ root, name, inventory, files }) instead of the sample.

const model = require('../../core/model.js');
const compare = require('../../core/compare.js');
const project = require('./sample-project.js');
const sampleInventory = require('./sample-inventory.js');
const { READER_MODEL } = require('./build-sample.js');
const ui = require('../logic.js');
const { withFlows } = require('./sample-flows.js');

const DEFAULT_RECENTS = [
  { root: project.ROOT, name: 'acme-helpdesk', lastScan: '2026-10-15T09:12:00.000Z' },
  { root: 'C:\\Projects\\billing-service', name: 'billing-service', lastScan: '2026-10-09T16:40:00.000Z' },
];

/**
 * A deep copy of plain data.
 * @param {*} v
 * @returns {*}
 */
function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/**
 * Waits a little (a fake scan or check takes time).
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The text of a file's bytes without its BOM, and whether it had one.
 * @param {Buffer} bytes
 * @returns {{text: string, bom: boolean}}
 */
function decodeFile(bytes) {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return { text: bytes.slice(bom ? 3 : 0).toString('utf8'), bom };
}

/**
 * Lines startLine..endLine of a file with each line's UTF-8 byte range (BOM counted), split
 * at LF, CRLF and a lone CR: the same rule and the same result fields as main.js readSource.
 * @param {Buffer} bytes
 * @param {number} startLine
 * @param {number} endLine
 * @returns {object}
 */
function linesWithBytes(bytes, startLine, endLine) {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let invalidUtf8 = false;
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    invalidUtf8 = true;
  }
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const lines = [];
  const lineStarts = [];
  const lineEnds = [];
  let line = 1;
  let pos = bom ? 3 : 0;
  for (;;) {
    let end = pos;
    while (end < bytes.length && bytes[end] !== 0x0a && bytes[end] !== 0x0d) end++;
    if (line >= startLine && line <= endLine) {
      lines.push(decoder.decode(bytes.subarray(pos, end)));
      lineStarts.push(pos);
      lineEnds.push(end);
    }
    if (end >= bytes.length) break;
    pos = bytes[end] === 0x0d && bytes[end + 1] === 0x0a ? end + 2 : end + 1;
    line++;
  }
  return { lines, startLine, endLine: startLine + lines.length - 1, totalLines: line, lineStarts, lineEnds, size: bytes.length, bom, invalidUtf8 };
}

/**
 * The byte offset of a 1-based line and column (code points) in a file.
 * @param {object} map  an OffsetMap of the file
 * @param {number} line
 * @param {number} column
 * @returns {number}
 */
function byteAt(map, line, column) {
  const starts = map.lineStarts();
  let i = starts[Math.max(0, Math.min(starts.length - 1, line - 1))];
  for (let c = 1; c < column && i < map.text.length; c++) {
    const code = map.text.charCodeAt(i);
    i += code >= 0xd800 && code <= 0xdbff ? 2 : 1;
  }
  return map.byteOffset(i);
}

/**
 * Moves a byte offset past a set of splices (sorted by start, not overlapping). An offset at
 * the end of a replaced range moves with it; a start-like offset at an empty range stays.
 * @param {number} x
 * @param {Array<{start: number, end: number, delta: number}>} splices
 * @param {boolean} endLike
 * @returns {number}
 */
function shift(x, splices, endLike) {
  let out = x;
  for (const s of splices) {
    if (x > s.end || (x === s.end && (endLike || s.start < s.end))) out += s.delta;
  }
  return out;
}

/**
 * Re-derives a SourceRef after its file changed.
 * @param {object} ref
 * @param {Array<{start: number, end: number, delta: number}>} splices
 * @param {object} map  the new file's OffsetMap
 */
function moveRef(ref, splices, map) {
  ref.start = shift(ref.start, splices, false);
  ref.end = shift(ref.end, splices, true);
  if (ref.literal) {
    ref.literal.contentStart = shift(ref.literal.contentStart, splices, false);
    ref.literal.contentEnd = shift(ref.literal.contentEnd, splices, true);
  }
  const a = ref.literal && ref.literal.kind === 'file' ? { line: 1, column: 1 } : map.positionOfByte(ref.start);
  const z = map.positionOfByte(ref.end);
  Object.assign(ref, { line: a.line, column: a.column, endLine: z.line, endColumn: z.column });
}

/**
 * Claude's reading of a call when it agrees with the scanner: the scanner's parts as pieces.
 * @param {object} call
 * @returns {object}
 */
function agreeingReading(call) {
  const parts = call.prompt.parts.map((p) => {
    const pieces = [];
    for (const s of p.segments) {
      const last = pieces[pieces.length - 1];
      if (s.type === 'text' && last && last.kind === 'text') last.text += s.value;
      else if (s.type === 'text') pieces.push({ kind: 'text', text: s.value });
      else pieces.push({ kind: 'value', expr: s.expr });
    }
    return { role: p.role === '*' ? 'user' : p.role, slot: p.slot, pieces };
  });
  return { line: call.line, api: call.api.label, parts };
}

/**
 * The verification core/compare.js gives a call when Claude's reading agrees with it.
 * @param {object} call
 * @returns {object}
 */
function agreeingVerification(call) {
  const out = compare.compareFile({
    file: call.file, calls: [call], reading: { calls: [agreeingReading(call)], notes: '' },
    checkedAt: new Date().toISOString(), model: READER_MODEL, cached: false,
  });
  return out.verifications[0].verification;
}

/**
 * Creates the fake bridge.
 * @param {{recents?: object[], hasKey?: boolean, verifyOnScan?: boolean, view?: string, theme?: string, flows?: boolean,
 *   project?: {root: string, name: string, inventory: object, files: Map<string, Buffer>}, openCanceled?: boolean,
 *   scanDelayMs?: number, verifyDelayMs?: number, failSave?: {code: string, message: string},
 *   failSaveTimes?: number, plainLines?: boolean, keepCR?: boolean, failScan?: string,
 *   failKey?: string, extras?: boolean}} [options]  failKey: setSettings refuses any new key with this message, as main can
 * @returns {object} the same methods as window.rc, plus _log() for tests
 */
function createFakeRc(options = {}) {
  const opts = { recents: DEFAULT_RECENTS, hasKey: false, discoveryOnScan: true, verifyOnScan: false, view: 'list', theme: 'stone', flows: true, scanDelayMs: 12, verifyDelayMs: 20, ...options };
  const own = opts.project || null;
  const files = own ? new Map(own.files) : new Map(Object.keys(project.FILES).map((rel) => [rel, project.bytesOf(rel)]));
  const inventory = own ? clone(own.inventory) : opts.flows ? withFlows(clone(sampleInventory)) : clone(sampleInventory);
  if (opts.discovery) inventory.discovery = clone(opts.discovery);
  for (const discovered of opts.discoveredCalls || []) {
    const current = inventory.calls.find((c) => c.id === discovered.id);
    if (current) Object.assign(current, clone(discovered));
    else inventory.calls.push(clone(discovered));
  }
  if (opts.discoveryConnections) inventory.connections = clone(opts.discoveryConnections);
  const projectName = own ? own.name : 'acme-helpdesk';
  // extras: the Notes task step also holds the first standalone call (a step with two calls),
  // and the last two standalone calls are listed as test calls (the In tests lane)
  if (opts.extras && !own && inventory.flows) {
    const first = inventory.standalone.shift();
    inventory.flows[1].steps[1].callIds.push(first);
    inventory.testCalls = inventory.standalone.splice(-2);
  }
  const truth = new Map(inventory.calls.map((c) => [c.id, clone(c.verification)]));
  const edited = new Set();
  const settings = { hasKey: Boolean(opts.hasKey), discoveryOnScan: opts.discoveryOnScan !== false, verifyOnScan: Boolean(opts.hasKey && opts.verifyOnScan), view: opts.view, theme: opts.theme, zoom: opts.zoom || 0.9 };
  const listeners = { scan: new Set(), verify: new Set() };
  const log = [];
  let cancelled = false;
  let failuresLeft = opts.failSaveTimes == null ? Infinity : opts.failSaveTimes;

  const emit = (kind, evt) => { for (const fn of listeners[kind]) { try { fn(evt); } catch { /* a listener error is the page's */ } } };
  const record = (name, args) => log.push({ name, args: clone(args) });

  /**
   * The fake scan: progress through every phase, then the inventory as it is now.
   * @returns {Promise<object>}
   */
  async function scan(root) {
    record('scan', [root]);
    cancelled = false;
    const total = inventory.files.length;
    emit('scan', { phase: 'listing', done: 0, total: 0 });
    await sleep(opts.scanDelayMs);
    emit('scan', { phase: 'listing', done: total, total });
    for (let i = 1; i <= total; i++) {
      if (cancelled) throw new Error('The scan was stopped.');
      emit('scan', { phase: 'reading', done: i, total, file: inventory.files[i - 1].path });
      await sleep(opts.scanDelayMs);
    }
    const ai = inventory.files.filter((f) => f.ai);
    if (inventory.discovery && settings.hasKey && settings.discoveryOnScan) {
      emit('scan', { phase: 'discovering', done: 0, total: inventory.discovery.totalChunks || 1 });
      await sleep(opts.scanDelayMs);
      emit('scan', { phase: 'discovering', done: inventory.discovery.reviewedChunks || 0, total: inventory.discovery.totalChunks || 1 });
      await sleep(opts.scanDelayMs);
      emit('scan', { phase: 'validating', done: 0, total: inventory.calls.length });
    }
    for (let i = 1; i <= ai.length; i++) {
      if (cancelled) throw new Error('The scan was stopped.');
      emit('scan', { phase: 'analyzing', done: i, total: ai.length, file: ai[i - 1].path });
      await sleep(opts.scanDelayMs);
    }
    if (opts.failScan) throw new Error(opts.failScan);
    emit('scan', { phase: 'done', done: total, total });
    return { ...clone(inventory), scannedAt: new Date().toISOString() };
  }

  /**
   * The fake second reader: answers from the fixture's own verifications. An edited prompt is
   * read as verified (the readers now agree), an unchecked one as verified too; both are made
   * by core/compare.js, the way the real check makes them.
   * @returns {Promise<{calls: object[], issues: object[]}>}
   */
  async function verify(root, ids) {
    record('verify', [root, ids]);
    if (!settings.hasKey) throw new Error('No Anthropic API key is saved');
    const want = ids && ids.length ? new Set(ids) : null;
    let calls = inventory.calls.filter((c) => !want || want.has(c.id));
    const fileList = [...new Set(calls.map((c) => c.file))];
    cancelled = false;
    let aborted = false;
    const done = new Set();
    for (let i = 1; i <= fileList.length; i++) {
      if (cancelled) { aborted = true; break; }
      emit('verify', { phase: 'verifying', done: i, total: fileList.length, file: fileList[i - 1] });
      await sleep(opts.verifyDelayMs);
      done.add(fileList[i - 1]);
    }
    if (aborted) calls = calls.filter((c) => done.has(c.file)); // like main: only what was finished
    const out = calls.map((c) => {
      const base = truth.get(c.id) || { state: 'unchecked' };
      const v = edited.has(c.id) || base.state === 'unchecked' ? agreeingVerification(c) : base;
      c.verification = clone(v);
      return { id: c.id, verification: clone(v) };
    });
    inventory.stats = { ...inventory.stats, ...ui.computeStats(inventory) };
    const reply = { calls: out, issues: [], stats: clone(inventory.stats) };
    if (aborted) reply.aborted = true;
    return reply;
  }

  /**
   * Lines of a sample file, the way main.js returns them: line breaks dropped (LF, CRLF or a
   * lone CR), plus each line's byte range. Options: plainLines gives only the SPEC fields
   * (lines, startLine, sha256); keepCR splits on LF only and leaves a CR at the line ends.
   * @returns {Promise<object>}
   */
  async function readSource(root, file, startLine, endLine) {
    record('readSource', [root, file, startLine, endLine]);
    const bytes = files.get(file);
    if (!bytes) throw new Error(`There is no file ${file}`);
    const first = Math.max(1, startLine | 0);
    if (opts.plainLines || opts.keepCR) {
      const { text } = decodeFile(bytes);
      const lines = opts.keepCR ? text.split('\n') : text.split(/\r\n|\r|\n/);
      const last = Math.min(lines.length, Math.max(first, endLine | 0));
      return { lines: lines.slice(first - 1, last), startLine: first, sha256: model.sha256(bytes) };
    }
    return { ...linesWithBytes(bytes, first, Math.max(first, endLine | 0)), sha256: model.sha256(bytes) };
  }

  /**
   * Splices edits into the in-memory file and updates the inventory like a rescan.
   * @returns {Promise<object>}
   */
  async function saveEdits(root, file, edits, expectedSha256) {
    record('saveEdits', [root, file, edits, expectedSha256]);
    if (opts.failSave && failuresLeft-- > 0) return { ok: false, ...opts.failSave };
    const bytes = files.get(file);
    if (!bytes) return { ok: false, code: 'FILE_CHANGED', message: 'the file is gone' };
    if (model.sha256(bytes) !== expectedSha256) return { ok: false, code: 'FILE_CHANGED', message: 'the file changed since the scan; scan again' };
    const splices = [];
    for (const e of edits) {
      const lit = e.source && e.source.literal;
      const encoded = lit ? ui.previewEncode(e.newValue, lit) : null;
      if (encoded == null) return { ok: false, code: 'CANNOT_ENCODE', message: 'this text can\u2019t be written into that literal exactly' };
      const replacement = Buffer.from(encoded, 'utf8');
      splices.push({ start: lit.contentStart, end: lit.contentEnd, bytes: replacement, delta: replacement.length - (lit.contentEnd - lit.contentStart), key: ui.pieceKey(e.source), value: e.newValue });
    }
    splices.sort((a, b) => a.start - b.start);
    for (let i = 1; i < splices.length; i++) {
      if (splices[i].start < splices[i - 1].end) return { ok: false, code: 'VERIFY_FAILED', message: 'two edits overlap' };
    }
    let next = bytes;
    for (const s of [...splices].reverse()) next = Buffer.concat([next.slice(0, s.start), s.bytes, next.slice(s.end)]);
    applyToInventory(file, bytes, next, splices);
    files.set(file, next);
    return { ok: true, sha256: model.sha256(next), inventory: clone(inventory) };
  }

  /**
   * Moves every position in one file after an edit, and sets the new values.
   * @param {string} file
   * @param {Buffer} before
   * @param {Buffer} after
   * @param {object[]} splices
   */
  function applyToInventory(file, before, after, splices) {
    const oldDec = decodeFile(before);
    const newDec = decodeFile(after);
    const oldMap = model.createOffsetMap(oldDec.text, { bom: oldDec.bom });
    const newMap = model.createOffsetMap(newDec.text, { bom: newDec.bom });
    const moveLine = (line) => newMap.positionOfByte(shift(byteAt(oldMap, line, 1), splices, false)).line;
    const values = new Map(splices.map((s) => [s.key, s.value]));
    for (const c of [...inventory.calls, ...(inventory.templates || [])]) {
      let touched = false;
      if (c.file === file) {
        const start = newMap.positionOfByte(shift(byteAt(oldMap, c.line, c.column), splices, false));
        Object.assign(c, { line: start.line, column: start.column, endLine: moveLine(c.endLine) });
      }
      for (const v of c.via || []) if (v.file === file) v.line = moveLine(v.line);
      if (c.model && c.model.source && c.model.source.file === file) moveRef(c.model.source, splices, newMap);
      for (const part of c.prompt.parts) {
        for (const seg of part.segments) {
          if (!seg.source || seg.source.file !== file) continue;
          const key = seg.type === 'text' ? ui.pieceKey(seg.source) : null;
          moveRef(seg.source, splices, newMap);
          if (key && values.has(key)) { seg.value = values.get(key); touched = true; }
        }
      }
      if (touched) { edited.add(c.id); c.verification = { state: 'unchecked' }; }
    }
    for (const issue of inventory.issues) if (issue.file === file) issue.line = moveLine(issue.line);
    const entry = inventory.files.find((f) => f.path === file);
    if (entry) Object.assign(entry, { sha256: model.sha256(after), size: after.length });
    const text = (inventory.textFiles || []).find((t) => t.path === file); // as scan-host.js lists it after the rescan
    if (text) Object.assign(text, { sha256: model.sha256(after), size: after.length });
    inventory.stats = { ...inventory.stats, ...ui.computeStats(inventory) };
  }

  return {
    openProject: async () => { record('openProject', []); return opts.openCanceled ? { ok: false, canceled: true } : { ok: true, root: inventory.root, name: projectName }; },
    recentProjects: async () => clone(opts.recents),
    scan,
    cancelScan: async () => { record('cancelScan', []); cancelled = true; },
    onScanProgress: (fn) => { listeners.scan.add(fn); return () => listeners.scan.delete(fn); },
    verify,
    onVerifyProgress: (fn) => { listeners.verify.add(fn); return () => listeners.verify.delete(fn); },
    readSource,
    saveEdits,
    getSettings: async () => clone(settings),
    setSettings: async (patch) => {
      record('setSettings', [patch && patch.apiKey !== undefined ? { ...patch, apiKey: patch.apiKey ? '<key>' : '' } : patch]);
      if (patch.apiKey && opts.failKey) throw new Error(opts.failKey);
      if (patch.apiKey !== undefined) {
        const firstKey = !settings.hasKey && Boolean(patch.apiKey);
        settings.hasKey = Boolean(patch.apiKey);
        if (firstKey && patch.verifyOnScan === undefined) settings.verifyOnScan = true; // SPEC: default on once a key is set
      }
      if (patch.verifyOnScan !== undefined) settings.verifyOnScan = Boolean(patch.verifyOnScan);
      if (patch.discoveryOnScan !== undefined) settings.discoveryOnScan = Boolean(patch.discoveryOnScan);
      if (patch.view !== undefined) settings.view = patch.view;
      if (patch.zoom !== undefined) {
        if (typeof patch.zoom !== 'number' || !Number.isFinite(patch.zoom) || patch.zoom < 0.7 || patch.zoom > 1.3) throw new Error('View size must be between 70% and 130%.');
        settings.zoom = patch.zoom;
      }
      if (patch.theme !== undefined) {
        if (!['royal', 'nord'].includes(patch.theme)) throw new Error('The theme must be "royal" or "nord"');
        settings.theme = patch.theme;
      }
      if (!settings.hasKey) settings.verifyOnScan = false;
      return clone(settings);
    },
    _log: () => clone(log),
    _file: (rel) => (files.has(rel) ? files.get(rel).toString('utf8') : null),
  };
}

module.exports = { createFakeRc, linesWithBytes, DEFAULT_RECENTS };
