'use strict';

/**
 * In-place editing (SPEC.md section 7):
 *
 *   applyEdits(root, file, edits, { expectedSha256 })
 *     -> { ok: true, sha256, changed: [{ start, end }] } | { ok: false, code, message }
 *
 * A save writes each new runtime text into the string literal (or literal chunk) it came from, or
 * into the whole text file the code reads, and changes nothing else:
 *
 *   1. The file's bytes must still hash to expectedSha256, else FILE_CHANGED.
 *   2. Each new value is encoded for its literal by the language helpers (src/core/python and
 *      src/core/js). They refuse what the literal cannot hold exactly: CANNOT_ENCODE.
 *   3. The new contents are spliced into the byte buffer, from the highest offset down.
 *   4. Before anything is written:
 *      - every byte outside the edited content ranges must be unchanged;
 *      - the new text is parsed again: the parser's error count must not grow, and each edited
 *        literal must still be the same kind of literal, with its quotes where they were, and
 *        decode (with its transforms) to exactly its new value;
 *      - the project is read again by the analyzers, once as it is on disk and once with the new
 *        bytes. Every edited text must read back as its new value and stay editable, and every
 *        other prompt text must read as before. This catches what one literal alone can't show:
 *        several edits under one transform (dedent, strip, .format...), one literal read twice,
 *        and a shared literal that another prompt reshapes.
 *      A failure is VERIFY_FAILED (STALE when the scan no longer describes the files), and
 *      nothing is written.
 *   5. The write is atomic: a temporary file .<name>.rc-tmp-<random> in the same folder, with
 *      the file's mode, is renamed over the original. It never outlives the call.
 *
 * Every refusal is a { ok: false, code, message } result, and the file is then exactly as it was.
 * applyEdits throws only for an unexpected failure during the write itself (outcome unknown).
 * No git commands, and no other file is created or changed.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const model = require('./model');
const files = require('./files');
const catalog = require('./catalog');

/** Result codes. FILE_CHANGED, CANNOT_ENCODE and VERIFY_FAILED are SPEC 7's; the others are plain extras. */
const CODES = Object.freeze({
  FILE_CHANGED: 'FILE_CHANGED',
  CANNOT_ENCODE: 'CANNOT_ENCODE',
  VERIFY_FAILED: 'VERIFY_FAILED',
  STALE: 'STALE',
  NOT_EDITABLE: 'NOT_EDITABLE',
  INVALID_INPUT: 'INVALID_INPUT',
  READ_ONLY: 'READ_ONLY',
  WRITE_FAILED: 'WRITE_FAILED',
});

const ANALYZERS = Object.freeze({
  python: Object.freeze({ key: 'python', label: 'Python', languages: ['python'], module: './python', fn: 'analyzePython' }),
  javascript: Object.freeze({
    key: 'javascript', label: 'JavaScript and TypeScript', languages: ['javascript', 'typescript'], module: './js', fn: 'analyzeJs',
  }),
});
const ANALYZER_OF_LANG = Object.freeze({ python: 'python', js: 'javascript' });
const HELPER_OF_LANGUAGE = Object.freeze({ python: 'python', javascript: 'js', typescript: 'js' });

const TEMP_TRIES = 4;
const RENAME_RETRIES = 6;
const RENAME_DELAY_MS = 40;
const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SHOW_CHARS = 48;
const STALE_TEXT = 'This text is not where the scan found it. Scan again, then save';
const STALE_READING = 'The prompt this text belongs to reads differently now than in the scan, so a file it uses may have changed. '
  + 'Scan again, then save';

/** The file-system calls the editor makes. Tests replace some of them (options.io). */
const DEFAULT_IO = Object.freeze({
  readFileSync: fs.readFileSync,
  openSync: fs.openSync,
  writeSync: fs.writeSync,
  fsyncSync: fs.fsyncSync,
  closeSync: fs.closeSync,
  renameSync: fs.renameSync,
  unlinkSync: fs.unlinkSync,
  fchmodSync: fs.fchmodSync,
  statSync: fs.statSync,
  lstatSync: fs.lstatSync,
  realpathSync: fs.realpathSync,
  accessSync: fs.accessSync,
});

/**
 * @typedef {{ ok: true, sha256: string, changed: Array<{start: number, end: number}> }
 *   | { ok: false, code: string, message: string }} EditResult
 * changed: the new byte range of every content that changed, in the new file, in file order.
 */

/** A refusal: becomes { ok: false, code, message }. */
class EditRefusal extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'EditRefusal';
    this.code = code;
  }
}

/**
 * @param {string} code
 * @param {string} message
 * @returns {never}
 */
function refuse(code, message) {
  throw new EditRefusal(code, message);
}

// ---------------------------------------------------------------------------------------------
// The save

/**
 * Writes edited prompt text into its source file, changing only the bytes inside the affected
 * literal contents (SPEC section 7). Nothing is written unless every check passes.
 * @param {string} root  the project folder
 * @param {string} file  the project-relative path of the file to change, as the inventory spells it
 * @param {Array<{source: object, newValue: string}>} edits  each a SourceRef from the scan and its new runtime text
 * @param {{ expectedSha256: string, catalog?: object, analyzers?: object, helpers?: object, io?: object }} [options]
 *   expectedSha256: the scan's sha256 of the file's bytes (required).
 *   For tests: catalog replaces core/catalog.js (use the scan's), analyzers replaces the language
 *   analyzers ({ python, javascript }, null = missing), helpers the literal helpers ({ python, js }),
 *   io some file-system calls.
 * @returns {Promise<EditResult>}
 */
async function applyEdits(root, file, edits, options = {}) {
  const state = { writing: false };
  try {
    return await runEdits(root, file, edits, options, state);
  } catch (err) {
    if (err instanceof EditRefusal) return { ok: false, code: err.code, message: err.message };
    if (state.writing) throw err; // the outcome on disk is unknown: the caller says so
    return { ok: false, code: CODES.VERIFY_FAILED, message: `an internal check stopped with an error (${firstLine(err)})` };
  }
}

/**
 * The steps of a save; refusals are thrown as EditRefusal.
 * @param {unknown} root
 * @param {unknown} file
 * @param {unknown} edits
 * @param {unknown} options
 * @param {{writing: boolean}} state
 * @returns {Promise<EditResult>}
 */
async function runEdits(root, file, edits, options, state) {
  const opts = readOptions(options);
  const target = resolveTarget(root, file, opts.io);
  const original = readOriginal(target, opts);
  const helpers = makeHelpers(opts.helpers);
  const plan = planEdits(target, original, edits, helpers);
  if (!plan.groups.some((g) => g.changed)) return { ok: true, sha256: original.sha256, changed: [] };
  checkWritable(target, opts.io);
  const next = spliceGroups(original.bytes, plan.groups);
  const decoded = checkNewBytes(target, original, next);
  await checkLiterals({ target, original, next, decoded, plan, helpers });
  await checkByRereading({ target, original, next, plan, opts });
  const sha256 = model.sha256(next.bytes);
  state.writing = true;
  await writeAtomically(target, next.bytes, original.sha256, opts.io);
  return { ok: true, sha256, changed: next.changes.map((c) => ({ start: c.newStart, end: c.newEnd })) };
}

/**
 * @param {unknown} options
 * @returns {{expectedSha256: string, catalog?: object, analyzers?: object, helpers: object, io: object}}
 */
function readOptions(options) {
  const o = options && typeof options === 'object' ? options : {};
  const sha = typeof o.expectedSha256 === 'string' ? o.expectedSha256.trim().toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(sha)) {
    refuse(CODES.INVALID_INPUT, "The scan's fingerprint of the file (its sha256) is missing, so the save can't be checked.");
  }
  return {
    expectedSha256: sha,
    catalog: o.catalog && typeof o.catalog === 'object' ? o.catalog : undefined,
    analyzers: o.analyzers && typeof o.analyzers === 'object' ? o.analyzers : undefined,
    discoveryDescriptors: Array.isArray(o.discoveryDescriptors) ? o.discoveryDescriptors : [],
    helpers: o.helpers && typeof o.helpers === 'object' ? o.helpers : {},
    io: { ...DEFAULT_IO, ...(o.io && typeof o.io === 'object' ? o.io : {}) },
  };
}

// ---------------------------------------------------------------------------------------------
// The file

/**
 * Finds the file inside the project: its real path (links followed, still inside the project),
 * a regular file with one name on disk, and not itself a link.
 * @param {unknown} root
 * @param {unknown} file
 * @param {object} io
 * @returns {{root: string, rel: string, real: string, mode: number, language: string|null}}
 */
function resolveTarget(root, file, io) {
  if (typeof root !== 'string' || root.trim() === '') refuse(CODES.INVALID_INPUT, 'The project folder is missing.');
  if (typeof file !== 'string' || file.trim() === '') refuse(CODES.INVALID_INPUT, 'The file to save is missing.');
  const absRoot = path.resolve(root);
  const realRoot = realFolder(absRoot, io);
  const rel = files.normalizeRel(absRoot, file);
  if (!rel) refuse(CODES.INVALID_INPUT, `${file} is outside the project folder.`);
  const abs = path.join(absRoot, rel);
  const link = statOrNull(io.lstatSync, abs, rel);
  if (!link) refuse(CODES.FILE_CHANGED, `${rel} is not there any more. Scan again.`);
  if (link.isSymbolicLink()) refuse(CODES.INVALID_INPUT, `${rel} is a link. Saving would replace the link with a copy, so it was not changed.`);
  let real;
  try {
    real = io.realpathSync(abs);
  } catch (err) {
    refuse(CODES.INVALID_INPUT, `${rel} could not be opened (${(err && err.code) || firstLine(err)}).`);
  }
  if (!files.isInside(realRoot, real)) refuse(CODES.INVALID_INPUT, `${rel} leads outside the project folder.`);
  const st = statOrNull(io.statSync, real, rel);
  if (!st) refuse(CODES.FILE_CHANGED, `${rel} is not there any more. Scan again.`);
  if (!st.isFile()) refuse(CODES.INVALID_INPUT, `${rel} is not a file.`);
  if (st.nlink > 1) {
    refuse(CODES.INVALID_INPUT, `${rel} has more than one name on disk (a hard link). Saving would split them, so it was not changed.`);
  }
  return { root: absRoot, rel, real, mode: st.mode, language: files.languageOf(rel) };
}

/**
 * @param {string} absRoot
 * @param {object} io
 * @returns {string} the folder's real path
 */
function realFolder(absRoot, io) {
  let real;
  try {
    real = io.realpathSync(absRoot);
  } catch {
    refuse(CODES.INVALID_INPUT, `The project folder ${absRoot} does not exist.`);
  }
  const st = statOrNull(io.statSync, real, absRoot);
  if (!st || !st.isDirectory()) refuse(CODES.INVALID_INPUT, `${absRoot} is not a folder.`);
  return real;
}

/**
 * @param {Function} statFn  io.statSync or io.lstatSync
 * @param {string} p
 * @param {string} name  for the message
 * @returns {fs.Stats|null} null when the path does not exist
 */
function statOrNull(statFn, p, name) {
  try {
    return statFn(p);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    return refuse(CODES.INVALID_INPUT, `${name} could not be opened (${(err && err.code) || firstLine(err)}).`);
  }
}

/**
 * Reads the file and checks it is the one the scan read (step 1).
 * @param {{rel: string, real: string}} target
 * @param {{expectedSha256: string, io: object}} opts
 * @returns {{bytes: Buffer, sha256: string, text: string, bom: boolean, bomBytes: number}}
 */
function readOriginal(target, opts) {
  let bytes;
  try {
    bytes = opts.io.readFileSync(target.real);
  } catch (err) {
    if (err && err.code === 'ENOENT') refuse(CODES.FILE_CHANGED, `${target.rel} is not there any more. Scan again.`);
    refuse(CODES.INVALID_INPUT, `${target.rel} could not be read (${(err && err.code) || firstLine(err)}).`);
  }
  const sha256 = model.sha256(bytes);
  if (sha256 !== opts.expectedSha256) refuse(CODES.FILE_CHANGED, 'The file changed since the scan; scan again.');
  let decoded;
  try {
    decoded = files.decodeUtf8(bytes);
  } catch {
    refuse(CODES.INVALID_INPUT, `${target.rel} is not UTF-8 text, so Iris can't edit it.`);
  }
  return { bytes, sha256, text: decoded.text, bom: decoded.bom, bomBytes: decoded.bom ? 3 : 0 };
}

/**
 * Refuses a read-only file: the owner (or a tool) protected it, and the rename would not respect that.
 * @param {{rel: string, real: string}} target
 * @param {object} io
 */
function checkWritable(target, io) {
  try {
    io.accessSync(target.real, fs.constants.W_OK);
  } catch {
    refuse(CODES.READ_ONLY, `${target.rel} is read-only. Make it writable, then save again.`);
  }
}

// ---------------------------------------------------------------------------------------------
// Language helpers (src/core/python and src/core/js), behind one shape

/**
 * Lazily loads the literal helpers of each language (so a Python-only save never loads
 * TypeScript), with replacements from options.helpers.
 * @param {object} overrides  { python?: module, js?: module }
 * @returns {{get: (lang: string) => object}}
 */
function makeHelpers(overrides) {
  const cache = new Map();
  return {
    get(lang) {
      if (!cache.has(lang)) cache.set(lang, loadHelper(lang, overrides));
      return cache.get(lang);
    },
  };
}

const HELPER_FUNCTIONS = Object.freeze({
  python: ['decodeLiteral', 'encodeContent', 'parsePython', 'countPythonErrors', 'findLiteralAt', 'literalValue'],
  js: ['decodeLiteral', 'encodeContent', 'parseJs', 'countJsErrors', 'findLiteralAt', 'literalValue'],
});

/**
 * @param {string} lang  'python' | 'js'
 * @param {object} overrides
 * @returns {object} the adapter
 */
function loadHelper(lang, overrides) {
  const label = lang === 'python' ? 'Python' : 'JavaScript';
  const mod = overrides[lang] || require(lang === 'python' ? './python' : './js');
  const missing = HELPER_FUNCTIONS[lang].filter((name) => !mod || typeof mod[name] !== 'function');
  if (missing.length) refuse(CODES.VERIFY_FAILED, `the ${label} literal helpers are missing (${missing.join(', ')}), so the change can't be checked`);
  return lang === 'python' ? pythonAdapter(mod) : jsAdapter(mod);
}

/**
 * @param {{ok?: boolean, reason?: string, message?: string}} r
 * @returns {string}
 */
function reasonOf(r) {
  return String((r && (r.reason || r.message)) || 'no reason given');
}

/**
 * The Python helpers. Positions in handles are UTF-16 indexes into the parsed text (no BOM).
 * @param {object} mod  src/core/python
 * @returns {object}
 */
function pythonAdapter(mod) {
  return {
    lang: 'python',
    decode: (literal, content) => mod.decodeLiteral(literal, content),
    encode: (literal, value) => mod.encodeContent(literal, value),
    async parse(text) {
      const tree = await mod.parsePython(text);
      return { tree, errors: mod.countPythonErrors(tree.rootNode), dispose: () => tree.delete() };
    },
    find: (parsed, text, byteStart, byteEnd, bomBytes) => mod.findLiteralAt(parsed.tree, text, byteStart, byteEnd, bomBytes),
    shape: (h) => ({
      kind: h.kind, prefix: h.prefix, quote: h.quote, chunk: '',
      tokenStart: h.node.startIndex, tokenEnd: h.node.endIndex, contentStart: h.contentStart, contentEnd: h.contentEnd,
    }),
    value(h, parsed, text, literal) {
      const r = mod.literalValue(h, text, literal);
      const ok = Boolean(r) && typeof r.value === 'string';
      return { ok, value: ok ? r.value : null, editable: Boolean(r && r.editable), reason: r && r.readonlyReason };
    },
    fileValue(literal, bytes) {
      return mod.decodeLiteral(literal, bytes.subarray(literal.contentStart, literal.contentEnd).toString('utf8'));
    },
  };
}

/**
 * The JS helpers. Positions in handles are UTF-16 indexes into the parsed text (no BOM).
 * @param {object} mod  src/core/js
 * @returns {object}
 */
function jsAdapter(mod) {
  return {
    lang: 'js',
    decode: (literal, content) => mod.decodeLiteral(content, literal),
    encode: (literal, value) => mod.encodeContent(value, literal),
    async parse(text, rel) {
      const sf = mod.parseJs(text, rel);
      return { sf, errors: mod.countJsErrors(sf), dispose: () => {} };
    },
    find: (parsed, text, byteStart, byteEnd, bomBytes) => mod.findLiteralAt(parsed.sf, text, byteStart, byteEnd, bomBytes > 0),
    shape: (h, parsed) => ({
      kind: h.kind, prefix: '', quote: h.quote, chunk: h.chunk,
      tokenStart: h.node.getStart(parsed.sf), tokenEnd: h.node.getEnd(), contentStart: h.contentStart, contentEnd: h.contentEnd,
    }),
    value(h, parsed, text, literal) {
      const r = mod.literalValue(h, text, literal);
      const ok = Boolean(r && r.ok) && typeof r.value === 'string';
      return { ok, value: ok ? r.value : null, editable: Boolean(r && r.editable), reason: r && (r.readonlyReason || r.reason) };
    },
    fileValue(literal, bytes, decoded) {
      return mod.literalValue({ text: decoded.text, bom: decoded.bom, literal });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Planning: check each edit, encode it (step 2), and group edits of one place

/**
 * @param {{rel: string, language: string|null}} target
 * @param {{bytes: Buffer, bomBytes: number}} original
 * @param {unknown} edits
 * @param {{get: Function}} helpers
 * @returns {{occurrences: object[], groups: object[]}}
 */
function planEdits(target, original, edits, helpers) {
  if (!Array.isArray(edits)) refuse(CODES.INVALID_INPUT, 'The changes to save must be a list.');
  const occurrences = edits.map((edit, index) => readOccurrence(edit, edits.length > 1 ? `Change ${index + 1}` : 'The change', target, original, helpers));
  const groups = groupOccurrences(occurrences, original.bytes);
  checkOverlaps(groups);
  return { occurrences, groups };
}

/**
 * Checks one edit against the file and encodes its new value.
 * @param {unknown} edit
 * @param {string} where  'The change' or 'Change 2', for messages
 * @param {{rel: string, language: string|null}} target
 * @param {{bytes: Buffer, bomBytes: number}} original
 * @param {{get: Function}} helpers
 * @returns {object} the occurrence
 */
function readOccurrence(edit, where, target, original, helpers) {
  if (!isPlainObject(edit) || !isPlainObject(edit.source)) refuse(CODES.INVALID_INPUT, `${where} needs the source it came from and its new text.`);
  const { source, newValue } = edit;
  if (typeof newValue !== 'string') refuse(CODES.INVALID_INPUT, `${where}: the new text must be text.`);
  if (typeof source.file !== 'string' || files.toPosix(source.file) !== target.rel) refuse(CODES.INVALID_INPUT, `${where} points at another file.`);
  const literal = checkLiteral(source, where, target, original);
  const helper = helpers.get(literal.lang);
  const oldContent = original.bytes.subarray(literal.contentStart, literal.contentEnd).toString('utf8');
  const old = helper.decode(literal, oldContent);
  if (!old || !old.ok || typeof old.value !== 'string') refuse(CODES.STALE, `${STALE_TEXT} (${reasonOf(old)})`);
  const occ = { source, literal, newValue, oldValue: old.value, start: literal.contentStart, end: literal.contentEnd, noop: old.value === newValue, bytes: null };
  if (occ.noop) return occ; // nothing to write for this reading; it is still checked after the splice
  const enc = helper.encode(literal, newValue);
  if (!enc || !enc.ok || typeof enc.content !== 'string') refuse(CODES.CANNOT_ENCODE, reasonOf(enc));
  if (!enc.content.isWellFormed()) refuse(CODES.CANNOT_ENCODE, 'the text has a broken character that UTF-8 cannot hold');
  occ.bytes = Buffer.from(enc.content, 'utf8');
  return occ;
}

/**
 * Checks the LiteralInfo of an edit: a language and kind edit.js knows, and a content range that
 * fits the file (inside it, on character boundaries, after any BOM, inside the literal token; the
 * whole file for kind 'file'). A source literal must be in a file of its language.
 * @param {object} source
 * @param {string} where
 * @param {{rel: string, language: string|null}} target
 * @param {{bytes: Buffer, bomBytes: number}} original
 * @returns {object} the literal
 */
function checkLiteral(source, where, target, original) {
  const literal = source.literal;
  if (!isPlainObject(literal)) refuse(CODES.NOT_EDITABLE, `${where} has no string literal behind it, so it can't be edited.`);
  if (literal.lang !== 'python' && literal.lang !== 'js') refuse(CODES.NOT_EDITABLE, `${where} is in a language Iris can't edit.`);
  if (!model.LITERAL_KINDS.includes(literal.kind)) refuse(CODES.NOT_EDITABLE, `${where} is a kind of text Iris can't edit.`);
  const { contentStart: cs, contentEnd: ce } = literal;
  const size = original.bytes.length;
  const fits = Number.isInteger(cs) && Number.isInteger(ce) && cs >= 0 && cs <= ce && ce <= size
    && onCharBoundary(original.bytes, cs) && onCharBoundary(original.bytes, ce);
  if (!fits) refuse(CODES.STALE, STALE_TEXT);
  if (literal.kind === 'file') {
    if (ce !== size || (cs !== 0 && cs !== original.bomBytes)) refuse(CODES.STALE, STALE_TEXT);
    return literal;
  }
  if (cs < original.bomBytes || HELPER_OF_LANGUAGE[target.language] !== literal.lang) refuse(CODES.STALE, STALE_TEXT);
  if (Number.isInteger(source.start) && Number.isInteger(source.end) && (source.start > cs || ce > source.end)) refuse(CODES.STALE, STALE_TEXT);
  return literal;
}

/**
 * True when byte offset i does not fall inside a UTF-8 character.
 * @param {Buffer} bytes
 * @param {number} i
 * @returns {boolean}
 */
function onCharBoundary(bytes, i) {
  return i === 0 || i === bytes.length || (bytes[i] & 0xc0) !== 0x80;
}

/**
 * Groups edits of the same content range (one literal read in two ways, or sent twice). Every
 * reading that changes must need the same new bytes there; a reading whose value stays the same
 * asks for nothing and is checked after the splice. A group is `changed` when its bytes differ.
 * @param {object[]} occurrences
 * @param {Buffer} bytes
 * @returns {object[]} groups in file order
 */
function groupOccurrences(occurrences, bytes) {
  const byRange = new Map();
  for (const occ of occurrences) {
    const key = `${occ.start}:${occ.end}`;
    if (!byRange.has(key)) byRange.set(key, { start: occ.start, end: occ.end, bytes: null, occurrences: [] });
    const group = byRange.get(key);
    if (group.occurrences.some((o) => o.newValue !== occ.newValue && sameData(o.source, occ.source))) {
      refuse(CODES.INVALID_INPUT, 'Two changes give the same text different new values.');
    }
    if (occ.bytes) {
      if (group.bytes && !group.bytes.equals(occ.bytes)) refuse(CODES.CANNOT_ENCODE, 'this text is read in two ways here that need different source text');
      group.bytes = occ.bytes;
    }
    group.occurrences.push(occ);
  }
  const groups = [...byRange.values()].sort((a, b) => a.start - b.start || a.end - b.end);
  for (const g of groups) {
    const old = bytes.subarray(g.start, g.end);
    if (!g.bytes) g.bytes = Buffer.from(old);
    g.changed = !g.bytes.equals(old);
  }
  return groups;
}

/**
 * Refuses edits whose ranges overlap, or start at the same byte (two places at one point).
 * @param {object[]} groups  in file order
 */
function checkOverlaps(groups) {
  for (let i = 1; i < groups.length; i++) {
    const a = groups[i - 1];
    const b = groups[i];
    if (b.start < a.end || b.start === a.start) refuse(CODES.INVALID_INPUT, 'Two changes overlap in the file. Save them one at a time.');
  }
}

// ---------------------------------------------------------------------------------------------
// Splicing (step 3)

/**
 * Splices every changed group into the bytes, from the highest offset down, and records where
 * each content lands in the new file. Unchanged groups get their (shifted) place too.
 * @param {Buffer} bytes
 * @param {object[]} groups  in file order, not overlapping
 * @returns {{bytes: Buffer, changes: object[], map: Function}}
 */
function spliceGroups(bytes, groups) {
  const changed = groups.filter((g) => g.changed);
  let out = bytes;
  for (let i = changed.length - 1; i >= 0; i--) {
    const g = changed[i];
    out = Buffer.concat([out.subarray(0, g.start), g.bytes, out.subarray(g.end)]);
  }
  let shift = 0;
  const changes = changed.map((g) => {
    const delta = g.bytes.length - (g.end - g.start);
    const c = { start: g.start, end: g.end, newStart: g.start + shift, newEnd: g.start + shift + g.bytes.length, delta, bytes: g.bytes };
    shift += delta;
    g.newStart = c.newStart;
    g.newEnd = c.newEnd;
    return c;
  });
  const map = offsetMapper(changes);
  for (const g of groups) {
    if (g.changed) continue;
    g.newStart = map(g.start, 'start');
    g.newEnd = map(g.end, 'end');
  }
  return { bytes: out, changes, map };
}

/**
 * Maps a byte offset of the old file to the new file. `side` matters only at an insertion point
 * (an empty edited range): a range that starts there stays before the new text, one that ends
 * there moves after it. An offset strictly inside an edited range has no image: null.
 * @param {Array<{start: number, end: number, delta: number}>} changes  in file order
 * @returns {(p: number, side: 'start'|'end') => number|null}
 */
function offsetMapper(changes) {
  return (p, side) => {
    let shift = 0;
    for (const c of changes) {
      if (c.end < p || (c.end === p && (c.start < c.end || side === 'end'))) {
        shift += c.delta;
        continue;
      }
      if (c.start >= p) break;
      return null;
    }
    return p + shift;
  };
}

// ---------------------------------------------------------------------------------------------
// Checks on the new bytes and the re-parsed literals (step 4)

/**
 * Every byte outside the edited ranges is unchanged; the new file is UTF-8 with the same BOM;
 * a Python file keeps its encoding declaration and can still be read by it.
 * @param {{rel: string, language: string|null}} target
 * @param {{bytes: Buffer, text: string, bom: boolean}} original
 * @param {{bytes: Buffer, changes: object[]}} next
 * @returns {{text: string, bom: boolean}} the new text (BOM removed)
 */
function checkNewBytes(target, original, next) {
  checkOutsideBytes(original.bytes, next);
  let decoded;
  try {
    decoded = files.decodeUtf8(next.bytes);
  } catch {
    refuse(CODES.VERIFY_FAILED, 'the new file would not be valid UTF-8 text');
  }
  if (decoded.bom !== original.bom) refuse(CODES.VERIFY_FAILED, 'the byte order mark at the start of the file would change');
  if (target.language === 'python') checkPythonEncoding(original, next.bytes, decoded);
  checkStillScanned(target, original, next.bytes, decoded);
  return decoded;
}

/**
 * The scanner must still read the file after the save, or its prompts would drop out of the
 * next scan: it skips files over 2 MB, and JS/TS files whose lines average over 500 characters
 * (minified or bundled code, core/files.js).
 * @param {{rel: string, language: string|null}} target
 * @param {{bytes: Buffer, text: string}} original
 * @param {Buffer} bytes
 * @param {{text: string}} decoded
 */
function checkStillScanned(target, original, bytes, decoded) {
  if (bytes.length > files.MAX_FILE_BYTES && original.bytes.length <= files.MAX_FILE_BYTES) {
    refuse(CODES.VERIFY_FAILED, `the file would grow past ${files.MAX_FILE_BYTES / (1024 * 1024)} MB, and the scanner doesn't read files that large`);
  }
  const jsLike = target.language === 'javascript' || target.language === 'typescript';
  if (jsLike && !files.looksMinified(target.rel, original.text) && files.looksMinified(target.rel, decoded.text)) {
    refuse(CODES.VERIFY_FAILED, "the file's lines would average over 500 characters, so the scanner would skip it as minified code");
  }
}

/**
 * Compares the bytes between, before and after the edited ranges, and the spliced contents.
 * @param {Buffer} oldBytes
 * @param {{bytes: Buffer, changes: object[]}} next
 */
function checkOutsideBytes(oldBytes, next) {
  const fail = () => refuse(CODES.VERIFY_FAILED, 'bytes outside the edited text would change');
  let oldAt = 0;
  let newAt = 0;
  for (const c of next.changes) {
    if (c.newStart !== newAt + (c.start - oldAt) || !sameBytes(oldBytes, oldAt, c.start, next.bytes, newAt)) fail();
    if (!next.bytes.subarray(c.newStart, c.newEnd).equals(c.bytes)) fail();
    oldAt = c.end;
    newAt = c.newEnd;
  }
  if (next.bytes.length - newAt !== oldBytes.length - oldAt || !sameBytes(oldBytes, oldAt, oldBytes.length, next.bytes, newAt)) fail();
}

/**
 * @param {Buffer} a
 * @param {number} from
 * @param {number} to
 * @param {Buffer} b
 * @param {number} at
 * @returns {boolean} a[from, to) equals b[at, at + to - from)
 */
function sameBytes(a, from, to, b, at) {
  return at + (to - from) <= b.length && a.subarray(from, to).equals(b.subarray(at, at + (to - from)));
}

/**
 * A Python file keeps its PEP 263 encoding declaration, and the new bytes must be readable in it:
 * a file that declares another encoding than UTF-8 can only hold plain ASCII (core/files.js).
 * @param {{bytes: Buffer, text: string, bom: boolean}} original
 * @param {Buffer} bytes
 * @param {{text: string, bom: boolean}} decoded
 */
function checkPythonEncoding(original, bytes, decoded) {
  const before = files.pythonCodingCookie(original.text);
  const after = files.pythonCodingCookie(decoded.text);
  if (before !== after) refuse(CODES.VERIFY_FAILED, "the change would change the file's encoding declaration");
  if (files.pythonEncodingProblem(original.bytes, original.text, original.bom)) return;
  if (files.pythonEncodingProblem(bytes, decoded.text, decoded.bom)) {
    refuse(CODES.CANNOT_ENCODE, `the file declares the ${after} encoding, so it can only hold plain ASCII text`);
  }
}

/**
 * Re-parses the file and checks every edited literal (SPEC 7.4): no new syntax error; the literal
 * is still found at its new range, the same kind, with its token and content boundaries where
 * they belong; and it decodes, with its transforms, to exactly its new value.
 * @param {object} ctx  { target, original, next, decoded, plan, helpers }
 * @returns {Promise<void>}
 */
async function checkLiterals(ctx) {
  const lang = HELPER_OF_LANGUAGE[ctx.target.language];
  const parsed = lang ? await parseBoth(ctx.helpers.get(lang), ctx) : null;
  try {
    if (parsed && parsed.after.errors > parsed.before.errors) refuse(CODES.VERIFY_FAILED, 'the change would add a syntax error to the file');
    const maps = {
      before: model.createOffsetMap(ctx.original.text, { bom: ctx.original.bom }),
      after: model.createOffsetMap(ctx.decoded.text, { bom: ctx.decoded.bom }),
    };
    const check = { ...ctx, parsed, maps };
    for (const group of ctx.plan.groups) {
      for (const occ of group.occurrences) checkOccurrence(occ, group, check);
    }
  } finally {
    if (parsed) parsed.dispose();
  }
}

/**
 * Parses the old and the new text of a source file.
 * @param {object} adapter
 * @param {object} ctx
 * @returns {Promise<{lang: string, before: object, after: object, dispose: Function}>}
 */
async function parseBoth(adapter, ctx) {
  const before = await adapter.parse(ctx.original.text, ctx.target.rel);
  let after;
  try {
    after = await adapter.parse(ctx.decoded.text, ctx.target.rel);
  } catch (err) {
    before.dispose();
    throw err;
  }
  return { lang: adapter.lang, before, after, dispose: () => { before.dispose(); after.dispose(); } };
}

/**
 * Checks one edited reading of a literal in the new parse (or a whole text file).
 * @param {object} occ
 * @param {{newStart: number, newEnd: number}} group
 * @param {object} ctx
 */
function checkOccurrence(occ, group, ctx) {
  const adapter = ctx.helpers.get(occ.literal.lang);
  const newLiteral = { ...occ.literal, contentStart: group.newStart, contentEnd: group.newEnd };
  if (occ.literal.kind === 'file') {
    const r = adapter.fileValue(newLiteral, ctx.next.bytes, ctx.decoded);
    if (!r || !r.ok || typeof r.value !== 'string') refuse(CODES.VERIFY_FAILED, `the file could not be read back (${reasonOf(r)})`);
    if (r.value !== occ.newValue) refuse(CODES.VERIFY_FAILED, `the file would read ${show(r.value)} instead of the new text`);
    return;
  }
  if (!ctx.parsed || ctx.parsed.lang !== occ.literal.lang) refuse(CODES.STALE, STALE_TEXT);
  const bom = ctx.original.bomBytes;
  const before = adapter.find(ctx.parsed.before, ctx.original.text, occ.start, occ.end, bom);
  if (!before) refuse(CODES.STALE, STALE_TEXT);
  const s0 = adapter.shape(before, ctx.parsed.before);
  if (s0.kind !== occ.literal.kind || s0.quote !== occ.literal.quote || s0.prefix !== (occ.literal.prefix || '')) refuse(CODES.STALE, STALE_TEXT);
  const after = adapter.find(ctx.parsed.after, ctx.decoded.text, group.newStart, group.newEnd, bom);
  if (!after) refuse(CODES.VERIFY_FAILED, 'the edited text would no longer sit inside its string');
  const s1 = adapter.shape(after, ctx.parsed.after);
  if (s1.kind !== s0.kind || s1.quote !== s0.quote || s1.prefix !== s0.prefix || s1.chunk !== s0.chunk) {
    refuse(CODES.VERIFY_FAILED, 'the string would become a different kind of string');
  }
  checkBoundaries(byteShape(ctx.maps.before, s0), byteShape(ctx.maps.after, s1), ctx.next.map);
  const r = adapter.value(after, ctx.parsed.after, ctx.decoded.text, newLiteral);
  if (!r.ok) refuse(CODES.VERIFY_FAILED, `the string could not be read back (${r.reason || 'no reason given'})`);
  if (r.value !== occ.newValue) refuse(CODES.VERIFY_FAILED, `the string would read ${show(r.value)} instead of the new text`);
  if (!r.editable) refuse(CODES.VERIFY_FAILED, r.reason || 'the string could not be edited again');
}

/**
 * A literal shape's UTF-16 positions as file byte offsets.
 * @param {object} map  model OffsetMap of the text
 * @param {{tokenStart: number, tokenEnd: number, contentStart: number, contentEnd: number}} s
 * @returns {{tokenStart: number, tokenEnd: number, contentStart: number, contentEnd: number}}
 */
function byteShape(map, s) {
  return {
    tokenStart: map.byteOffset(s.tokenStart), tokenEnd: map.byteOffset(s.tokenEnd),
    contentStart: map.byteOffset(s.contentStart), contentEnd: map.byteOffset(s.contentEnd),
  };
}

/**
 * The string's token and its content must start and end exactly where the old ones map to:
 * the edit stayed between the quotes and moved nothing else.
 * @param {object} b  old byte shape
 * @param {object} a  new byte shape
 * @param {Function} map
 */
function checkBoundaries(b, a, map) {
  const same = map(b.tokenStart, 'start') === a.tokenStart && map(b.tokenEnd, 'end') === a.tokenEnd
    && map(b.contentStart, 'start') === a.contentStart && map(b.contentEnd, 'end') === a.contentEnd;
  if (!same) refuse(CODES.VERIFY_FAILED, "the string's quotes would move");
}

// ---------------------------------------------------------------------------------------------
// Reading the project again, before and after (step 4, the prompts as a whole)

/**
 * Reads the project with the analyzers twice, once with the file as it is and once with the new
 * bytes, and compares the two readings (compareReadings).
 * @param {object} ctx  { target, original, next, plan, opts }
 * @returns {Promise<void>}
 */
async function checkByRereading(ctx) {
  let opened;
  try {
    opened = await files.openProject(ctx.target.root, { catalog: ctx.opts.catalog });
  } catch (err) {
    refuse(CODES.VERIFY_FAILED, `the project could not be read again (${firstLine(err)})`);
  }
  const record = opened.records.get(ctx.target.rel);
  if (record && record.sha256 !== ctx.original.sha256) refuse(CODES.FILE_CHANGED, 'The file changed while it was being saved; scan again.');
  const keys = analyzerKeys(ctx.plan, opened.project);
  const prefilter = ctx.opts.catalog ? files.buildPrefilter(ctx.opts.catalog) : defaultPrefilter();
  const before = await readCalls(overlayProject(opened, ctx.target.rel, ctx.original.bytes, null), keys, ctx.opts);
  const after = await readCalls(overlayProject(opened, ctx.target.rel, ctx.next.bytes, prefilter), keys, ctx.opts);
  compareReadings(before, after, ctx);
}

let defaultPrefilterCache = null;

/** @returns {object} core/files.js's prefilter for the default catalog (built once) */
function defaultPrefilter() {
  if (!defaultPrefilterCache) defaultPrefilterCache = files.buildPrefilter();
  return defaultPrefilterCache;
}

/**
 * The analyzers that can read the edited literals: each literal's own language, and for a text
 * file every language whose code the project has (Python and JS code may both read it).
 * @param {{occurrences: object[]}} plan
 * @param {object} project  from files.openProject
 * @returns {string[]}
 */
function analyzerKeys(plan, project) {
  const keys = new Set();
  for (const occ of plan.occurrences) {
    if (occ.literal.kind !== 'file') {
      keys.add(ANALYZER_OF_LANG[occ.literal.lang]);
      continue;
    }
    for (const spec of Object.values(ANALYZERS)) {
      if (project.list().some((rel) => spec.languages.includes(project.language(rel)))) keys.add(spec.key);
    }
  }
  return Object.keys(ANALYZERS).filter((k) => keys.has(k));
}

/**
 * The scan's project object with one file's bytes replaced (or kept, for the reading before).
 * With a prefilter, a scanned source file is sorted into AI candidates again from its new text,
 * as the next scan will do (text in a string can be what makes a file a candidate).
 * @param {object} opened  from files.openProject
 * @param {string} rel
 * @param {Buffer} bytes
 * @param {object|null} prefilter  from files.buildPrefilter, or null to keep the scan's decision
 * @returns {object}
 */
function overlayProject(opened, rel, bytes, prefilter) {
  const decoded = files.decodeUtf8(bytes);
  const view = {
    path: rel, bytes, text: decoded.text, sha256: model.sha256(bytes), newline: files.detectNewline(decoded.text),
    bom: decoded.bom, size: bytes.length,
  };
  const records = new Map(opened.records);
  if (records.has(rel)) {
    const record = { ...records.get(rel), ...view };
    if (prefilter) {
      record.candidate = prefilter.isCandidate(record.text, record.language);
      record.aiFile = record.candidate && prefilter.isAiFile(record.text, record.language);
      record.strong = record.aiFile && prefilter.isStrong(record.text, record.language);
    }
    records.set(rel, record);
  }
  const base = files.makeProject(opened.project.root, records);
  const isEdited = (p) => files.normalizeRel(base.root, p) === rel;
  return {
    ...base,
    read: (p) => (isEdited(p) ? { ...view } : base.read(p)),
    exists: (p) => isEdited(p) || base.exists(p),
  };
}

/**
 * Runs the analyzers on a project and returns their calls, normalized the way the inventory's
 * are (core/index.js normalizeCall), so SourceRefs compare as plain data.
 * @param {object} project
 * @param {string[]} keys
 * @param {{catalog?: object, analyzers?: object}} opts
 * @returns {Promise<object[]>}
 */
async function readCalls(project, keys, opts) {
  const core = require('./index');
  const calls = [];
  for (const key of keys) {
    const spec = ANALYZERS[key];
    const analyze = analyzerFor(spec, opts.analyzers);
    const catalogData = opts.catalog ? structuredClone(opts.catalog) : catalog.cloneCatalog();
    let out;
    try {
      out = await analyze(project, catalogData, { language: key, onProgress: () => {} });
    } catch (err) {
      refuse(CODES.VERIFY_FAILED, `the ${spec.label} reader could not read the project again (${firstLine(err)})`);
    }
    const raws = Array.isArray(out) ? out : out ? [...(out.calls || []), ...(out.templates || [])] : [];
    for (const raw of raws) {
      const call = core.normalizeCall(raw, spec, [], catalogData);
      if (call) calls.push(call);
    }
  }
  if (opts.discoveryDescriptors && opts.discoveryDescriptors.length) {
    const { rereadDiscoveries } = require('./discovery-source');
    const found = await rereadDiscoveries(project, opts.discoveryDescriptors);
    for (const raw of found.calls) {
      const discovery = raw.analysis && raw.analysis.discovery;
      // Possible findings are never editable authorizations. Their speculative
      // reading must not veto a separate source-checked prompt/template edit.
      if (!discovery || !discovery.sourceChecked || discovery.confidence !== 'likely') continue;
      // Existing readers already check known model inputs, including conditional
      // variants. A generic duplicate can be less precise and must not replace
      // or contradict that independent exact rereading during a save.
      const sourceKeys = (call) => new Set(call.prompt.parts.flatMap((p) => p.segments)
        .filter((s) => s.type === 'text' && s.source).map((s) => `${s.source.file}:${s.source.start}:${s.source.end}`));
      const proposedSources = sourceKeys(raw);
      const covered = calls.some((c) => {
        if (c.api.id === 'discovery.prompt' || c.api.kind === 'template' || c.file !== raw.file || c.line !== raw.line || c.column !== raw.column) return false;
        const independentSources = sourceKeys(c);
        // A known destination may have unreadable or previously unknown fields.
        // Keep the discovery reading unless the independent reader has actually
        // recovered its literal bytes. Textless generic descriptors can defer to
        // independently recovered variants at this exact anchor.
        return proposedSources.size ? [...proposedSources].every((key) => independentSources.has(key)) : independentSources.size > 0;
      });
      if (covered) continue;
      const key = raw.language === 'python' ? 'python' : 'javascript';
      const call = core.normalizeCall(raw, ANALYZERS[key], [], opts.catalog || catalog);
      if (call) calls.push(call);
    }
  }
  return calls;
}

/**
 * @param {object} spec
 * @param {object} [overrides]
 * @returns {Function}
 */
function analyzerFor(spec, overrides) {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, spec.key)) {
    const fn = overrides[spec.key];
    if (typeof fn !== 'function') refuse(CODES.VERIFY_FAILED, `the ${spec.label} reader is not installed, so the change can't be checked`);
    return fn;
  }
  const mod = require(spec.module);
  if (!mod || typeof mod[spec.fn] !== 'function') refuse(CODES.VERIFY_FAILED, `the ${spec.label} reader is missing, so the change can't be checked`);
  return mod[spec.fn];
}

/**
 * Compares the readings before and after the edit, call by call and segment by segment:
 * - a text whose SourceRef is one the edits name must read exactly its new value, and stay
 *   editable (else, for example, a text file opened without an encoding would depend on the
 *   computer the app runs on);
 * - another reading of an edited literal (other transforms) may read differently, but must keep
 *   its shape;
 * - everything else must read exactly as before, at its shifted place;
 * - the same calls, with the same parts, must be found.
 * Every edit's SourceRef must be found in the reading before (else the scan is out of date), and
 * at least one of its readings must be editable.
 * @param {object[]} before
 * @param {object[]} after
 * @param {object} ctx  { target, plan, next }
 */
function compareReadings(before, after, ctx) {
  const cmp = { rel: ctx.target.rel, changes: ctx.next.changes, map: ctx.next.map, edited: editedIndex(ctx.plan) };
  checkEditedReadings(before, cmp.edited);
  for (const [b, a] of pairCalls(before, after)) compareCall(b, a, cmp);
}

/**
 * @param {{groups: object[]}} plan
 * @returns {Map<string, {group: object, values: string[]}>} by SourceRef
 */
function editedIndex(plan) {
  const out = new Map();
  for (const group of plan.groups) {
    for (const occ of group.occurrences) {
      const key = stableKey(occ.source);
      if (!out.has(key)) out.set(key, { group, values: [] });
      out.get(key).values.push(occ.newValue);
    }
  }
  return out;
}

/**
 * Each edited SourceRef must be read somewhere in the project as the scan read it, and be
 * editable in at least one reading. (One literal can be read several times the same way, with
 * only the first marked editable: a join separator repeated between items says "edit that one".)
 * @param {object[]} before
 * @param {Map<string, object>} edited
 */
function checkEditedReadings(before, edited) {
  const found = new Map();
  for (const call of before) {
    for (const part of call.prompt.parts) {
      for (const seg of part.segments) {
        if (seg.type !== 'text' || !seg.source) continue;
        const key = stableKey(seg.source);
        if (!edited.has(key)) continue;
        if (!found.has(key)) found.set(key, []);
        found.get(key).push(seg);
      }
    }
  }
  for (const key of edited.keys()) {
    const segs = found.get(key);
    if (!segs) refuse(CODES.STALE, STALE_READING);
    if (!segs.some((s) => s.editable === true)) refuse(CODES.NOT_EDITABLE, segs[0].readonlyReason || "This text can't be edited.");
  }
}

/**
 * Pairs the calls of two readings: same file, language, API, enclosing function and wrapper
 * chain, in source order. The edit moves calls but never reorders them.
 * @param {object[]} before
 * @param {object[]} after
 * @returns {Array<[object, object]>}
 */
function pairCalls(before, after) {
  const gb = groupCalls(before);
  const ga = groupCalls(after);
  const pairs = [];
  for (const [key, list] of gb) {
    const other = ga.get(key) || [];
    if (other.length !== list.length) refuse(CODES.VERIFY_FAILED, `the change would change which AI calls the scanner finds (${describeCall(list[0])})`);
    list.forEach((b, i) => pairs.push([b, other[i]]));
  }
  for (const [key, list] of ga) {
    if (!gb.has(key)) refuse(CODES.VERIFY_FAILED, `the change would change which AI calls the scanner finds (${describeCall(list[0])})`);
  }
  return pairs;
}

/**
 * @param {object[]} calls
 * @returns {Map<string, object[]>} calls by identity, each list in source order
 */
function groupCalls(calls) {
  const out = new Map();
  calls.forEach((call, i) => {
    const key = stableKey([call.file, call.language, call.api.id, call.enclosing, (call.via || []).map((v) => [v.file, v.function])]);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({ call, i });
  });
  for (const [key, list] of out) {
    list.sort((x, y) => x.call.line - y.call.line || x.call.column - y.call.column || x.i - y.i);
    out.set(key, list.map((x) => x.call));
  }
  return out;
}

/**
 * @param {object} b  the call before
 * @param {object} a  the call after
 * @param {object} cmp
 */
function compareCall(b, a, cmp) {
  const where = describeCall(b);
  const changedShape = () => refuse(CODES.VERIFY_FAILED, `the change would change how ${where} reads`);
  if (!sameData(b.api, a.api) || b.model.value !== a.model.value || b.prompt.parts.length !== a.prompt.parts.length) changedShape();
  b.prompt.parts.forEach((pb, k) => {
    const pa = a.prompt.parts[k];
    if (pb.slot !== pa.slot || pb.role !== pa.role) changedShape();
    alignSegments(pb.segments, pa.segments, cmp, { where, differ: partChanged(pb.segments, pa.segments, where) });
  });
}

/**
 * The refusal for a part that would read differently: it says so plainly when the values the
 * code fills in (placeholders, dynamic pieces) are not the same before and after, for example
 * braces that a template would now read as a variable.
 * @param {object[]} before
 * @param {object[]} after
 * @param {string} where
 * @returns {() => never}
 */
function partChanged(before, after, where) {
  const fields = (segs) => segs.filter((s) => s.type !== 'text').map((s) => `${s.type}:${s.expr}`).join('\n');
  // a piece the scanner could read before and cannot after says why (an encoding, a condition...)
  const newDynamic = after.find((s) => s.type === 'dynamic' && !before.some((x) => x.type === 'dynamic' && x.reason === s.reason));
  const hint = newDynamic ? `: part of it could no longer be read from the code (${newDynamic.reason})`
    : fields(before) !== fields(after) ? ': the new text would add or remove a {placeholder}' : '';
  return () => refuse(CODES.VERIFY_FAILED, `the change would change how ${where} reads${hint}`);
}

/**
 * Walks the segments of one part before and after. An edited text whose new value is empty may
 * be gone after (an empty f-string chunk has no segment); anything else must pair up one to one.
 * @param {object[]} before
 * @param {object[]} after
 * @param {object} cmp
 * @param {{where: string, differ: () => never}} part
 */
function alignSegments(before, after, cmp, part) {
  let j = 0;
  for (const b of before) {
    const role = classify(b, cmp);
    const a = after[j];
    const match = a ? corresponds(b, a, role, cmp) : null;
    if (match) {
      checkPair(b, a, role, match.exact, part);
      j++;
    } else if (!(role.kind === 'edited' && role.entry.values.every((v) => v === ''))) {
      part.differ();
    }
  }
  if (j !== after.length) part.differ();
}

/**
 * What a segment of the reading before is: 'edited' (its SourceRef is one the edits name),
 * 'touched' (it reads bytes the edit changes, another way), or 'plain'.
 * @param {object} b
 * @param {object} cmp
 * @returns {{kind: 'edited', entry: object}|{kind: 'touched'}|{kind: 'plain'}}
 */
function classify(b, cmp) {
  if (b.type === 'text' && b.source) {
    const entry = cmp.edited.get(stableKey(b.source));
    if (entry) return { kind: 'edited', entry };
  }
  if (b.source && b.source.file === cmp.rel) {
    const [s, e] = rangeOf(b.source);
    if (cmp.changes.some((c) => (s < c.end && c.start < e) || s === c.start)) return { kind: 'touched' };
  }
  return { kind: 'plain' };
}

/**
 * The bytes a segment reads: its literal content range, else its source range.
 * @param {object} source
 * @returns {[number, number]}
 */
function rangeOf(source) {
  const lit = source.literal;
  if (lit && Number.isInteger(lit.contentStart) && Number.isInteger(lit.contentEnd)) return [lit.contentStart, lit.contentEnd];
  return [source.start, source.end];
}

/**
 * Whether segment `a` (after) is segment `b` (before) at its new place: same type, same file,
 * and the same token (its old source range mapped through the edit). `exact` says whether the
 * content range mapped too. Text segments of one token are always separated by a field or
 * placeholder, so the token is enough to pair them; an edited text may read a different part of
 * its literal afterwards (an emptied `'  a  '.trim()`), which its value check covers.
 * @param {object} b
 * @param {object} a
 * @param {{kind: string, entry?: object}} role
 * @param {object} cmp
 * @returns {{exact: boolean}|null}
 */
function corresponds(b, a, role, cmp) {
  if (a.type !== b.type) return null;
  if (!b.source || !a.source) return !b.source && !a.source ? { exact: true } : null;
  if (a.source.file !== b.source.file) return null;
  const inFile = b.source.file === cmp.rel;
  const at = (p, side) => (inFile && Number.isInteger(p) ? cmp.map(p, side) : p);
  const start = at(b.source.start, 'start');
  const end = at(b.source.end, 'end');
  if (role.kind === 'touched') return (start === null || start === a.source.start) && (end === null || end === a.source.end) ? { exact: false } : null;
  if (start !== a.source.start || end !== a.source.end) return null;
  if (b.type !== 'text') return { exact: true };
  const lb = b.source.literal;
  const la = a.source.literal;
  if (!lb || !la) return !lb && !la ? { exact: true } : null;
  if (role.kind === 'edited') return { exact: la.contentStart === role.entry.group.newStart && la.contentEnd === role.entry.group.newEnd };
  return { exact: at(lb.contentStart, 'start') === la.contentStart && at(lb.contentEnd, 'end') === la.contentEnd };
}

/**
 * Checks a pair of corresponding segments for its role.
 * @param {object} b
 * @param {object} a
 * @param {{kind: string, entry?: object}} role
 * @param {boolean} exact  the content range mapped exactly
 * @param {{where: string, differ: () => never}} part
 */
function checkPair(b, a, role, exact, part) {
  const { where } = part;
  const changedShape = part.differ;
  if (b.type === 'text' && !sameLiteralKind(b.source && b.source.literal, a.source && a.source.literal)) changedShape();
  if (role.kind === 'edited') {
    const want = role.entry.values[0];
    if (a.value !== want) refuse(CODES.VERIFY_FAILED, `${where} would read ${show(a.value)} instead of the new text`);
    // still exact: an editable reading must stay editable (a text file opened without an
    // encoding is read-only once it holds non-ASCII text, since the computer decides its characters)
    if (b.editable === true && a.editable !== true) refuse(CODES.VERIFY_FAILED, a.readonlyReason || `the new text could not be edited again in ${where}`);
    return;
  }
  if (b.type === 'placeholder') {
    if (a.expr !== b.expr || a.origin !== b.origin || (role.kind === 'plain' && a.label !== b.label)) changedShape();
    return;
  }
  if (b.type === 'dynamic') {
    if (a.expr !== b.expr || (role.kind === 'plain' && a.reason !== b.reason)) changedShape();
    return;
  }
  if (role.kind === 'touched') return; // another reading of the edited literal: its text may change
  if (a.value !== b.value || !exact) {
    const what = a.value !== b.value ? `${show(b.value)} would become ${show(a.value)}` : `${show(b.value)} would be read from other characters`;
    refuse(CODES.VERIFY_FAILED, `the change would also change other text in ${where}: ${what}`);
  }
  if (a.editable !== b.editable || (a.readonlyReason || '') !== (b.readonlyReason || '')) {
    refuse(CODES.VERIFY_FAILED, `the change would change which text can be edited in ${where}`);
  }
}

/**
 * Same literal reading rules: language, kind, prefix, quote and transforms (not the edit
 * contexts, which hold the edited text, nor the file's newline, which only guides encoding).
 * @param {object|undefined} x
 * @param {object|undefined} y
 * @returns {boolean}
 */
function sameLiteralKind(x, y) {
  if (!x || !y) return !x && !y;
  return x.lang === y.lang && x.kind === y.kind && (x.prefix || '') === (y.prefix || '') && x.quote === y.quote
    && sameData(x.transforms || [], y.transforms || []);
}

// ---------------------------------------------------------------------------------------------
// Writing (step 5)

/**
 * Writes the bytes to a new temporary file next to the target (.<name>.rc-tmp-<random>, the
 * target's mode), flushes it, checks once more that the target still holds the scanned bytes,
 * and renames the temporary file over it. Antivirus and indexers can hold a file for a moment on
 * Windows, so a refused rename is retried a few times. The temporary file is removed on any failure.
 * @param {{rel: string, real: string, mode: number}} target
 * @param {Buffer} bytes
 * @param {string} expectedSha256
 * @param {object} io
 * @returns {Promise<void>}
 */
async function writeAtomically(target, bytes, expectedSha256, io) {
  const dir = path.dirname(target.real);
  const { tmp, fd } = createTemp(dir, path.basename(target.real), io);
  let open = true;
  let failure = null;
  try {
    io.fchmodSync(fd, target.mode & 0o7777);
    writeAll(io, fd, bytes);
    io.fsyncSync(fd);
    io.closeSync(fd);
    open = false;
    await renameWithRetry(io, tmp, target, expectedSha256);
  } catch (err) {
    failure = err || new Error('unknown error');
  }
  if (open) closeQuietly(io, fd);
  if (failure) {
    // SPEC 7.5: the temporary file never outlives the call. Windows often holds a file just
    // written (an antivirus, the indexer), so the delete is retried like the rename.
    const folder = path.dirname(target.rel) === '.' ? 'the project folder' : path.dirname(target.rel);
    const left = (await removeWithRetry(io, tmp)) ? ''
      : ` The temporary file ${path.basename(tmp)} could not be removed from ${folder}; delete it.`;
    if (failure instanceof EditRefusal) refuse(failure.code, failure.message + left);
    refuse(CODES.WRITE_FAILED, writeProblem(target.rel, failure) + left);
  }
  syncFolder(io, dir);
}

/**
 * Creates the temporary file exclusively (never reusing a name).
 * @param {string} dir
 * @param {string} base
 * @param {object} io
 * @returns {{tmp: string, fd: number}}
 */
function createTemp(dir, base, io) {
  let last;
  for (let i = 0; i < TEMP_TRIES; i++) {
    const tmp = path.join(dir, `.${base}.rc-tmp-${crypto.randomBytes(6).toString('hex')}`);
    try {
      return { tmp, fd: io.openSync(tmp, 'wx', 0o600) };
    } catch (err) {
      last = err;
      if (!err || err.code !== 'EEXIST') break;
    }
  }
  return refuse(CODES.WRITE_FAILED, writeProblem(base, last));
}

/**
 * @param {object} io
 * @param {number} fd
 * @param {Buffer} bytes
 */
function writeAll(io, fd, bytes) {
  let at = 0;
  while (at < bytes.length) {
    const n = io.writeSync(fd, bytes, at, bytes.length - at);
    if (!Number.isInteger(n) || n <= 0) throw new Error('the disk accepted no bytes');
    at += n;
  }
}

/**
 * Renames the temporary file over the target, after checking that the target still holds the
 * scanned bytes (an editor may have saved it meanwhile). Retries Windows' transient refusals.
 * @param {object} io
 * @param {string} tmp
 * @param {{rel: string, real: string}} target
 * @param {string} expectedSha256
 * @returns {Promise<void>}
 */
async function renameWithRetry(io, tmp, target, expectedSha256) {
  for (let attempt = 0; ; attempt++) {
    if (currentSha(io, target) !== expectedSha256) refuse(CODES.FILE_CHANGED, 'The file changed while it was being saved; scan again.');
    try {
      io.renameSync(tmp, target.real);
      return;
    } catch (err) {
      if (!err || !RENAME_RETRY_CODES.has(err.code) || attempt >= RENAME_RETRIES) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, RENAME_DELAY_MS * (attempt + 1)));
  }
}

/**
 * The target's sha256 now, or null when it is gone.
 * @param {object} io
 * @param {{real: string}} target
 * @returns {string|null}
 */
function currentSha(io, target) {
  try {
    return model.sha256(io.readFileSync(target.real));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * A plain sentence for a failed write.
 * @param {string} rel
 * @param {unknown} err
 * @returns {string}
 */
function writeProblem(rel, err) {
  const code = err && err.code;
  if (code === 'ENOSPC') return `${rel} could not be saved: the disk is full.`;
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
    return `${rel} could not be replaced: another program may be using it, or the folder is protected (${code}). Try again in a moment.`;
  }
  return `${rel} could not be saved (${code || firstLine(err)}).`;
}

/**
 * @param {object} io
 * @param {number} fd
 */
function closeQuietly(io, fd) {
  try {
    io.closeSync(fd);
  } catch {
    // already closed or never opened: nothing to do
  }
}

/**
 * Deletes the temporary file, retrying Windows' transient refusals (EBUSY, EPERM, EACCES) with
 * the rename's back-off. True when it is gone.
 * @param {object} io
 * @param {string} tmp
 * @returns {Promise<boolean>}
 */
async function removeWithRetry(io, tmp) {
  for (let attempt = 0; ; attempt++) {
    try {
      io.unlinkSync(tmp);
      return true;
    } catch (err) {
      if (err && err.code === 'ENOENT') return true;
      if (!err || !RENAME_RETRY_CODES.has(err.code) || attempt >= RENAME_RETRIES) return false;
    }
    await new Promise((resolve) => setTimeout(resolve, RENAME_DELAY_MS * (attempt + 1)));
  }
}

/**
 * Flushes the folder entry after the rename (POSIX). Windows has no folder fsync; NTFS journals
 * the rename. Best effort: the file is already in place.
 * @param {object} io
 * @param {string} dir
 */
function syncFolder(io, dir) {
  if (process.platform === 'win32') return;
  let fd = null;
  try {
    fd = io.openSync(dir, 'r');
    io.fsyncSync(fd);
  } catch {
    // some file systems refuse to sync a folder; the rename itself is done
  } finally {
    if (fd !== null) closeQuietly(io, fd);
  }
}

// ---------------------------------------------------------------------------------------------
// Small helpers

/**
 * @param {unknown} v
 * @returns {boolean}
 */
function isPlainObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * JSON of plain data with object keys sorted, so equal data gives equal text whatever the key order.
 * @param {unknown} value
 * @returns {string}
 */
function stableKey(value) {
  return JSON.stringify(value, (key, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = v[k];
    return out;
  });
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function sameData(a, b) {
  return stableKey(a) === stableKey(b);
}

/**
 * "the prompt at support/reply.py line 12", for messages.
 * @param {{file: string, line: number}} call
 * @returns {string}
 */
function describeCall(call) {
  return call ? `the prompt at ${call.file} line ${call.line}` : 'a prompt';
}

/**
 * Text for a message: quoted, line breaks and tabs visible, at most SHOW_CHARS characters.
 * @param {unknown} text
 * @returns {string}
 */
function show(text) {
  const chars = Array.from(String(text).replace(/\r/g, '␍').replace(/\n/g, '↵').replace(/\t/g, '⇥'));
  const cut = chars.length > SHOW_CHARS ? chars.slice(0, SHOW_CHARS - 1).join('') + '…' : chars.join('');
  return `“${cut}”`;
}

/**
 * @param {unknown} err
 * @returns {string}
 */
function firstLine(err) {
  const text = err && err.message ? err.message : String(err);
  return text.split('\n')[0].slice(0, 300);
}

module.exports = {
  applyEdits,
  CODES,
  // exported for tests
  internals: {
    EditRefusal,
    offsetMapper,
    spliceGroups,
    checkOutsideBytes,
    checkPythonEncoding,
    overlayProject,
    writeAtomically,
    stableKey,
    show,
  },
};
