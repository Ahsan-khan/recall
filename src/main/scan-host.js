'use strict';
// Runs src/core off the UI thread (SPEC section 8). Every job gets a fresh worker_threads Worker:
// the window never freezes, a job can be stopped, and a scan's memory is freed when it ends.
// This one file is both sides. main.js loads it as the host; the worker loads it again with
// workerData.rcCoreJob set and runs one job:
//   scan    scanProject(root)
//   save    applyEdits(root, file, edits), then scanProject(root) again
//   verify  verifyInventory(inventory, options)
// The core modules are loaded inside the worker when a job needs them, so a missing
// src/core/edit.js or verify.js fails only that job, with a plain message.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const DEFAULT_CORE_DIR = path.join(__dirname, '..', 'core');
const CANCEL_GRACE_MS = 3000; // a stopped job that has not finished by then is terminated
const PROGRESS_INTERVAL_MS = 80; // at most about 12 progress messages a second
const TEXT_FILE_MAX_BYTES = 8 * 1024 * 1024; // a text-file prompt bigger than this is not hashed (read-only)

const CORE_MODULES = {
  scan: { file: 'index.js', fn: 'scanProject', feature: 'Scanning' },
  edit: { file: 'edit.js', fn: 'applyEdits', feature: 'Saving' },
  verify: { file: 'verify.js', fn: 'verifyInventory', feature: 'Checking with Claude' },
};

const STOPPED = {
  scan: 'The scan was stopped.',
  save: 'The scan after saving was stopped.',
  verify: 'Checking with Claude was stopped.',
};

const FAILED = {
  scan: 'The scan failed',
  save: 'The scan after saving failed',
  verify: 'Checking with Claude failed',
};

// Why a check was stopped: the owner pressed Stop (its partial result is still worth showing),
// or a scan or save started (its result would describe files as they were).
const STOP_REASON = 'stopped';
const STALE_REASON = 'stale';

/** An error with a stable code and a plain message for the page. */
class CoreError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'CoreError';
    this.code = code;
  }
}

/**
 * The first line of a message, trimmed and capped, for showing to the owner.
 * @param {unknown} text
 * @returns {string}
 */
function firstLine(text) {
  const line = String(text == null ? '' : text).split(/\r?\n/)[0].trim();
  return line.length > 400 ? line.slice(0, 399) + '…' : line;
}

/**
 * The key two roots are compared by: case-insensitive on Windows, exact elsewhere.
 * @param {string} root
 * @returns {string}
 */
function rootKey(root) {
  const resolved = path.resolve(String(root));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// ------------------------------------------------------------------------------------------------
// Worker side

/**
 * Loads one function from src/core, or throws a CoreError that says plainly what is missing.
 * @param {string} coreDir
 * @param {'scan'|'edit'|'verify'} which
 * @returns {Function}
 */
function loadCoreFunction(coreDir, which) {
  const spec = CORE_MODULES[which];
  const file = path.join(coreDir, spec.file);
  const shown = 'src/core/' + spec.file;
  if (!fs.existsSync(file)) throw new CoreError('CORE_MISSING', `${spec.feature} is not available yet: ${shown} is missing.`);
  let mod;
  try {
    mod = require(file);
  } catch (err) {
    throw new CoreError('CORE_BROKEN', `${spec.feature} could not start: ${firstLine(err && err.message)}`);
  }
  const fn = mod && mod[spec.fn];
  if (typeof fn !== 'function') throw new CoreError('CORE_BROKEN', `${spec.feature} is not available: ${shown} has no ${spec.fn}().`);
  return fn;
}

/**
 * Copies a progress event, keeping only plain values, so posting it can never fail.
 * @param {object} event
 * @returns {object|null}
 */
function cleanProgress(event) {
  if (!event || typeof event !== 'object') return null;
  const out = {};
  for (const [key, value] of Object.entries(event)) {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) out[key] = value;
  }
  return out;
}

/**
 * Throttles progress: a new phase and 'done' go out at once, other events at most once per
 * interval (the latest one wins). flush() sends whatever is waiting.
 * @param {(event: object) => void} post
 * @param {number} intervalMs
 * @returns {{ progress: (event: object) => void, flush: () => void }}
 */
function makeProgress(post, intervalMs) {
  let pending = null;
  let lastPhase = null;
  let lastSent = 0;
  let timer = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const event = pending;
    pending = null;
    lastSent = Date.now();
    post(event);
  };
  const progress = (raw) => {
    const event = cleanProgress(raw);
    if (!event) return;
    pending = event;
    const phaseChanged = event.phase !== lastPhase;
    lastPhase = event.phase;
    if (phaseChanged || event.phase === 'done' || Date.now() - lastSent >= intervalMs) flush();
    else if (!timer) timer = setTimeout(flush, intervalMs);
  };
  return { progress, flush };
}

/**
 * Turns anything a job threw into { code, message } for posting to main.
 * @param {any} err
 * @param {boolean} aborted  whether the job was asked to stop
 * @param {string} type  'scan' | 'save' | 'verify'
 * @returns {{ code: string, message: string }}
 */
function plainError(err, aborted, type) {
  if (aborted || (err && err.name === 'AbortError')) return { code: 'CANCELLED', message: STOPPED[type] };
  if (err instanceof CoreError) return { code: err.code, message: err.message };
  const code = err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{1,40}$/.test(err.code) ? err.code : 'FAILED';
  const detail = firstLine(err && err.message !== undefined ? err.message : err);
  return { code, message: detail ? `${FAILED[type]}: ${detail}` : `${FAILED[type]}.` };
}

/**
 * A copy of applyEdits' result with plain values only. When the result is missing or odd,
 * it is a failure whose outcome on disk is unknown.
 * @param {any} edit
 * @returns {{ ok: boolean, sha256?: string, changed?: Array<{start: number, end: number}>, code?: string, message?: string, unknown?: boolean }}
 */
function plainEditResult(edit) {
  if (!edit || typeof edit !== 'object') {
    return { ok: false, code: 'SAVE_FAILED', message: 'Saving gave no answer, so the file may or may not have changed. Scan again to check it.', unknown: true };
  }
  if (edit.ok === true) {
    const changed = Array.isArray(edit.changed)
      ? edit.changed.filter((c) => c && Number.isFinite(c.start) && Number.isFinite(c.end)).map((c) => ({ start: c.start, end: c.end }))
      : [];
    return { ok: true, sha256: typeof edit.sha256 === 'string' ? edit.sha256 : '', changed };
  }
  return {
    ok: false,
    code: typeof edit.code === 'string' && edit.code ? edit.code : 'SAVE_FAILED',
    message: typeof edit.message === 'string' && edit.message ? edit.message : 'The file was not saved.',
  };
}

// ------------------------------------------------------------------------------------------------
// The scan-time hash of every text file a prompt reads whole (literal.kind 'file')
//
// inventory.files lists only source files, so a text file the code reads (prompts/system.txt)
// had no hash from the scan, and a save could not tell whether the file changed after the scan.
// After each scan the worker hashes those files and lists them in inventory.textFiles
// ([{ path, sha256, size }], sorted by path). The SourceRefs stay exactly as the core made them:
// core/edit.js matches the sources of a save against its own reading, field for field.
// The bytes are read after the core read them, so a file is listed only when the core's own
// readers (the ones core/edit.js uses for a whole-file literal) read these bytes back as exactly
// the scanned text. Otherwise its text is read-only until the next scan.

/**
 * Every text segment that is a whole text file the code reads, grouped by file.
 * @param {object} inventory
 * @returns {Map<string, object[]>}
 */
function textFileSegments(inventory) {
  const byFile = new Map();
  const calls = inventory && Array.isArray(inventory.calls) ? inventory.calls : [];
  for (const call of calls) {
    const parts = call && call.prompt && Array.isArray(call.prompt.parts) ? call.prompt.parts : [];
    for (const part of parts) {
      for (const seg of part && Array.isArray(part.segments) ? part.segments : []) {
        const src = seg && seg.type === 'text' && seg.source && typeof seg.source === 'object' ? seg.source : null;
        const lit = src && src.literal && typeof src.literal === 'object' ? src.literal : null;
        if (!lit || lit.kind !== 'file' || typeof src.file !== 'string' || !src.file) continue;
        if (!byFile.has(src.file)) byFile.set(src.file, []);
        byFile.get(src.file).push(seg);
      }
    }
  }
  return byFile;
}

/**
 * Whether `child` is strictly inside `parent`.
 * @param {string} parent
 * @param {string} child
 * @returns {boolean}
 */
function isInsideDir(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/**
 * The bytes of a project file, or null when it is not a regular file inside the project (links
 * followed) or is too big.
 * @param {string} root
 * @param {string} rel  project-relative, with forward slashes
 * @returns {Buffer|null}
 */
function readProjectBytes(root, rel) {
  try {
    const realRoot = fs.realpathSync.native(root);
    const real = fs.realpathSync.native(path.resolve(root, ...rel.split('/')));
    if (!isInsideDir(realRoot, real)) return null;
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size > TEXT_FILE_MAX_BYTES) return null;
    return fs.readFileSync(real);
  } catch {
    return null;
  }
}

/**
 * Reads a whole-file literal from the file's bytes the way core/edit.js does (its adapters'
 * fileValue), after the same range checks: valid UTF-8, the content running to the end of the
 * file, starting at 0 or right after a BOM.
 * @param {(name: string) => object} load  loads a core module by its file name
 * @param {object} literal
 * @param {Buffer} bytes
 * @returns {string|null} the text, or null when it can't be read exactly
 */
function readWholeFileLiteral(load, literal, bytes) {
  const decoded = load('files.js').decodeUtf8(bytes); // throws on invalid UTF-8
  const bomBytes = decoded.bom ? 3 : 0;
  const { contentStart: cs, contentEnd: ce } = literal;
  if (!Number.isInteger(cs) || !Number.isInteger(ce) || ce !== bytes.length || (cs !== 0 && cs !== bomBytes)) return null;
  let r = null;
  if (literal.lang === 'python') r = load('python').decodeLiteral(literal, bytes.subarray(cs, ce).toString('utf8'));
  else if (literal.lang === 'js') r = load('js').literalValue({ text: decoded.text, bom: decoded.bom, literal });
  return r && r.ok !== false && typeof r.value === 'string' ? r.value : null;
}

/**
 * Lists the scan-time sha256 of each text file a prompt reads whole in inventory.textFiles,
 * when the file still reads exactly as the scan read it. Otherwise each of its segments becomes
 * read-only, with a plain reason. Changes the inventory in place.
 * @param {string} root
 * @param {object} inventory
 * @param {string} coreDir
 * @returns {object} the inventory
 */
function recordTextFileHashes(root, inventory, coreDir) {
  const byFile = textFileSegments(inventory);
  const listed = [];
  if (inventory && typeof inventory === 'object') inventory.textFiles = listed;
  if (!byFile.size) return inventory;
  const modules = new Map();
  const load = (name) => {
    if (!modules.has(name)) modules.set(name, require(path.join(coreDir, name)));
    return modules.get(name);
  };
  for (const [rel, segments] of byFile) {
    const bytes = readProjectBytes(root, rel);
    let confirmed = Boolean(bytes);
    if (confirmed) {
      try {
        confirmed = segments.every((seg) => readWholeFileLiteral(load, seg.source.literal, bytes) === seg.value);
      } catch {
        confirmed = false;
      }
    }
    if (confirmed) {
      listed.push({ path: rel, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), size: bytes.length });
      continue;
    }
    for (const seg of segments) {
      if (seg.editable === false) continue; // the core's own reason stays
      seg.editable = false;
      seg.readonlyReason = `${rel} could not be read again exactly as the scan read it (it may have changed during the scan). Scan again to edit it.`;
    }
  }
  listed.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return inventory;
}

const WORKER_JOBS = {
  async scan(job, ctx) {
    const scanProject = loadCoreFunction(ctx.coreDir, 'scan');
    const inventory = await scanProject(job.root, { onProgress: ctx.progress, signal: ctx.signal, verify: false,
      ...(job.discovery !== undefined ? { discovery: job.discovery } : {}) });
    return recordTextFileHashes(job.root, inventory, ctx.coreDir);
  },

  async save(job, ctx) {
    // Both modules load before anything is written, so a missing one never leaves a file
    // saved but not rescanned.
    const applyEdits = loadCoreFunction(ctx.coreDir, 'edit');
    const scanProject = loadCoreFunction(ctx.coreDir, 'scan');
    let edit;
    try {
      edit = plainEditResult(await applyEdits(job.root, job.file, job.edits, { expectedSha256: job.expectedSha256,
        ...(Array.isArray(job.discoveryDescriptors) ? { discoveryDescriptors: job.discoveryDescriptors } : {}) }));
    } catch (err) {
      edit = {
        ok: false,
        code: 'SAVE_FAILED',
        message: `Saving failed (${firstLine(err && err.message) || 'no reason given'}), so the file may or may not have changed. Scan again to check it.`,
        unknown: true,
      };
    }
    ctx.phase('edited', { edit }); // from here on the write is over, so main may terminate this worker
    if (!edit.ok) return { edit };
    if (ctx.signal.aborted) return { edit, rescanError: { code: 'CANCELLED', message: STOPPED.save } };
    try {
      const inventory = await scanProject(job.root, { onProgress: ctx.progress, signal: ctx.signal, verify: false,
        ...(Array.isArray(job.discoveryDescriptors) ? { discoveryDescriptors: job.discoveryDescriptors, discoveryCoverage: job.discoveryCoverage } : {}) });
      return { edit, inventory: recordTextFileHashes(job.root, inventory, ctx.coreDir) };
    } catch (err) {
      return { edit, rescanError: plainError(err, ctx.signal.aborted, 'save') };
    }
  },

  async verify(job, ctx) {
    const verifyInventory = loadCoreFunction(ctx.coreDir, 'verify');
    const out = await verifyInventory(job.inventory, { ...job.options, onProgress: ctx.progress, signal: ctx.signal });
    return out === undefined ? job.inventory : out; // a verifier that updates the inventory in place returns nothing
  },
};

/** Runs the one job in workerData and posts progress, phases and the result to main. */
function workerMain() {
  const { job, coreDir, progressIntervalMs } = workerData;
  const controller = new AbortController();
  parentPort.on('message', (msg) => {
    if (msg && msg.type === 'cancel') controller.abort();
  });
  const post = (msg) => parentPort.postMessage(msg);
  const { progress, flush } = makeProgress((event) => post({ type: 'progress', event }), progressIntervalMs);
  const ctx = {
    coreDir,
    signal: controller.signal,
    progress,
    phase: (phase, extra) => {
      flush();
      post({ type: 'phase', phase, ...extra });
    },
  };
  const run = WORKER_JOBS[job && job.type];
  Promise.resolve()
    .then(() => {
      if (!run) throw new CoreError('BAD_JOB', 'Unknown job.');
      return run(job, ctx);
    })
    .then((result) => {
      flush();
      try {
        post({ type: 'result', result });
      } catch (err) {
        post({ type: 'error', error: { code: 'BAD_RESULT', message: `${FAILED[job.type]}: its result could not be passed on (${firstLine(err.message)}).` } });
      }
    }, (err) => {
      flush();
      post({ type: 'error', error: plainError(err, controller.signal.aborted, job.type) });
    });
}

if (!isMainThread && workerData && workerData.rcCoreJob === true) workerMain();

// ------------------------------------------------------------------------------------------------
// Host side

/**
 * Calls an optional callback, never letting it break the job.
 * @param {Function|undefined} fn
 * @param {any} value
 */
function safeCall(fn, value) {
  if (typeof fn !== 'function') return;
  try {
    fn(value);
  } catch (err) {
    console.error('[scan-host] callback failed:', err);
  }
}

/**
 * Runs one job in a fresh worker thread.
 *
 * Stopping: `signal` asks the worker to stop; a job that has not finished after `graceMs` is
 * terminated. A save is never terminated while it may still be writing (before its 'edited'
 * phase), because that could leave the file half done or a temporary file in the project.
 *
 * @param {{ type: 'scan'|'save'|'verify' } & object} job
 * @param {{ coreDir?: string, onProgress?: Function, onPhase?: Function, signal?: AbortSignal,
 *           graceMs?: number, progressIntervalMs?: number, workerFile?: string }} [options]
 * @returns {Promise<any>} the job's result; rejects with a CoreError. A save's error carries
 *   `.edit` once the write has finished, so the caller knows whether the file changed.
 */
function runJob(job, options = {}) {
  const {
    coreDir = DEFAULT_CORE_DIR, onProgress, onPhase, signal, graceMs = CANCEL_GRACE_MS,
    progressIntervalMs = PROGRESS_INTERVAL_MS, workerFile = __filename,
  } = options;
  const type = job && job.type;
  return new Promise((resolve, reject) => {
    if (!Object.hasOwn(STOPPED, type)) {
      reject(new CoreError('BAD_JOB', 'Unknown job.'));
      return;
    }
    let worker;
    try {
      worker = new Worker(workerFile, { workerData: { rcCoreJob: true, job, coreDir, progressIntervalMs } });
    } catch (err) {
      // Nothing ran, so nothing was written: a code of its own lets a save say so.
      reject(new CoreError('WORKER_START', `${FAILED[type]}: the background worker could not start (${firstLine(err.message)}).`));
      return;
    }
    let settled = false;
    let stopping = false;
    let terminable = type !== 'save';
    let editResult = null;
    let graceTimer = null;

    const fail = (code, message) => {
      const err = new CoreError(code, message);
      if (editResult) err.edit = editResult;
      return err;
    };
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(graceTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      worker.terminate().catch(() => {});
      fn(value);
    };
    const armGrace = () => {
      if (graceTimer || !terminable || settled) return;
      graceTimer = setTimeout(() => settle(reject, fail('CANCELLED', STOPPED[type])), graceMs);
    };
    function onAbort() {
      stopping = true;
      try {
        worker.postMessage({ type: 'cancel' });
      } catch {
        // the worker is already gone; 'exit' settles the job
      }
      armGrace();
    }

    worker.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'progress') safeCall(onProgress, msg.event);
      else if (msg.type === 'phase') {
        if (msg.phase === 'edited') {
          editResult = msg.edit || null;
          terminable = true;
          if (stopping) armGrace();
        }
        safeCall(onPhase, msg);
      } else if (msg.type === 'result') {
        // A stopped scan that finishes anyway is still stopped: its caller has moved on. A save
        // always reports, because its result says what happened to the file, and so does a check:
        // core/verify.js answers a stop with what it finished, marked aborted.
        if (stopping && type === 'scan') settle(reject, fail('CANCELLED', STOPPED[type]));
        else settle(resolve, msg.result);
      } else if (msg.type === 'error') {
        const e = msg.error || {};
        settle(reject, fail(String(e.code || 'FAILED'), String(e.message || `${FAILED[type]}.`)));
      }
    });
    worker.on('error', (err) => {
      if (stopping) settle(reject, fail('CANCELLED', STOPPED[type]));
      else settle(reject, fail('WORKER_FAILED', `${FAILED[type]}: the background worker stopped (${firstLine(err && err.message)}).`));
    });
    worker.on('exit', (code) => {
      if (stopping) settle(reject, fail('CANCELLED', STOPPED[type]));
      else settle(reject, fail('WORKER_FAILED', `${FAILED[type]}: the background worker ended early (exit code ${code}).`));
    });
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Orders the jobs of one app (SPEC section 8: the UI never freezes, and nothing races a write):
 * - one scan or save at a time. A scan of the same folder joins the running one; a scan of
 *   another folder stops the running scan first. A save while a scan or save runs is refused
 *   (BUSY), never queued behind it.
 * - a scan or save stops any checking with Claude, whose result would describe old files: that
 *   check rejects with CANCELLED, even if the verifier answered with what it had finished.
 * - checks run one after another, each after the running scan or save has finished.
 * - cancel() stops the scan, the rescan of a save (never its write), and every check. A check
 *   stopped this way resolves with the verifier's partial result when it gives one.
 */
class CoreHost {
  /**
   * @param {{ coreDir?: string, graceMs?: number, progressIntervalMs?: number, workerFile?: string,
   *           runJob?: typeof runJob }} [options]
   */
  constructor(options = {}) {
    this.jobOptions = {
      coreDir: options.coreDir || DEFAULT_CORE_DIR,
      graceMs: options.graceMs !== undefined ? options.graceMs : CANCEL_GRACE_MS,
      progressIntervalMs: options.progressIntervalMs !== undefined ? options.progressIntervalMs : PROGRESS_INTERVAL_MS,
      workerFile: options.workerFile || __filename,
    };
    this.runJob = options.runJob || runJob;
    /** @type {null | { kind: 'scan'|'save', key: string, controller: AbortController, promise: Promise<any>, writing: boolean, written: Promise<void> }} */
    this.mutation = null;
    this.verifyTail = Promise.resolve();
    this.verifyControllers = new Set();
  }

  /**
   * Scans a project folder in a worker.
   * @param {string} root
   * @param {{ onProgress?: Function, discovery?: object|false }} [options]
   * @returns {Promise<object>} the inventory
   */
  scan(root, { onProgress, discovery } = {}) {
    const key = rootKey(root);
    const current = this.mutation;
    if (current && current.kind === 'scan' && current.key === key && !current.controller.signal.aborted) return current.promise;
    if (current && current.kind === 'save') return Promise.reject(new CoreError('BUSY', 'A save is still running. Scan again when it finishes.'));
    if (current) current.controller.abort(STOP_REASON);
    this.cancelVerifies(STALE_REASON);
    const controller = new AbortController();
    const entry = { kind: 'scan', key, controller, writing: false, written: Promise.resolve(), promise: null };
    entry.promise = (async () => {
      if (current) await current.promise.catch(() => {});
      if (controller.signal.aborted) throw new CoreError('CANCELLED', STOPPED.scan);
      return this.runJob({ type: 'scan', root, ...(discovery !== undefined ? { discovery } : {}) }, { ...this.jobOptions, onProgress, signal: controller.signal });
    })();
    this.track(entry);
    return entry.promise;
  }

  /**
   * Applies edits with src/core/edit.js, then rescans, in one worker.
   * @param {{ root: string, file: string, edits: object[], expectedSha256: string }} job
   * @param {{ onProgress?: Function }} [options]
   * @returns {Promise<{ edit: object, inventory?: object, rescanError?: { code: string, message: string } }>}
   */
  save(job, { onProgress } = {}) {
    const current = this.mutation;
    if (current) {
      const message = current.kind === 'save' ? 'Another save is still running.' : 'A scan is running. Save again when it finishes.';
      return Promise.reject(new CoreError('BUSY', message));
    }
    this.cancelVerifies(STALE_REASON);
    const controller = new AbortController();
    let markWritten;
    const entry = {
      kind: 'save', key: rootKey(job.root), controller, writing: true,
      written: new Promise((resolve) => { markWritten = resolve; }), promise: null,
    };
    const writeOver = () => {
      entry.writing = false;
      markWritten();
    };
    entry.promise = this.runJob({ type: 'save', ...job }, {
      ...this.jobOptions, onProgress, signal: controller.signal,
      onPhase: (msg) => { if (msg && msg.phase === 'edited') writeOver(); },
    });
    entry.promise.then(writeOver, writeOver);
    this.track(entry);
    return entry.promise;
  }

  /**
   * Checks prompts with the second reader, after the running scan or save. `prepare` is called
   * when the check starts and returns the job ({ inventory, options }), or null for nothing to do.
   * @param {() => (object|null|Promise<object|null>)} prepare
   * @param {{ onProgress?: Function }} [options]
   * @returns {Promise<any>} verifyInventory's result, or null
   */
  verify(prepare, { onProgress } = {}) {
    const controller = new AbortController();
    this.verifyControllers.add(controller);
    const start = async () => {
      while (this.mutation) await this.mutation.promise.catch(() => {});
      if (controller.signal.aborted) throw new CoreError('CANCELLED', STOPPED.verify);
      const job = await prepare();
      if (!job) return null;
      const result = await this.runJob({ type: 'verify', ...job }, { ...this.jobOptions, onProgress, signal: controller.signal });
      if (controller.signal.aborted && controller.signal.reason === STALE_REASON) throw new CoreError('CANCELLED', STOPPED.verify);
      return result;
    };
    const result = this.verifyTail.then(start);
    this.verifyTail = result.catch(() => {});
    return result.finally(() => this.verifyControllers.delete(controller));
  }

  /**
   * Stops the running scan, the rescan of a running save (never its write) and every check.
   * @returns {boolean} whether anything was running
   */
  cancel() {
    let any = false;
    const current = this.mutation;
    if (current && !current.controller.signal.aborted) {
      current.controller.abort(STOP_REASON);
      any = true;
    }
    return this.cancelVerifies(STOP_REASON) || any;
  }

  /**
   * Stops every check with Claude, running or waiting.
   * @param {string} reason  STOP_REASON (the owner pressed Stop) or STALE_REASON (files are changing)
   * @returns {boolean} whether any was stopped
   */
  cancelVerifies(reason) {
    let any = false;
    for (const controller of this.verifyControllers) {
      if (!controller.signal.aborted) {
        controller.abort(reason);
        any = true;
      }
    }
    return any;
  }

  /** @returns {boolean} whether a save may be writing a file right now */
  isWriting() {
    return Boolean(this.mutation && this.mutation.writing);
  }

  /** @returns {Promise<void>} resolves once no save is writing */
  whenWritten() {
    return this.mutation && this.mutation.writing ? this.mutation.written : Promise.resolve();
  }

  /** @returns {boolean} whether a scan or save is running */
  isBusy() {
    return Boolean(this.mutation);
  }

  /**
   * Makes `entry` the running scan or save until it settles.
   * @param {{ promise: Promise<any> }} entry
   */
  track(entry) {
    this.mutation = entry;
    const release = () => {
      if (this.mutation === entry) this.mutation = null;
    };
    entry.promise.then(release, release);
  }
}

module.exports = {
  CoreHost,
  CoreError,
  runJob,
  rootKey,
  DEFAULT_CORE_DIR,
  recordTextFileHashes,
  _test: { makeProgress, cleanProgress, plainError, plainEditResult, loadCoreFunction, firstLine, textFileSegments, readWholeFileLiteral },
};
