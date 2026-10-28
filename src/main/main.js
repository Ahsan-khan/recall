'use strict';
// Iris's Electron main process (SPEC section 8): the window, the window.rc IPC, settings
// (the Anthropic API key encrypted with safeStorage), recent projects, and a check on every input
// the page sends. Scans, saves and the second reader run in worker threads (scan-host.js).
//
// Patterns taken from Recaller's src/main.js: the hidden title bar with an overlay, the
// single-instance lock, safeStorage key handling, atomic settings writes and saved window bounds.
// This is a separate app: its own app id, name and data folder. It never reads or writes Recaller's.
//
// Trust rules:
// - root must be a folder the owner opened with the folder picker, or a recent project;
// - every file stays inside root, also after links are followed (no traversal);
// - a save may only change text the last scan found and marked editable, in a file whose
//   bytes still match that scan;
// - the API key never reaches the page; the page cannot reach the network or navigate.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fileURLToPath } = require('node:url');
const { CoreHost, rootKey } = require('./scan-host');

const APP_NAME = 'Iris';
const APP_ID = 'com.akhan.iris';
const OLD_APP_NAME = 'Recall'; // the name until 0.2.2: its data folder is carried over once
const OLD_DATA_ITEMS = ['settings.json', 'settings.json.bak', 'Local State', 'verify-cache'];
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

const APP_DIR = path.join(__dirname, '..', '..');
const INDEX_HTML = path.join(__dirname, '..', 'renderer', 'index.html');
const PRELOAD = path.join(__dirname, 'preload.js');
const ICON = path.join(APP_DIR, 'build', 'icon.png'); // used when it exists

// Recaller's deep top bar. The window controls overlay must match it (SPEC section 8).
const TITLE_BAR = Object.freeze({ color: '#f5f3ee', symbolColor: '#33282b', height: 60 });
function titleBarFor(theme) {
  if (theme === 'royal') return { color: '#160f2e', symbolColor: '#f1ecff', height: 60 };
  if (theme === 'nord') return { color: '#2e3440', symbolColor: '#eceff4', height: 60 };
  return { ...TITLE_BAR };
}

const NO_KEY_MESSAGE = 'Add your Anthropic API key in Settings to turn on the second reader.';
const VIEWS = Object.freeze(['list', 'map']);
const THEMES = Object.freeze(['stone', 'royal', 'nord']);
const READER_ISSUES = new Set(['reader-missed', 'reader-extra']);
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);
const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:']);
const VERIFY_CONCURRENCY = 4;
const QUIT_WAIT_MS = 15000; // quitting waits this long at most for a file being saved

const LIMITS = Object.freeze({
  pathChars: 4096,
  readBytes: 8 * 1024 * 1024, // readSource refuses bigger files (the scanner skips files over 2 MB)
  maxLine: 10000000,
  edits: 500,
  valueChars: 4000000,
  callIds: 50000,
  callIdChars: 64,
  keyChars: 512,
  recent: 12,
  projectsInMemory: 4,
});

// Windows opens a device, not a file, for these names (with any extension).
const WINDOWS_DEVICE = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

// ------------------------------------------------------------------------------------------------
// Small helpers

/**
 * @param {unknown} value
 * @returns {boolean} true for a plain object (not null, not an array)
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * An expected error: its message is plain and shown to the owner as is.
 * @param {string} code
 * @param {string} message
 * @returns {Error & { code: string, expected: true }}
 */
function coded(code, message) {
  const err = new Error(message);
  err.code = code;
  err.expected = true;
  return err;
}

/**
 * @param {string} message
 * @returns {Error}
 */
function inputError(message) {
  return coded('INVALID_INPUT', message);
}

/**
 * @param {unknown} n
 * @returns {boolean} true for a whole number >= 0
 */
function isOffset(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

/**
 * Whether `child` is strictly inside `parent` (never `parent` itself).
 * @param {string} parent
 * @param {string} child
 * @returns {boolean}
 */
function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/**
 * @param {string} dir
 * @returns {boolean}
 */
function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {string} root
 * @returns {string} the folder's name, for the project menu
 */
function folderName(root) {
  return path.basename(root) || root;
}

/**
 * A project-relative path as the inventory spells it, with forward slashes on Windows.
 * @param {unknown} rel
 * @returns {string}
 */
function normalizeInventoryPath(rel) {
  const text = String(rel);
  return IS_WIN ? text.replace(/\\/g, '/') : text;
}

/**
 * Replaces the API key in a message, in case an error ever echoes it.
 * @param {unknown} text
 * @param {string} secret
 * @returns {string}
 */
function scrubSecret(text, secret) {
  const s = String(text == null ? '' : text);
  return secret && secret.length >= 8 ? s.split(secret).join('[API key]') : s;
}

// ------------------------------------------------------------------------------------------------
// Checking paths from the page

/**
 * Checks a project-relative path from the page and returns it with forward slashes. Refuses
 * absolute paths, drive letters, empty, '.' and '..' parts and NUL; on Windows also ':' (it
 * would open an alternate data stream), other characters Windows forbids, parts ending in a dot
 * or space, and device names such as NUL or COM1.
 * @param {unknown} rel
 * @returns {string}
 */
function cleanRelativePath(rel) {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > LIMITS.pathChars || rel.includes('\0')) {
    throw inputError('That file path is not valid.');
  }
  const slashed = IS_WIN ? rel.replace(/\\/g, '/') : rel;
  if (slashed.startsWith('/') || /^[a-zA-Z]:/.test(slashed) || path.isAbsolute(rel)) {
    throw inputError('The file must be inside the project folder, given relative to it.');
  }
  const parts = slashed.split('/');
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') throw inputError('That file path is not valid.');
    if (IS_WIN && (/[<>:"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) || WINDOWS_DEVICE.test(part))) {
      throw inputError('That file path is not valid on Windows.');
    }
  }
  return parts.join('/');
}

/**
 * Resolves a checked relative path inside root and makes sure it is a real file there, also
 * after following links (a link that leads outside the project is refused). For a save, the
 * file itself must not be a link: replacing it would turn the link into a copy.
 * @param {string} root  an approved project folder
 * @param {string} rel   from cleanRelativePath()
 * @param {{ forWrite?: boolean }} [options]
 * @returns {{ abs: string, real: string, size: number }}
 */
function resolveInProject(root, rel, { forWrite = false } = {}) {
  const abs = path.resolve(root, ...rel.split('/'));
  if (!isInside(root, abs)) throw coded('OUTSIDE_PROJECT', 'That file is outside the project folder.');
  let realRoot;
  let real;
  try {
    realRoot = fs.realpathSync.native(root);
  } catch {
    throw coded('NOT_FOUND', "The project folder can't be found any more.");
  }
  try {
    real = fs.realpathSync.native(abs);
  } catch {
    throw coded('NOT_FOUND', `${rel} can't be found. Scan again.`);
  }
  if (!isInside(realRoot, real)) {
    throw coded('OUTSIDE_PROJECT', `${rel} leads to a place outside the project folder, so Iris won't open it.`);
  }
  if (forWrite && fs.lstatSync(abs).isSymbolicLink()) {
    throw coded('LINKED_FILE', `${rel} is a link to another file. Iris only saves into real files.`);
  }
  const stat = fs.statSync(real);
  if (!stat.isFile()) throw coded('NOT_A_FILE', `${rel} is not a file.`);
  return { abs, real, size: stat.size };
}

/**
 * @param {unknown} n
 * @param {string} name  for the message
 * @returns {number} a line number from 1 to LIMITS.maxLine
 */
function cleanLine(n, name) {
  if (!Number.isSafeInteger(n) || n < 1 || n > LIMITS.maxLine) throw inputError(`${name} must be a line number (1 or more).`);
  return n;
}

/**
 * @param {unknown} sha
 * @returns {string} a lower-case hex sha256
 */
function cleanSha(sha) {
  if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/i.test(sha)) throw inputError('expectedSha256 must be the file\'s sha256 from the scan.');
  return sha.toLowerCase();
}

/**
 * @param {unknown} ids
 * @returns {Set<string>|null} the requested call ids, or null for every call
 */
function cleanCallIds(ids) {
  if (ids === undefined || ids === null) return null;
  if (!Array.isArray(ids) || ids.length > LIMITS.callIds) throw inputError('callIds must be a list of prompt ids.');
  const set = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || id.length === 0 || id.length > LIMITS.callIdChars) throw inputError('callIds must be a list of prompt ids.');
    set.add(id);
  }
  return set;
}

// ------------------------------------------------------------------------------------------------
// readSource

/**
 * Reads lines startLine..endLine (1-based, inclusive; clamped to the file) of a file. Lines break
 * at LF, CRLF and a lone CR, as editors show them (the same rule as core/model.js). Besides the
 * SPEC fields it returns, for each line, the UTF-8 byte offsets where its text starts and ends
 * (a BOM counts, as in every SourceRef), so the page can place byte ranges exactly.
 * @param {string} file  absolute path
 * @param {number} startLine
 * @param {number} endLine
 * @returns {{ lines: string[], startLine: number, endLine: number, totalLines: number, lineStarts: number[],
 *             lineEnds: number[], sha256: string, size: number, bom: boolean, invalidUtf8: boolean }}
 */
function readSourceLines(file, startLine, endLine) {
  const bytes = fs.readFileSync(file);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  let invalidUtf8 = false;
  try {
    new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    invalidUtf8 = true; // shown with U+FFFD; the scanner reports such a file and allows no edits in it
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
    // UTF-8 never uses the bytes 0x0A or 0x0D inside a character, so slicing here is safe.
    if (line >= startLine && line <= endLine) {
      lines.push(decoder.decode(bytes.subarray(pos, end)));
      lineStarts.push(pos);
      lineEnds.push(end);
    }
    if (end >= bytes.length) break;
    pos = bytes[end] === 0x0d && bytes[end + 1] === 0x0a ? end + 2 : end + 1;
    line++;
  }
  return {
    lines, startLine, endLine: startLine + lines.length - 1, totalLines: line,
    lineStarts, lineEnds, sha256, size: bytes.length, bom, invalidUtf8,
  };
}

// ------------------------------------------------------------------------------------------------
// The scanned text a save may change

/**
 * The identity of a text segment's source: file, byte range and literal details. Two segments
 * of the same literal read with different transforms (dedent in one call, none in another) are
 * different sources.
 * @param {object} source
 * @returns {string}
 */
function sourceKeyOf(source) {
  const lit = isPlainObject(source.literal) ? source.literal : null;
  return JSON.stringify([
    normalizeInventoryPath(source.file), source.start, source.end,
    lit ? [lit.lang, lit.kind, lit.prefix, lit.quote, lit.contentStart, lit.contentEnd,
      Array.isArray(lit.transforms) ? lit.transforms : null, lit.newline] : null,
  ]);
}

const sourceIndexes = new WeakMap();

/**
 * Every text segment of an inventory, by sourceKeyOf(). When one source appears in several
 * prompts with a different value or editability, the strictest reading wins: not editable.
 * @param {object} inventory
 * @returns {Map<string, { source: object, value: string, editable: boolean, reason?: string }>}
 */
function buildSourceIndex(inventory) {
  let index = sourceIndexes.get(inventory);
  if (index) return index;
  index = new Map();
  for (const call of [...(Array.isArray(inventory.calls) ? inventory.calls : []), ...(inventory.templates || [])]) {
    const discovery = call.analysis && call.analysis.discovery;
    if (discovery && (discovery.sourceChecked !== true || discovery.confidence !== 'likely')) continue;
    const parts = call && call.prompt && Array.isArray(call.prompt.parts) ? call.prompt.parts : [];
    for (const part of parts) {
      for (const seg of part && Array.isArray(part.segments) ? part.segments : []) {
        if (!seg || seg.type !== 'text' || typeof seg.value !== 'string' || !isPlainObject(seg.source)) continue;
        const src = seg.source;
        if (typeof src.file !== 'string' || !isOffset(src.start) || !isOffset(src.end) || src.end < src.start) continue;
        const key = sourceKeyOf(src);
        const editable = seg.editable === true;
        const reason = typeof seg.readonlyReason === 'string' ? seg.readonlyReason : undefined;
        const prior = index.get(key);
        if (!prior) {
          index.set(key, { source: src, value: seg.value, editable, reason });
        } else if (prior.editable && (!editable || prior.value !== seg.value)) {
          index.set(key, {
            ...prior, editable: false,
            reason: reason || prior.reason || "This text is read in more than one way, so it can't be edited here.",
          });
        }
      }
    }
  }
  sourceIndexes.set(inventory, index);
  return index;
}

/**
 * @param {object} source
 * @returns {[number, number]} the bytes an edit of this source replaces
 */
function contentRange(source) {
  const lit = source.literal;
  if (isPlainObject(lit) && isOffset(lit.contentStart) && isOffset(lit.contentEnd)) return [lit.contentStart, lit.contentEnd];
  return [source.start, source.end];
}

/**
 * Checks the page's edits against the last scan and returns them with the scan's own copy of
 * each source (the page's copy is only used to find it). Unchanged text is dropped, the same
 * change sent twice counts once, and two different changes to one place, or overlapping
 * places, are refused.
 * @param {object} inventory  the last scan of this project
 * @param {string} rel        from cleanRelativePath()
 * @param {unknown} edits     [{ source, newValue }]
 * @returns {Array<{ source: object, newValue: string }>}
 */
function trustedEdits(inventory, rel, edits) {
  if (!Array.isArray(edits) || edits.length === 0) throw inputError('There is nothing to save.');
  if (edits.length > LIMITS.edits) throw inputError('Too many changes at once. Save fewer at a time.');
  const index = buildSourceIndex(inventory);
  const chosen = new Map();
  for (const edit of edits) {
    if (!isPlainObject(edit) || !isPlainObject(edit.source)) throw inputError('Each change needs the source it came from and its new text.');
    const { source, newValue } = edit;
    if (typeof newValue !== 'string') throw inputError('The new text must be text.');
    if (newValue.length > LIMITS.valueChars) throw inputError('The new text is too long.');
    if (!newValue.isWellFormed()) throw inputError('The new text contains a broken character. Type it again.');
    if (typeof source.file !== 'string' || normalizeInventoryPath(source.file) !== rel) throw inputError('A change points at a different file.');
    if (!isOffset(source.start) || !isOffset(source.end) || source.end < source.start) throw inputError('A change has an invalid place in the file.');
    const key = sourceKeyOf(source);
    const known = index.get(key);
    if (!known) throw coded('UNKNOWN_SOURCE', 'That text is not where the last scan found it. Scan again, then edit.');
    if (!known.editable) throw coded('NOT_EDITABLE', known.reason || "This text can't be edited here.");
    const prior = chosen.get(key);
    if (prior) {
      if (prior.newValue !== newValue) throw inputError('Two changes give the same text different new values.');
      continue;
    }
    chosen.set(key, { source: known.source, newValue, oldValue: known.value });
  }
  const changed = [...chosen.values()].filter((e) => e.newValue !== e.oldValue);
  const ranges = changed.map((e) => contentRange(e.source)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) throw inputError('Two changes overlap in the file. Save them one at a time.');
  }
  return changed.map(({ source, newValue }) => ({ source, newValue }));
}

/**
 * The scan-time sha256 of a text file the code reads whole: its inventory.textFiles entry (made
 * by scan-host.js after each scan), or null when the scan has none.
 * @param {object} inventory
 * @param {string} rel  from cleanRelativePath()
 * @returns {string|null}
 */
function textFileHash(inventory, rel) {
  const list = Array.isArray(inventory.textFiles) ? inventory.textFiles : [];
  const entry = list.find((f) => isPlainObject(f) && typeof f.path === 'string' && normalizeInventoryPath(f.path) === rel);
  return entry && typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(entry.sha256) ? entry.sha256.toLowerCase() : null;
}

/**
 * A save must start from the bytes the scan read: the page's expectedSha256 has to match the
 * scan's hash of the file. A source file's hash is in inventory.files. A text file the code reads
 * whole (literal.kind 'file') is not listed there; scan-host.js lists its scan-time hash in
 * inventory.textFiles, and an edit of such a text needs that hash: without it the save could not
 * tell whether the file changed after the scan, and would write over that change.
 * @param {object} inventory
 * @param {string} rel
 * @param {string} sha
 * @param {Array<{ source: object }>} [edits]  the scan's own sources of the edits (trustedEdits)
 */
function checkScannedHash(inventory, rel, sha, edits = []) {
  const files = Array.isArray(inventory.files) ? inventory.files : [];
  const entry = files.find((f) => f && typeof f.path === 'string' && normalizeInventoryPath(f.path) === rel);
  if (entry && typeof entry.sha256 === 'string' && entry.sha256.toLowerCase() !== sha) {
    throw coded('FILE_CHANGED', 'The file changed since the scan; scan again.');
  }
  if (!edits.some(({ source }) => isPlainObject(source.literal) && source.literal.kind === 'file')) return;
  const scanned = textFileHash(inventory, rel);
  if (!scanned) throw coded('STALE', `The scan has no fingerprint of ${rel}, so the save can't be checked against it. Scan again.`);
  if (scanned !== sha) throw coded('FILE_CHANGED', 'The file changed since the scan; scan again.');
}

// ------------------------------------------------------------------------------------------------
// Verification results

/**
 * Recounts the verification numbers in inventory.stats. 'pending' and 'error' count as unchecked.
 * @param {object} inventory
 */
function refreshStats(inventory) {
  let verified = 0;
  let mismatch = 0;
  for (const call of inventory.calls) {
    const state = call && call.verification && call.verification.state;
    if (state === 'verified') verified++;
    else if (state === 'mismatch') mismatch++;
  }
  inventory.stats = {
    ...(isPlainObject(inventory.stats) ? inventory.stats : {}),
    verified, mismatch, unchecked: inventory.calls.length - verified - mismatch, issues: inventory.issues.length,
  };
}

/**
 * What one check covers. core/verify.js reads whole files: given callIds it checks every call in
 * the files that hold them, otherwise every AI file. It gets the whole inventory (it needs every
 * file's scan hash), without earlier reader findings, which are not the scanner's and which the
 * check replaces.
 * @param {object} inventory
 * @param {Set<string>|null} wanted  call ids, or null for the whole project
 * @returns {{ files: Set<string>|null, callIds: string[]|null, inventory: object }}
 *   files: the files whose results are taken (null: all); callIds: the known ids asked for
 */
function verifyScope(inventory, wanted) {
  const job = { ...inventory, issues: inventory.issues.filter((i) => !READER_ISSUES.has(i && i.kind)) };
  if (!wanted) return { files: null, callIds: null, inventory: job };
  const known = inventory.calls.filter((c) => wanted.has(c.id));
  return { files: new Set(known.map((c) => c.file)), callIds: known.map((c) => c.id), inventory: job };
}

/**
 * @param {object} issue
 * @returns {string}
 */
function issueKey(issue) {
  return JSON.stringify([issue.kind, issue.file, issue.line, issue.message, issue.callId || '']);
}

/**
 * Puts a check's results into the stored inventory: each returned call's verification, and the
 * reader findings of the files Claude read in this check, which replace the earlier ones there.
 * When the result lists its files (core/verify.js does), only those it 'checked' or took from the
 * 'cached' readings count as read; a file it stopped before, or could not read, keeps its earlier
 * findings. Works whether the verifier returns a whole inventory or only { calls, issues }.
 * @param {object} inventory  the stored inventory, changed in place
 * @param {{ files: Set<string>|null }} scope
 * @param {unknown} out  verifyInventory's result
 * @returns {{ changed: object[], added: object[] }} the calls whose verification was set, and
 *   the issues this check added (the "issues" of window.rc.verify's reply)
 */
function mergeVerification(inventory, scope, out) {
  if (!isPlainObject(out) || !Array.isArray(out.calls)) throw coded('BAD_RESULT', 'Checking with Claude finished without results.');
  const inScope = (file) => !scope.files || scope.files.has(file);
  const readFiles = Array.isArray(out.files)
    ? new Set(out.files.filter((f) => isPlainObject(f) && (f.state === 'checked' || f.state === 'cached')).map((f) => f.file))
    : null;
  const wasRead = (file) => inScope(file) && (!readFiles || readFiles.has(file));
  const byId = new Map(inventory.calls.map((c) => [c.id, c]));
  const changed = [];
  for (const result of out.calls) {
    if (!isPlainObject(result) || typeof result.id !== 'string' || !isPlainObject(result.verification)) continue;
    const call = byId.get(result.id);
    if (!call || !inScope(call.file)) continue;
    call.verification = result.verification;
    changed.push(call);
  }
  const issues = inventory.issues.filter((i) => !(READER_ISSUES.has(i && i.kind) && wasRead(i.file)));
  const seen = new Set(issues.map(issueKey));
  const added = [];
  for (const issue of Array.isArray(out.issues) ? out.issues : []) {
    if (!isPlainObject(issue) || typeof issue.kind !== 'string' || !inScope(issue.file)) continue;
    const key = issueKey(issue);
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(issue);
    added.push(issue);
  }
  // By file, then line (a stable sort keeps the order of ties), so the same check gives the same list.
  const text = (v) => String(v == null ? '' : v);
  const lineOf = (i) => (Number.isFinite(i.line) ? i.line : 0);
  const byPlace = (a, b) => (text(a.file) < text(b.file) ? -1 : text(a.file) > text(b.file) ? 1 : lineOf(a) - lineOf(b));
  issues.sort(byPlace);
  added.sort(byPlace);
  inventory.issues = issues;
  refreshStats(inventory);
  return { changed, added };
}

// ------------------------------------------------------------------------------------------------
// Keeping checks across a save
//
// The rescan after a save has every call 'unchecked' and no reader findings. A file whose check
// can't have changed keeps its results: core/verify.js reads one file per request, and that
// request is built only from the file's bytes, the bytes of every file its calls take text from,
// the scanner's calls in it, the wrapper lines that point into it and its scanner issues. When
// all of those are the same before and after the save, the check would give the same answer, so
// its calls keep their verification and the file keeps its reader findings.

/** Verification states a save carries over (an error or an unfinished check is checked again). */
const CARRIED_STATES = new Set(['verified', 'mismatch']);

/**
 * The scan-time sha256 of every file the inventory knows a hash for: inventory.files, and the
 * text files the code reads whole (inventory.textFiles, listed by scan-host.js).
 * @param {object} inventory
 * @returns {Map<string, string>}
 */
function knownHashes(inventory) {
  const hashes = new Map();
  const lists = [inventory.files, inventory.textFiles].map((l) => (Array.isArray(l) ? l : []));
  for (const f of lists.flat()) {
    if (isPlainObject(f) && typeof f.path === 'string' && typeof f.sha256 === 'string' && !hashes.has(f.path)) hashes.set(f.path, f.sha256);
  }
  return hashes;
}

/**
 * @param {object} call
 * @returns {object[]} every segment of a call's prompt
 */
function segmentsOfCall(call) {
  const parts = call && call.prompt && Array.isArray(call.prompt.parts) ? call.prompt.parts : [];
  return parts.flatMap((part) => (part && Array.isArray(part.segments) ? part.segments.filter(isPlainObject) : []));
}

/**
 * The files one call's check reads: its own file, every file its prompt or model comes from and
 * every file of its wrapper chain.
 * @param {object} call
 * @returns {string[]}
 */
function filesOfCall(call) {
  const files = new Set([call.file]);
  for (const seg of segmentsOfCall(call)) if (isPlainObject(seg.source) && typeof seg.source.file === 'string') files.add(seg.source.file);
  if (call.model && isPlainObject(call.model.source) && typeof call.model.source.file === 'string') files.add(call.model.source.file);
  for (const v of Array.isArray(call.via) ? call.via : []) if (isPlainObject(v) && typeof v.file === 'string') files.add(v.file);
  return [...files];
}

/**
 * A call as the second reader's request sees it: everything but its verification.
 * @param {object} call
 * @returns {object}
 */
function callWithoutVerification(call) {
  const rest = { ...call };
  delete rest.verification;
  return rest;
}

/**
 * For every file a check could cover, a fingerprint of everything its check depends on, or null
 * when some file it reads has no known hash (then nothing in it is carried over).
 * @param {object} inventory
 * @returns {Map<string, string|null>}
 */
function checkFingerprints(inventory) {
  const hashes = knownHashes(inventory);
  const byFile = new Map();
  const add = (file) => {
    if (typeof file === 'string' && !byFile.has(file)) byFile.set(file, { calls: [], via: [], issues: [], deps: new Set([file]) });
    return byFile.get(file);
  };
  for (const f of Array.isArray(inventory.files) ? inventory.files : []) if (f && f.ai === true) add(f.path);
  for (const call of inventory.calls) {
    const entry = add(call.file);
    if (!entry) continue;
    entry.calls.push(callWithoutVerification(call));
    for (const file of filesOfCall(call)) entry.deps.add(file);
    for (const v of Array.isArray(call.via) ? call.via : []) if (isPlainObject(v) && add(v.file)) byFile.get(v.file).via.push([v.line, v.function]);
  }
  for (const issue of inventory.issues) {
    if (!isPlainObject(issue) || READER_ISSUES.has(issue.kind)) continue;
    const entry = add(issue.file);
    if (entry) entry.issues.push(issue);
  }
  const out = new Map();
  for (const [file, entry] of byFile) {
    const deps = [...entry.deps].sort();
    const shas = deps.map((d) => hashes.get(d));
    out.set(file, shas.some((s) => typeof s !== 'string') ? null : JSON.stringify([deps, shas, entry.calls, entry.via, entry.issues]));
  }
  return out;
}

/**
 * Gives the calls of a fresh scan the verification they had in the previous one, and the
 * previous reader findings, for every file whose check depends on exactly the same things
 * (see checkFingerprints). Changes `next` in place and recounts its stats.
 * @param {object} previous  the inventory before the save, with its checks
 * @param {object} next      the scan after the save
 * @returns {{ calls: number, files: number }} how much was carried over
 */
function carryVerification(previous, next) {
  if (!isInventoryShape(previous) || !isInventoryShape(next)) return { calls: 0, files: 0 };
  const before = checkFingerprints(previous);
  const after = checkFingerprints(next);
  const same = new Set([...after].filter(([file, fp]) => fp !== null && before.get(file) === fp).map(([file]) => file));
  const old = new Map(previous.calls.map((c) => [c.id, c]));
  let calls = 0;
  for (const call of next.calls) {
    const was = same.has(call.file) ? old.get(call.id) : null;
    const v = was && was.verification;
    if (!isPlainObject(v) || !CARRIED_STATES.has(v.state)) continue;
    call.verification = v;
    calls++;
  }
  const carried = previous.issues.filter((i) => isPlainObject(i) && READER_ISSUES.has(i.kind) && same.has(i.file));
  if (carried.length) {
    const text = (v) => String(v == null ? '' : v);
    const lineOf = (i) => (Number.isFinite(i.line) ? i.line : 0);
    next.issues = next.issues.concat(carried)
      .sort((a, b) => (text(a.file) < text(b.file) ? -1 : text(a.file) > text(b.file) ? 1 : lineOf(a) - lineOf(b)));
  }
  refreshStats(next);
  return { calls, files: same.size };
}

/**
 * @param {unknown} value
 * @returns {boolean} whether value has the calls, files and issues lists of an inventory
 */
function isInventoryShape(value) {
  return isPlainObject(value) && Array.isArray(value.calls) && Array.isArray(value.files) && Array.isArray(value.issues);
}

// ------------------------------------------------------------------------------------------------
// Settings file

const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  apiKey: null, // { enc: base64 } from safeStorage; never plain text on disk
  verifyOnScan: null, // null = the default: on when a key is set
  discoveryOnScan: true,
  view: 'list',
  theme: null, // null = Stone; legacy Royal and Nord choices are kept
  zoom: 0.9,
  recentProjects: [], // [{ root, name, lastScan }], newest first
  bounds: null,
  maximized: false,
});

/**
 * @param {unknown} entry
 * @returns {{ root: string, name: string, lastScan: string|null }|null}
 */
function cleanRecent(entry) {
  if (!isPlainObject(entry) || typeof entry.root !== 'string' || !entry.root || entry.root.length > LIMITS.pathChars) return null;
  if (entry.root.includes('\0') || !path.isAbsolute(entry.root)) return null;
  const root = path.resolve(entry.root);
  const lastScan = typeof entry.lastScan === 'string' && entry.lastScan.length <= 64 ? entry.lastScan : null;
  return { root, name: folderName(root), lastScan };
}

/**
 * Settings as read from disk, with anything unexpected replaced by its default.
 * @param {unknown} value
 * @returns {object}
 */
function sanitizeSettings(value) {
  const out = { ...DEFAULT_SETTINGS, recentProjects: [] };
  if (!isPlainObject(value)) return out;
  if (isPlainObject(value.apiKey) && typeof value.apiKey.enc === 'string' && value.apiKey.enc) out.apiKey = { enc: value.apiKey.enc };
  if (typeof value.verifyOnScan === 'boolean') out.verifyOnScan = value.verifyOnScan;
  if (typeof value.discoveryOnScan === 'boolean') out.discoveryOnScan = value.discoveryOnScan;
  if (VIEWS.includes(value.view)) out.view = value.view;
  if (THEMES.includes(value.theme)) out.theme = value.theme;
  if (typeof value.zoom === 'number' && Number.isFinite(value.zoom) && value.zoom >= 0.7 && value.zoom <= 1.3) out.zoom = value.zoom;
  if (Array.isArray(value.recentProjects)) {
    const seen = new Set();
    for (const raw of value.recentProjects) {
      const entry = cleanRecent(raw);
      if (!entry || seen.has(rootKey(entry.root))) continue;
      seen.add(rootKey(entry.root));
      out.recentProjects.push(entry);
      if (out.recentProjects.length >= LIMITS.recent) break;
    }
  }
  const b = value.bounds;
  if (isPlainObject(b) && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width >= 200 && b.height >= 200) {
    out.bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
  }
  out.maximized = value.maximized === true;
  return out;
}

/**
 * Blocks the thread briefly (for rename retries).
 * @param {number} ms
 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Writes JSON crash-safely: a new temporary file next to the target is written and flushed,
 * then renamed over it (retried while antivirus or indexers hold the file on Windows). The
 * temporary file is removed on any failure.
 * @param {string} file
 * @param {unknown} value
 */
function writeJsonAtomic(file, value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  const tmp = `${file}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, file);
        return;
      } catch (err) {
        if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        sleepSync(25 * (attempt + 1));
      }
    }
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
    try { fs.unlinkSync(tmp); } catch { /* never created, or renamed */ }
    throw err;
  }
}

/**
 * Iris was called Recall until 0.2.2. On the first start under the new name, copies what the
 * owner set up there into the new data folder: settings and recent projects, the saved key (and
 * Chromium's "Local State", which holds the key that unlocks it on Windows), and Claude's check
 * cache. Copies only; the old folder is left as it is. Does nothing once the new folder exists.
 * @param {string} oldDir
 * @param {string} newDir
 * @returns {string[]} the names copied
 */
function carryOldData(oldDir, newDir) {
  const copied = [];
  try {
    if (fs.existsSync(newDir) || !fs.statSync(oldDir, { throwIfNoEntry: false })?.isDirectory()) return copied;
    fs.mkdirSync(newDir, { recursive: true });
    for (const name of OLD_DATA_ITEMS) {
      const from = path.join(oldDir, name);
      const st = fs.lstatSync(from, { throwIfNoEntry: false });
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) fs.cpSync(from, path.join(newDir, name), { recursive: true, errorOnExist: false, verbatimSymlinks: true });
      else if (st.isFile()) fs.copyFileSync(from, path.join(newDir, name));
      else continue;
      copied.push(name);
    }
  } catch (err) {
    console.error(`[data] could not copy the old Recall data: ${err.message}`);
  }
  return copied;
}

/**
 * Reads a JSON file, falling back to its .bak copy.
 * @param {string} file
 * @returns {{ value: unknown, from: string|null }}
 */
function readJsonWithFallback(file) {
  for (const candidate of [file, file + '.bak']) {
    try {
      return { value: JSON.parse(fs.readFileSync(candidate, 'utf8')), from: candidate };
    } catch (err) {
      if (err.code !== 'ENOENT') console.error(`[settings] could not read ${candidate}: ${err.message}`);
    }
  }
  return { value: null, from: null };
}

// ------------------------------------------------------------------------------------------------
// The page's requests and links

/**
 * Whether the page may load a URL: nothing from the network (CSP connect-src 'none' covers
 * fetch; this covers everything else too), and files only from the app's own folder, so the
 * page reads the project only through readSource.
 * @param {string} url
 * @param {string} [appDir]
 * @returns {boolean}
 */
function isAllowedRequest(url, appDir = APP_DIR) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (NETWORK_PROTOCOLS.has(parsed.protocol)) return false;
  if (parsed.protocol === 'file:') {
    try {
      return isInside(appDir, fileURLToPath(parsed));
    } catch {
      return false;
    }
  }
  return true; // devtools:, data:, blob: and the like never leave the computer
}

/**
 * @param {unknown} url
 * @returns {boolean} true for an https link, which opens in the owner's browser
 */
function isExternalLink(url) {
  if (typeof url !== 'string' || url.length > 2048) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Saved bounds, if they are still on a screen.
 * @param {{ getAllDisplays: Function }} screen
 * @param {object|null} bounds
 * @returns {object|null}
 */
function visibleBounds(screen, bounds) {
  if (!bounds) return null;
  const onScreen = screen.getAllDisplays().some(({ workArea: a }) =>
    bounds.x < a.x + a.width - 80 && bounds.x + bounds.width > a.x + 80 &&
    bounds.y < a.y + a.height - 40 && bounds.y + 40 > a.y);
  return onScreen ? bounds : null;
}

// ------------------------------------------------------------------------------------------------
// The app

/**
 * Starts the main process. Called once when this file is Electron's entry script. Tests call
 * it with a mocked `electron` and a fake core folder.
 * @param {{ electron?: object, coreDir?: string, graceMs?: number, progressIntervalMs?: number }} [options]
 * @returns {{ ready: Promise<boolean>, host?: CoreHost, internals?: object }}
 */
function start(options = {}) {
  const electron = options.electron || require('electron');
  const { app, BrowserWindow, ipcMain, dialog, safeStorage, session, Menu, screen, shell } = electron;

  // userData first: the single-instance lock and Chromium's profile live there.
  // IRIS_DATA_DIR redirects it for development runs only (never in a packaged app).
  const devDataDir = !app.isPackaged && process.env.IRIS_DATA_DIR ? path.resolve(process.env.IRIS_DATA_DIR) : null;
  const userData = devDataDir || path.join(app.getPath('appData'), APP_NAME);
  if (!devDataDir) carryOldData(path.join(app.getPath('appData'), OLD_APP_NAME), userData);
  app.setName(APP_NAME);
  app.setPath('userData', userData);
  app.enableSandbox();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return { ready: Promise.resolve(false) };
  }

  const settingsFile = path.join(userData, 'settings.json');
  const cacheDir = path.join(userData, 'verify-cache');
  const host = new CoreHost({ coreDir: options.coreDir, graceMs: options.graceMs, progressIntervalMs: options.progressIntervalMs });

  let win = null;
  let settings = sanitizeSettings(null);
  let sessionKey = ''; // a key kept only until the app closes, when the OS can't encrypt it
  let keyCache = null; // { enc, key }: the saved key, decrypted once
  const approved = new Map(); // rootKey → root: folders the owner opened (picker or recents)
  const projects = new Map(); // rootKey → { root, inventory }: the last scan of each open project
  let boundsTimer = null;
  let rendererCrashes = [];
  let quitState = null; // 'waiting' while quitting waits for a save, then 'go'
  let appReady = false;

  // ---- settings

  function loadSettings() {
    const { value, from } = readJsonWithFallback(settingsFile);
    settings = sanitizeSettings(value);
    if (from === settingsFile) {
      try {
        fs.copyFileSync(settingsFile, settingsFile + '.bak'); // the last file that read cleanly
      } catch (err) {
        console.error('[settings] backup failed:', err.message);
      }
    }
    for (const entry of settings.recentProjects) approved.set(rootKey(entry.root), entry.root);
  }

  function saveSettings() {
    try {
      fs.mkdirSync(userData, { recursive: true });
      writeJsonAtomic(settingsFile, settings);
    } catch (err) {
      console.error('[settings] save failed:', err.message);
    }
  }

  function savedKey() {
    const stored = settings.apiKey;
    if (!stored) return { key: '' };
    if (keyCache && keyCache.enc === stored.enc) return { key: keyCache.key };
    if (!safeStorage.isEncryptionAvailable()) return { key: '', problem: "The saved API key can't be unlocked right now." };
    try {
      const key = safeStorage.decryptString(Buffer.from(stored.enc, 'base64'));
      keyCache = { enc: stored.enc, key };
      return { key };
    } catch {
      return { key: '', problem: "The saved API key can't be read on this computer. Add it again in Settings." };
    }
  }

  /** @returns {{ key: string, source: 'session'|'saved'|'env'|null, problem?: string }} */
  function currentKey() {
    if (sessionKey) return { key: sessionKey, source: 'session' };
    const saved = savedKey();
    if (saved.key) return { key: saved.key, source: 'saved' };
    const env = !app.isPackaged && typeof process.env.ANTHROPIC_API_KEY === 'string' ? process.env.ANTHROPIC_API_KEY.trim() : '';
    if (env) return { key: env, source: 'env', problem: saved.problem };
    return { key: '', source: null, problem: saved.problem };
  }

  function publicSettings() {
    const current = currentKey();
    const out = {
      hasKey: Boolean(current.key),
      keySource: current.source,
      verifyOnScan: settings.verifyOnScan === null ? Boolean(current.key) : settings.verifyOnScan,
      discoveryOnScan: settings.discoveryOnScan,
      view: settings.view,
      zoom: settings.zoom,
    };
    if (settings.theme) out.theme = settings.theme;
    if (current.problem) out.keyProblem = current.problem;
    else if (current.source === 'session') out.keyProblem = "This computer can't encrypt the key, so it is kept only until Iris closes.";
    return out;
  }

  function setSettings(patch) {
    if (!isPlainObject(patch)) throw inputError('Settings must be an object.');
    for (const name of Object.keys(patch)) {
      if (!['apiKey', 'verifyOnScan', 'discoveryOnScan', 'view', 'theme', 'zoom'].includes(name)) throw inputError(`Unknown setting "${name}".`);
    }
    let key;
    if ('apiKey' in patch) {
      if (patch.apiKey !== null && typeof patch.apiKey !== 'string') throw inputError('The API key must be text.');
      key = patch.apiKey === null ? '' : patch.apiKey.trim();
      if (key && (key.length > LIMITS.keyChars || !/^[\x21-\x7e]+$/.test(key))) {
        throw inputError("That doesn't look like an API key. Paste it again, without spaces or line breaks.");
      }
    }
    if ('verifyOnScan' in patch && patch.verifyOnScan !== null && typeof patch.verifyOnScan !== 'boolean') {
      throw inputError('"Check every scan with Claude" must be on or off.');
    }
    if ('discoveryOnScan' in patch && typeof patch.discoveryOnScan !== 'boolean') throw inputError('"Use Claude to find prompts" must be on or off.');
    if ('view' in patch && !VIEWS.includes(patch.view)) throw inputError('The view must be "list" or "map".');
    if ('theme' in patch && !THEMES.includes(patch.theme)) throw inputError('Choose Stone, Royal or Nord.');
    if ('zoom' in patch && (typeof patch.zoom !== 'number' || !Number.isFinite(patch.zoom) || patch.zoom < 0.7 || patch.zoom > 1.3)) throw inputError('View size must be between 70% and 130%.');

    if (key !== undefined) {
      if (!key) {
        settings.apiKey = null;
        sessionKey = '';
      } else if (safeStorage.isEncryptionAvailable()) {
        let enc;
        try {
          enc = safeStorage.encryptString(key).toString('base64');
        } catch {
          throw coded('KEY_NOT_SAVED', "The key couldn't be encrypted, so it was not saved.");
        }
        settings.apiKey = { enc };
        keyCache = { enc, key };
        sessionKey = '';
      } else {
        settings.apiKey = null; // never written in plain text
        sessionKey = key;
      }
    }
    if ('verifyOnScan' in patch) settings.verifyOnScan = patch.verifyOnScan;
    if ('discoveryOnScan' in patch) settings.discoveryOnScan = patch.discoveryOnScan;
    if ('view' in patch) settings.view = patch.view;
    if ('theme' in patch) settings.theme = patch.theme;
    if ('zoom' in patch) {
      settings.zoom = patch.zoom;
      if (win && !win.isDestroyed()) win.webContents.setZoomFactor(settings.zoom);
    }
    if ('theme' in patch && !IS_MAC && win && typeof win.setTitleBarOverlay === 'function' && !win.isDestroyed()) win.setTitleBarOverlay(titleBarFor(settings.theme));
    saveSettings();
    return publicSettings();
  }

  // ---- projects

  function checkRoot(root) {
    if (typeof root !== 'string' || !root || root.length > LIMITS.pathChars || root.includes('\0') || !path.isAbsolute(root)) {
      throw inputError('That project folder is not valid.');
    }
    const known = approved.get(rootKey(root));
    if (!known) throw coded('NOT_ALLOWED', 'Open this folder with "Open a project folder" first.');
    if (!isDirectory(known)) throw coded('NOT_FOUND', "That folder can't be found any more.");
    return known;
  }

  function touchRecent(root, lastScan) {
    const key = rootKey(root);
    const old = settings.recentProjects.find((r) => rootKey(r.root) === key);
    const entry = { root, name: folderName(root), lastScan: lastScan !== undefined ? lastScan : (old ? old.lastScan : null) };
    settings.recentProjects = [entry, ...settings.recentProjects.filter((r) => rootKey(r.root) !== key)].slice(0, LIMITS.recent);
    approved.set(key, root);
    saveSettings();
  }

  function rememberInventory(root, inventory) {
    const key = rootKey(root);
    projects.delete(key);
    projects.set(key, { root, inventory });
    while (projects.size > LIMITS.projectsInMemory) projects.delete(projects.keys().next().value);
  }

  function isInventory(value) {
    return isPlainObject(value) && Array.isArray(value.calls) && Array.isArray(value.files) && Array.isArray(value.issues);
  }

  function sendTo(contents, channel, payload) {
    if (contents && !contents.isDestroyed()) contents.send(channel, payload);
  }

  async function openProject() {
    const options = { title: 'Open a project folder', buttonLabel: 'Open', properties: ['openDirectory', 'dontAddToRecent'] };
    const last = settings.recentProjects[0];
    if (last && isDirectory(path.dirname(last.root))) options.defaultPath = path.dirname(last.root);
    const parent = win && !win.isDestroyed() ? win : null;
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    const picked = result && !result.canceled && Array.isArray(result.filePaths) ? result.filePaths[0] : null;
    if (typeof picked !== 'string' || !picked) return { ok: false, canceled: true };
    const resolved = path.resolve(picked);
    if (!isDirectory(resolved)) return { ok: false, code: 'NOT_A_FOLDER', message: 'That is not a folder.' };
    const root = approved.get(rootKey(resolved)) || resolved;
    touchRecent(root);
    return { ok: true, root, name: folderName(root) };
  }

  function recentProjects() {
    return settings.recentProjects.map((r) => ({ root: r.root, name: r.name, lastScan: r.lastScan, missing: !isDirectory(r.root) }));
  }

  async function scan(event, root) {
    const canonical = checkRoot(root);
    const sender = event.sender;
    const knowledge = await require('../research/knowledge').loadHints(path.join(userData, 'prompt-observatory'), { projectRoot: canonical });
    const inventory = await host.scan(canonical, {
      discovery: { enabled: settings.discoveryOnScan, apiKey: settings.discoveryOnScan ? currentKey().key : undefined, cacheDir, concurrency: VERIFY_CONCURRENCY,
        ...(knowledge.hints.length ? { methodHints: knowledge.hints } : {}) },
      onProgress: (p) => sendTo(sender, 'rc:scan-progress', { ...p, root: canonical, job: 'scan' }),
    });
    if (knowledge.warnings.length && inventory && inventory.discovery) {
      inventory.discovery.warnings = [...(inventory.discovery.warnings || []), ...knowledge.warnings];
    }
    if (!isInventory(inventory)) throw coded('BAD_RESULT', 'The scan finished without a list of prompts.');
    rememberInventory(canonical, inventory);
    touchRecent(canonical, typeof inventory.scannedAt === 'string' ? inventory.scannedAt : new Date().toISOString());
    return inventory;
  }

  function readSource(root, file, startLine, endLine) {
    const canonical = checkRoot(root);
    const rel = cleanRelativePath(file);
    const first = cleanLine(startLine, 'startLine');
    const last = cleanLine(endLine, 'endLine');
    if (last < first) throw inputError('endLine must not come before startLine.');
    const target = resolveInProject(canonical, rel);
    if (target.size > LIMITS.readBytes) throw coded('TOO_BIG', `${rel} is too big to show (${(target.size / 1048576).toFixed(1)} MB).`);
    return readSourceLines(target.real, first, last);
  }

  function noKeyReply(inventory, wanted) {
    const calls = wanted ? inventory.calls.filter((c) => wanted.has(c.id)) : inventory.calls;
    for (const call of calls) call.verification = { state: 'unchecked' };
    refreshStats(inventory);
    return {
      calls: calls.map((c) => ({ id: c.id, verification: c.verification })),
      issues: [], stats: inventory.stats, message: NO_KEY_MESSAGE,
    };
  }

  async function verify(event, root, callIds) {
    const canonical = checkRoot(root);
    const wanted = cleanCallIds(callIds);
    const key = rootKey(canonical);
    if (!projects.has(key)) throw coded('NOT_SCANNED', 'Scan this project first.');
    const apiKey = currentKey().key;
    if (!apiKey) return noKeyReply(projects.get(key).inventory, wanted);
    fs.mkdirSync(cacheDir, { recursive: true });
    const sender = event.sender;
    let used = null;
    const out = await host.verify(() => {
      const project = projects.get(key);
      if (!project) throw coded('NOT_SCANNED', 'Scan this project first.');
      const scope = verifyScope(project.inventory, wanted);
      used = { inventory: project.inventory, scope };
      if (scope.callIds && scope.callIds.length === 0) return null; // none of those prompts is in the last scan
      const options = { root: canonical, apiKey, cacheDir, concurrency: VERIFY_CONCURRENCY };
      if (scope.callIds) options.callIds = scope.callIds;
      return { inventory: scope.inventory, options };
    }, {
      onProgress: (p) => sendTo(sender, 'rc:verify-progress', { ...p, root: canonical }),
    });
    const now = projects.get(key);
    if (!used || !now || now.inventory !== used.inventory) {
      throw coded('STALE', 'The project was scanned again while Claude was checking it. Check again.');
    }
    const merged = out === null ? { changed: [], added: [] } : mergeVerification(used.inventory, used.scope, out);
    // issues: what this check found, as core/verify.js returns it; the page merges them as main did.
    const reply = {
      calls: merged.changed.map((c) => ({ id: c.id, verification: scrubMessages(c.verification, apiKey) })),
      issues: merged.added.map((i) => scrubMessages(i, apiKey)), stats: used.inventory.stats,
    };
    if (out && out.aborted === true) reply.aborted = true; // stopped by the owner: what was finished
    if (out && typeof out.message === 'string' && out.message) reply.message = scrubSecret(out.message, apiKey);
    if (out && Array.isArray(out.warnings)) {
      const warnings = out.warnings.filter((w) => typeof w === 'string' && w).map((w) => scrubSecret(w, apiKey));
      if (warnings.length) reply.warnings = warnings;
    }
    if (out && Array.isArray(out.files)) reply.files = out.files.filter(isPlainObject).map((f) => scrubMessages(f, apiKey));
    return reply;
  }

  function scrubMessages(value, apiKey) {
    if (!isPlainObject(value) || typeof value.message !== 'string') return value;
    return { ...value, message: scrubSecret(value.message, apiKey) };
  }

  async function saveEdits(event, root, file, edits, expectedSha256) {
    const canonical = checkRoot(root);
    const rel = cleanRelativePath(file);
    const key = rootKey(canonical);
    const project = projects.get(key);
    if (!project) throw coded('NOT_SCANNED', 'Scan this project before saving.');
    const sha = cleanSha(expectedSha256);
    const edited = trustedEdits(project.inventory, rel, edits);
    checkScannedHash(project.inventory, rel, sha, edited);
    resolveInProject(canonical, rel, { forWrite: true });
    if (edited.length === 0) return { ok: true, sha256: sha, changed: [], inventory: project.inventory, unchanged: true };

    const sender = event.sender;
    let out;
    try {
      const descriptors = project.inventory.calls.map((c) => c.analysis && c.analysis.discoveryDescriptor).filter(Boolean);
      out = await host.save({ root: canonical, file: edited[0].source.file, edits: edited, expectedSha256: sha,
        ...(project.inventory.discovery ? { discoveryDescriptors: descriptors, discoveryCoverage: project.inventory.discovery } : {}) }, {
        onProgress: (p) => sendTo(sender, 'rc:scan-progress', { ...p, root: canonical, job: 'save' }),
      });
    } catch (err) {
      if (err && err.edit) {
        out = { edit: err.edit, rescanError: { code: err.code, message: err.message } }; // the write finished; the rescan didn't
      } else if (err && ['BUSY', 'CORE_MISSING', 'CORE_BROKEN', 'BAD_JOB', 'WORKER_START'].includes(err.code)) {
        throw err; // stopped before anything was written
      } else {
        projects.delete(key);
        throw coded('SAVE_UNKNOWN', 'Saving stopped unexpectedly, so the file may or may not have changed. Scan again to check it.');
      }
    }
    return finishSave(canonical, out, project.inventory);
  }

  /**
   * @param {string} root
   * @param {object} out  the save job's result
   * @param {object} previous  the stored scan the save started from (its checks carry over)
   * @returns {object} the saveEdits reply
   */
  function finishSave(root, out, previous) {
    const key = rootKey(root);
    const edit = out && out.edit;
    if (!edit || edit.ok !== true) {
      // The file changed under us, or the outcome is unknown: the scan's offsets no longer hold.
      if (!edit || edit.unknown || edit.code === 'FILE_CHANGED') projects.delete(key);
      return { ok: false, code: (edit && edit.code) || 'SAVE_FAILED', message: (edit && edit.message) || 'The file was not saved.' };
    }
    if (isInventory(out.inventory)) {
      carryVerification(previous, out.inventory);
      rememberInventory(root, out.inventory);
      touchRecent(root, typeof out.inventory.scannedAt === 'string' ? out.inventory.scannedAt : new Date().toISOString());
      return { ok: true, sha256: edit.sha256, changed: edit.changed, inventory: out.inventory };
    }
    projects.delete(key); // saved, but the stored scan describes the old file
    const why = out.rescanError && out.rescanError.message ? out.rescanError.message : 'The scan after saving did not finish.';
    return { ok: true, sha256: edit.sha256, changed: edit.changed, message: `Saved. ${why} Scan again to see the changes.` };
  }

  // ---- IPC

  function isTrustedSender(event) {
    if (!win || win.isDestroyed() || !event || event.sender !== win.webContents) return false;
    const frame = event.senderFrame;
    return Boolean(frame) && !frame.parent && typeof frame.url === 'string' && frame.url.startsWith('file:');
  }

  function errorReply(err) {
    const secret = currentKey().key;
    if (err && (err.expected || err.name === 'CoreError')) {
      return { ok: false, code: String(err.code || 'FAILED'), message: scrubSecret(err.message, secret) };
    }
    console.error('[rc]', err);
    const detail = err && err.message ? String(err.message).split(/\r?\n/)[0] : String(err);
    return { ok: false, code: 'INTERNAL', message: scrubSecret(`Something went wrong: ${detail}`, secret) };
  }

  /**
   * Registers one channel. Replies are { ok: true, value } | { ok: false, code, message }; a raw
   * channel replies with its own SPEC shape, and with { ok: false, code, message } on errors.
   */
  function handle(channel, fn, { raw = false } = {}) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedSender(event)) return { ok: false, code: 'NOT_ALLOWED', message: 'Not allowed.' };
      try {
        const value = await fn(event, ...args);
        return raw ? value : { ok: true, value };
      } catch (err) {
        return errorReply(err);
      }
    });
  }

  function registerIpc() {
    handle('rc:open-project', () => openProject(), { raw: true });
    handle('rc:recent-projects', () => recentProjects());
    handle('rc:scan', (event, root) => scan(event, root));
    handle('rc:cancel-scan', () => host.cancel());
    handle('rc:verify', (event, root, callIds) => verify(event, root, callIds));
    handle('rc:read-source', (_event, root, file, startLine, endLine) => readSource(root, file, startLine, endLine));
    handle('rc:save-edits', (event, root, file, edits, sha) => saveEdits(event, root, file, edits, sha), { raw: true });
    handle('rc:get-settings', () => publicSettings());
    handle('rc:set-settings', (_event, patch) => setSettings(patch));
  }

  // ---- security

  function secureSession(ses) {
    ses.setPermissionRequestHandler((_contents, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
    ses.setPermissionCheckHandler((_contents, permission) => ALLOWED_PERMISSIONS.has(permission));
    ses.on('will-download', (event) => event.preventDefault()); // nothing is ever downloaded
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      callback({ cancel: !isAllowedRequest(details.url) });
    });
  }

  function lockDown(contents) {
    contents.setWindowOpenHandler(({ url }) => {
      if (isExternalLink(url)) shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
    for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
      contents.on(name, (event) => event.preventDefault());
    }
  }

  // ---- window

  function keepBounds() {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    settings.maximized = win.isMaximized();
    if (!settings.maximized && !win.isMinimized() && !(IS_MAC && win.isFullScreen())) settings.bounds = win.getBounds();
  }

  function rememberBounds() {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      keepBounds();
      saveSettings();
    }, 400);
  }

  function showContextMenu(params) {
    const template = [];
    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        template.push({ label: suggestion, click: () => win && win.webContents.replaceMisspelling(suggestion) });
      }
      template.push({
        label: 'Add to dictionary',
        click: () => win && win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      template.push({ type: 'separator' });
    }
    if (params.isEditable) {
      template.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' });
    } else if (params.selectionText) {
      template.push({ role: 'copy' });
    }
    if (template.length && win) Menu.buildFromTemplate(template).popup({ window: win });
  }

  function onRendererGone(details) {
    if (!win || win.isDestroyed() || (details && details.reason === 'clean-exit')) return;
    console.error('[rc] the page stopped:', details && details.reason);
    const now = Date.now();
    rendererCrashes = rendererCrashes.filter((t) => now - t < 60000);
    if (rendererCrashes.length >= 3) return; // crashing again and again: leave it, don't loop
    rendererCrashes.push(now);
    win.webContents.reload();
  }

  function createWindow() {
    const bounds = visibleBounds(screen, settings.bounds);
    win = new BrowserWindow({
      width: bounds ? bounds.width : 1280,
      height: bounds ? bounds.height : 820,
      x: bounds ? bounds.x : undefined,
      y: bounds ? bounds.y : undefined,
      minWidth: 640,
      minHeight: 420,
      show: false,
      title: APP_NAME,
      icon: fs.existsSync(ICON) ? ICON : undefined,
      backgroundColor: titleBarFor(settings.theme).color,
      titleBarStyle: 'hidden',
      titleBarOverlay: IS_MAC ? true : titleBarFor(settings.theme),
      ...(IS_MAC ? { trafficLightPosition: { x: 16, y: 16 } } : {}),
      webPreferences: {
        preload: PRELOAD,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        webviewTag: false,
        navigateOnDragDrop: false,
        spellcheck: true,
        devTools: !app.isPackaged,
      },
    });
    const w = win;
    w.webContents.setZoomFactor(settings.zoom);
    w.webContents.on('did-finish-load', () => { if (!w.isDestroyed()) w.webContents.setZoomFactor(settings.zoom); });
    if (settings.maximized) w.maximize();
    w.once('ready-to-show', () => { if (!w.isDestroyed()) w.show(); });
    w.on('resize', rememberBounds);
    w.on('move', rememberBounds);
    w.on('close', () => {
      keepBounds();
      saveSettings();
    });
    w.on('session-end', () => { // Windows signs out or shuts down
      keepBounds();
      saveSettings();
    });
    w.on('closed', () => {
      if (win === w) win = null;
    });
    w.webContents.on('context-menu', (_event, params) => showContextMenu(params));
    w.webContents.on('render-process-gone', (_event, details) => onRendererGone(details));
    w.webContents.on('before-input-event', (event, input) => {
      if (app.isPackaged || input.type !== 'keyDown') return;
      const key = String(input.key || '').toLowerCase();
      const devtools = input.key === 'F12' || (input.control && input.shift && key === 'i') || (IS_MAC && input.meta && input.alt && input.code === 'KeyI');
      if (devtools) {
        w.webContents.toggleDevTools();
        event.preventDefault();
      }
    });
    Promise.resolve(w.loadFile(INDEX_HTML)).catch((err) => console.error('[rc] the page could not load:', err && err.message));
  }

  function focusWindow() {
    if (!appReady) return; // a second launch during start-up: the window is on its way
    if (!win || win.isDestroyed()) {
      createWindow();
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  // ---- lifecycle

  function onBeforeQuit(event) {
    if (quitState === 'go' || !host.isWriting()) {
      host.cancel();
      return;
    }
    event.preventDefault(); // a file is being saved: quit once the write is over
    if (quitState) return;
    quitState = 'waiting';
    let timer = null;
    const giveUp = new Promise((resolve) => { timer = setTimeout(resolve, QUIT_WAIT_MS); });
    Promise.race([host.whenWritten(), giveUp]).then(() => {
      clearTimeout(timer);
      quitState = 'go';
      app.quit();
    });
  }

  app.on('second-instance', focusWindow);
  app.on('web-contents-created', (_event, contents) => lockDown(contents));
  app.on('before-quit', onBeforeQuit);
  app.on('window-all-closed', () => {
    if (!IS_MAC) app.quit();
  });
  app.on('activate', () => {
    if (appReady && !win) createWindow();
  });

  const ready = Promise.resolve(app.whenReady()).then(() => {
    appReady = true;
    if (IS_WIN) app.setAppUserModelId(APP_ID);
    loadSettings();
    secureSession(session.defaultSession);
    Menu.setApplicationMenu(IS_MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    registerIpc();
    createWindow();
    return true;
  });

  return {
    ready,
    host,
    internals: {
      userData, settingsFile, cacheDir,
      getWindow: () => win,
      getSettings: () => settings,
      projects,
    },
  };
}

// Start only as Electron's entry script. A packaged app loads it with a parent module, so check
// require.main (true there and under `electron .`); a test or harness that requires this file isn't main.
if (process.type === 'browser' && require.main === module) start();

module.exports = {
  start,
  APP_NAME,
  APP_ID,
  NO_KEY_MESSAGE,
  _test: {
    cleanRelativePath, resolveInProject, isInside, readSourceLines, cleanSha, cleanLine, cleanCallIds,
    sourceKeyOf, buildSourceIndex, trustedEdits, checkScannedHash, refreshStats, verifyScope, mergeVerification,
    checkFingerprints, carryVerification, textFileHash,
    sanitizeSettings, writeJsonAtomic, readJsonWithFallback, carryOldData, OLD_DATA_ITEMS, isAllowedRequest, isExternalLink, scrubSecret,
    visibleBounds, normalizeInventoryPath, LIMITS, TITLE_BAR,
  },
};
