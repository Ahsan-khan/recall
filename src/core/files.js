'use strict';

/**
 * Files (SPEC.md section 4, steps 1–3): listing a project, the skip rules, reading each file as
 * exact bytes plus decoded text, and the AI-candidate prefilter built from the catalog.
 *
 * Read-only by construction: the only git command is `git ls-files` (and `ls-files -s` to find
 * submodules), run with optional locks and fsmonitor hooks off, so git neither writes the index nor
 * runs a command from the project's config. Nothing here writes to the project.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const defaultCatalog = require('./catalog');
const { sha256 } = require('./model');

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', 'env', 'site-packages', '__pycache__', 'dist', 'build', 'out',
  '.next', '.nuxt', '.output', 'output', 'coverage', '.turbo', '.cache', 'vendor',
]);
const EXTENSIONS = Object.freeze({
  '.py': 'python', '.pyi': 'python',
  '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript',
});
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PROBE_BYTES = 64 * 1024 * 1024;
const MINIFIED_AVERAGE_LINE = 500;
const READ_CONCURRENCY = 16;
const MAX_NESTING = 8;
const GIT_ENV_DROP = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_NAMESPACE', 'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_PREFIX'];

/** A failure to read one file, with a short code: NOT_FOUND, OUTSIDE, NOT_FILE, TOO_LARGE, NOT_UTF8, ENCODING, IO. */
class ReadError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'ReadError';
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------
// Paths

/**
 * A path with forward slashes.
 * @param {string} p
 * @returns {string}
 */
function toPosix(p) {
  return String(p).replace(/\\/g, '/');
}

/**
 * The language of a source file from its extension, or null when it is not one we scan.
 * @param {string} rel
 * @returns {'python'|'javascript'|'typescript'|null}
 */
function languageOf(rel) {
  const ext = path.posix.extname(toPosix(rel)).toLowerCase();
  return Object.prototype.hasOwnProperty.call(EXTENSIONS, ext) ? EXTENSIONS[ext] : null;
}

/**
 * True when any folder in the path is one SPEC 4 always skips.
 * @param {string} rel
 * @returns {boolean}
 */
function inSkippedDir(rel) {
  const parts = toPosix(rel).split('/');
  parts.pop();
  return parts.some((part) => SKIP_DIRS.has(part));
}

/**
 * True for *.min.js (and .min.mjs / .min.cjs) names.
 * @param {string} rel
 * @returns {boolean}
 */
function isMinifiedName(rel) {
  return /\.min\.(?:js|mjs|cjs)$/i.test(rel);
}

/**
 * True when `target` is `root` or inside it (case-insensitive on Windows). A name that only starts
 * with two dots ('..cache') is inside; only a '..' step leaves the root.
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
function isInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === '' || (rel.split(/[\\/]/)[0] !== '..' && !path.isAbsolute(rel));
}

/**
 * The project-relative POSIX path of `p` (relative or absolute), or null when it leaves the root.
 * @param {string} root
 * @param {string} p
 * @returns {string|null}
 */
function normalizeRel(root, p) {
  if (typeof p !== 'string' || p === '') return null;
  const abs = path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p);
  if (!isInside(root, abs)) return null;
  const rel = toPosix(path.relative(path.resolve(root), abs));
  return rel === '' ? null : rel;
}

/**
 * Compares two strings by code unit, the same on every machine and locale.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareStrings(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// Listing

/**
 * The git program to run: its absolute path from PATH, or null when there is none. Only absolute
 * PATH folders count, and none inside the scanned folder. Windows looks in the current folder
 * before PATH when a bare name is started, so running plain 'git' from inside a project could start
 * a git.exe planted there; an absolute path never can.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} [root]  the scanned folder
 * @returns {string|null}
 */
function findGitProgram(env, root) {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const raw of String((key && env[key]) || '').split(path.delimiter)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1');
    if (!dir || !path.isAbsolute(dir) || (root && isInside(root, dir))) continue;
    const candidate = path.join(dir, name);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      if (root && isInside(fs.realpathSync(root), fs.realpathSync(candidate))) continue;
      return candidate;
    } catch {
      // not there, or not runnable: try the next folder
    }
  }
  return null;
}

/**
 * Runs one read-only git command and returns its stdout, or null when git fails or is missing.
 * It starts in git's own folder, so the project folder is never git's working folder.
 * @param {string|null} git  the program (findGitProgram)
 * @param {string[]} args
 * @param {AbortSignal} [signal]
 * @returns {Promise<Buffer|null>}
 */
function runGit(git, args, signal) {
  if (!git) return Promise.resolve(null);
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' };
  for (const name of Object.keys(env)) {
    if (GIT_ENV_DROP.includes(name.toUpperCase())) delete env[name];
  }
  const fullArgs = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false',
    '-c', 'core.quotePath=false', ...args];
  return new Promise((resolve) => {
    execFile(git, fullArgs, {
      cwd: path.dirname(git), encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024, windowsHide: true, timeout: 120000, env, signal,
    }, (error, stdout) => resolve(error ? null : stdout));
  });
}

/**
 * Splits NUL-separated git output into POSIX paths.
 * @param {Buffer} stdout
 * @returns {string[]}
 */
function splitNul(stdout) {
  return stdout.toString('utf8').split('\0').filter(Boolean).map(toPosix);
}

/**
 * Lists the work tree with git (tracked and untracked, minus ignored), or returns null when the
 * folder is not in a work tree. Submodules and nested repositories are listed by their own rules.
 * @param {string} root
 * @param {{git: string|null, signal?: AbortSignal}} ctx
 * @param {number} depth
 * @returns {Promise<string[]|null>}
 */
async function gitListFiles(root, ctx, depth) {
  const { git, signal } = ctx;
  const out = await runGit(git, ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z'], signal);
  if (signal) signal.throwIfAborted();
  if (out === null) return null;
  const entries = splitNul(out);
  const files = [];
  const nested = [];
  for (const entry of entries) {
    if (entry.endsWith('/')) nested.push(entry.slice(0, -1));
    else files.push(entry);
  }
  const staged = await runGit(git, ['-C', root, 'ls-files', '-s', '-z'], signal);
  if (staged) {
    for (const line of splitNul(staged)) {
      const m = /^160000 [0-9a-f]+ \d+\t(.+)$/.exec(line);
      if (m) nested.push(m[1]);
    }
  }
  const nestedSet = new Set(nested);
  const result = files.filter((f) => !nestedSet.has(f));
  for (const dir of [...nestedSet].sort(compareStrings)) {
    if (inSkippedDir(dir + '/x') || depth >= MAX_NESTING) continue;
    const abs = path.join(root, dir);
    let stat;
    try { stat = await fsp.lstat(abs); } catch { continue; }
    if (!stat.isDirectory()) continue;
    const inner = await listPaths(abs, ctx, depth + 1);
    for (const f of inner.paths) result.push(`${dir}/${f}`);
  }
  return result;
}

/**
 * What a directory entry reported as a link really is. Windows lists every reparse point as a
 * link (OneDrive files, deduplicated files) while lstat reports only real symbolic links and
 * junctions as links, so lstat decides: links are skipped, anything else is read as usual.
 * @param {string} abs
 * @param {{lstat: Function}} fsImpl
 * @returns {Promise<'link'|'dir'|'file'|'other'>}
 */
async function linkEntryKind(abs, fsImpl) {
  try {
    const st = await fsImpl.lstat(abs);
    if (st.isSymbolicLink()) return 'link';
    if (st.isDirectory()) return 'dir';
    return st.isFile() ? 'file' : 'other';
  } catch {
    return 'other';
  }
}

/**
 * Walks the folder tree, skipping the always-skipped folders, symbolic links and junctions.
 * @param {string} root
 * @param {AbortSignal} [signal]
 * @param {{readdir: Function, lstat: Function}} [fsImpl]  the file system (tests pass a fake)
 * @returns {Promise<string[]>}
 */
async function walkFiles(root, signal, fsImpl = fsp) {
  const result = [];
  const stack = [''];
  while (stack.length) {
    if (signal) signal.throwIfAborted();
    const relDir = stack.pop();
    let entries;
    try {
      entries = await fsImpl.readdir(path.join(root, relDir), { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => compareStrings(a.name, b.name));
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      let kind = entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : 'other';
      if (entry.isSymbolicLink()) kind = await linkEntryKind(path.join(root, rel), fsImpl);
      if (kind === 'dir' && !SKIP_DIRS.has(entry.name)) stack.push(rel);
      else if (kind === 'file') result.push(rel);
    }
  }
  return result;
}

/**
 * Lists every path under root (git when in a work tree, else a walk), before extension filters.
 * @param {string} root
 * @param {{git: string|null, signal?: AbortSignal}} ctx
 * @param {number} [depth]
 * @returns {Promise<{paths: string[], source: 'git'|'walk'}>}
 */
async function listPaths(root, ctx, depth = 0) {
  const viaGit = await gitListFiles(root, ctx, depth);
  if (viaGit && viaGit.length) return { paths: viaGit, source: 'git' };
  return { paths: await walkFiles(root, ctx.signal), source: 'walk' };
}

/**
 * Lists the source files: supported extensions, not under an always-skipped folder, sorted.
 * The *.min.js, size and minified-content skips happen when reading, so a skipped file that looks
 * AI-related can still be reported.
 * `all` is every listed path outside the always-skipped folders (any extension).
 * @param {string} root
 * @param {{signal?: AbortSignal, env?: NodeJS.ProcessEnv}} [options]  env: where to find git (default process.env)
 * @returns {Promise<{files: string[], all: string[], source: 'git'|'walk'}>}
 */
async function listFiles(root, options = {}) {
  const absRoot = path.resolve(root);
  const git = findGitProgram(options.env || process.env, absRoot);
  const { paths, source } = await listPaths(absRoot, { git, signal: options.signal });
  const all = [...new Set(paths)].filter((rel) => !inSkippedDir(rel)).sort(compareStrings);
  return { files: all.filter((rel) => languageOf(rel)), all, source };
}

// ---------------------------------------------------------------------------------------------
// Reading

/**
 * Decodes UTF-8 bytes exactly. A leading BOM stays out of the text (it still counts in byte
 * offsets). Throws a ReadError NOT_UTF8 when the bytes are not valid UTF-8.
 * @param {Buffer|Uint8Array} bytes
 * @returns {{text: string, bom: boolean}}
 */
function decodeUtf8(bytes) {
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes);
    return { text, bom };
  } catch {
    throw new ReadError('NOT_UTF8', 'The file is not valid UTF-8 text, so it was not read.');
  }
}

// ---------------------------------------------------------------------------------------------
// Python coding declarations (PEP 263), exactly as CPython reads them

// Python codecs whose names mean UTF-8 text (module: aliases).
const PY_UTF8_CODECS = { utf_8: 'cp65001 u8 utf utf8 utf8_ucs2 utf8_ucs4', utf_8_sig: '' };
// Python codecs that decode every ASCII byte to itself and keep no state between bytes (module:
// aliases), so a pure-ASCII file that declares one has the same text as UTF-8. Generated from
// CPython 3.12.15: every name passes codecs.lookup, and bytes(range(128)).decode(name) is the
// identity. Left out on purpose: utf_7, hz, iso2022_*, unicode_escape and raw_unicode_escape (they
// turn some ASCII sequences into other text), idna, punycode, charmap, undefined, mbcs and oem
// (the last two depend on the machine), EBCDIC pages, cp864, shift_jis_2004 and shift_jisx0213.
const PY_ASCII_CODECS = {
  ascii: '646 ansi_x3.4_1968 ansi_x3.4_1986 ansi_x3_4_1968 cp367 csascii ibm367 iso646_us iso_646.irv_1991 iso_ir_6 us us_ascii',
  big5: 'big5_tw csbig5 x_mac_trad_chinese',
  big5hkscs: 'big5_hkscs hkscs',
  cp1006: '',
  cp1125: '1125 cp866u ibm1125 ruscii',
  cp1250: '1250 windows_1250',
  cp1251: '1251 windows_1251',
  cp1252: '1252 windows_1252',
  cp1253: '1253 windows_1253',
  cp1254: '1254 windows_1254',
  cp1255: '1255 windows_1255',
  cp1256: '1256 windows_1256',
  cp1257: '1257 windows_1257',
  cp1258: '1258 windows_1258',
  cp437: '437 cspc8codepage437 ibm437',
  cp720: '',
  cp737: '',
  cp775: '775 cspc775baltic ibm775',
  cp850: '850 cspc850multilingual ibm850',
  cp852: '852 cspcp852 ibm852',
  cp855: '855 csibm855 ibm855',
  cp856: '',
  cp857: '857 csibm857 ibm857',
  cp858: '858 csibm858 ibm858',
  cp860: '860 csibm860 ibm860',
  cp861: '861 cp_is csibm861 ibm861',
  cp862: '862 cspc862latinhebrew ibm862',
  cp863: '863 csibm863 ibm863',
  cp865: '865 csibm865 ibm865',
  cp866: '866 csibm866 ibm866',
  cp869: '869 cp_gr csibm869 ibm869',
  cp874: '',
  cp932: '932 ms932 ms_kanji mskanji',
  cp949: '949 ms949 uhc',
  cp950: '950 ms950',
  euc_jis_2004: 'euc_jis2004 eucjis2004 jisx0213',
  euc_jisx0213: 'eucjisx0213',
  euc_jp: 'eucjp u_jis ujis',
  euc_kr: 'euckr korean ks_c_5601 ks_c_5601_1987 ks_x_1001 ksc5601 ksx1001 x_mac_korean',
  gb18030: 'gb18030_2000',
  gb2312: 'chinese csiso58gb231280 euc_cn euccn eucgb2312_cn gb2312_1980 gb2312_80 iso_ir_58 x_mac_simp_chinese',
  gbk: '936 cp936 ms936',
  hp_roman8: 'cp1051 ibm1051 r8 roman8',
  iso8859_1: '',
  iso8859_10: 'csisolatin6 iso_8859_10 iso_8859_10_1992 iso_ir_157 l6 latin6',
  iso8859_11: 'iso_8859_11 iso_8859_11_2001 thai',
  iso8859_13: 'iso_8859_13 l7 latin7',
  iso8859_14: 'iso_8859_14 iso_8859_14_1998 iso_celtic iso_ir_199 l8 latin8',
  iso8859_15: 'iso_8859_15 l9 latin9',
  iso8859_16: 'iso_8859_16 iso_8859_16_2001 iso_ir_226 l10 latin10',
  iso8859_2: 'csisolatin2 iso_8859_2 iso_8859_2_1987 iso_ir_101 l2 latin2',
  iso8859_3: 'csisolatin3 iso_8859_3 iso_8859_3_1988 iso_ir_109 l3 latin3',
  iso8859_4: 'csisolatin4 iso_8859_4 iso_8859_4_1988 iso_ir_110 l4 latin4',
  iso8859_5: 'csisolatincyrillic cyrillic iso_8859_5 iso_8859_5_1988 iso_ir_144',
  iso8859_6: 'arabic asmo_708 csisolatinarabic ecma_114 iso_8859_6 iso_8859_6_1987 iso_ir_127',
  iso8859_7: 'csisolatingreek ecma_118 elot_928 greek greek8 iso_8859_7 iso_8859_7_1987 iso_ir_126',
  iso8859_8: 'csisolatinhebrew hebrew iso_8859_8 iso_8859_8_1988 iso_ir_138',
  iso8859_9: 'csisolatin5 iso_8859_9 iso_8859_9_1989 iso_ir_148 l5 latin5',
  johab: 'cp1361 ms1361',
  koi8_r: 'cskoi8r',
  koi8_t: '',
  koi8_u: '',
  kz1048: 'kz_1048 rk1048 strk1048_2002',
  latin_1: '8859 cp819 csisolatin1 ibm819 iso8859 iso8859_1 iso_8859_1 iso_8859_1_1987 iso_ir_100 l1 latin latin1',
  mac_arabic: '',
  mac_croatian: '',
  mac_cyrillic: 'maccyrillic',
  mac_farsi: '',
  mac_greek: 'macgreek',
  mac_iceland: 'maciceland',
  mac_latin2: 'mac_centeuro maccentraleurope maclatin2',
  mac_roman: 'macintosh macroman',
  mac_romanian: '',
  mac_turkish: 'macturkish',
  palmos: '',
  ptcp154: 'cp154 csptcp154 cyrillic_asian pt154',
  shift_jis: 'csshiftjis s_jis shiftjis sjis x_mac_japanese',
  tis_620: 'iso_ir_166 tis620 tis_620_0 tis_620_2529_0 tis_620_2529_1',
};

/**
 * Turns a { module: 'alias alias' } table into alias → module and the set of module names.
 * @param {...Object<string, string>} tables
 * @returns {{aliases: Map<string, string>, modules: Set<string>}}
 */
function codecIndex(...tables) {
  const aliases = new Map();
  const modules = new Set();
  for (const table of tables) {
    for (const [mod, names] of Object.entries(table)) {
      modules.add(mod);
      for (const alias of names.split(' ').filter(Boolean)) aliases.set(alias, mod);
    }
  }
  return { aliases, modules };
}

const PY_CODECS = codecIndex(PY_UTF8_CODECS, PY_ASCII_CODECS);
const PY_UTF8_MODULES = new Set(Object.keys(PY_UTF8_CODECS));

/**
 * The coding declaration CPython obeys, or null: a "coding[:=]name" comment on line 1, or on line 2
 * when line 1 holds only blanks or a comment. The comment must be the only thing on its line.
 * @param {string} text  the decoded file text (no BOM)
 * @returns {string|null}  the declared name, as written
 */
function pythonCodingCookie(text) {
  const lines = text.split(/\r\n|\r|\n/, 2);
  for (const line of lines) {
    const m = /^[ \t\f]*#[^]*?coding[:=][ \t]*([-\w.]+)/.exec(line);
    if (m) return m[1];
    if (!/^[ \t\f]*(?:#|$)/.test(line)) return null;
  }
  return null;
}

/**
 * CPython's get_normal_name(): the first 12 characters, lower-cased, '_' read as '-'; 'utf-8' and
 * 'utf-8-…' become 'utf-8', the latin-1 spellings become 'iso-8859-1', any other name is kept.
 * @param {string} name
 * @returns {string}
 */
function pythonNormalName(name) {
  const s = name.slice(0, 12).toLowerCase().replace(/_/g, '-');
  if (s === 'utf-8' || s.startsWith('utf-8-')) return 'utf-8';
  if (['latin-1', 'iso-8859-1', 'iso-latin-1'].includes(s) || /^(?:latin-1-|iso-8859-1-|iso-latin-1-)/.test(s)) return 'iso-8859-1';
  return name;
}

/**
 * The codec module Python's codecs.lookup() finds for a name, when it is in PY_CODECS; else null.
 * Normalising as CPython does: lower case, every run of characters other than letters, digits and
 * '.' becomes one '_'; then an alias (also with '.' read as '_'), then the name itself as a module.
 * @param {string} name
 * @returns {string|null}
 */
function pythonCodecModule(name) {
  const norm = String(name).toLowerCase().replace(/[^a-z0-9.]+/g, '_').replace(/^_+|_+$/g, '');
  const aliased = PY_CODECS.aliases.get(norm) || PY_CODECS.aliases.get(norm.replace(/\./g, '_'));
  for (const mod of aliased ? [aliased, norm] : [norm]) {
    if (mod && !mod.includes('.') && PY_CODECS.modules.has(mod)) return mod;
  }
  return null;
}

/**
 * The problem with a Python file's PEP 263 coding declaration, or null when Python reads the file
 * as the same text we decoded as UTF-8: no declaration, a UTF-8 one, or (on a pure-ASCII file) an
 * encoding that leaves ASCII unchanged. With a BOM, CPython accepts only a name it normalises to
 * 'utf-8' and refuses to run the file otherwise.
 * @param {Buffer} bytes
 * @param {string} text
 * @param {boolean} bom
 * @returns {string|null}
 */
function pythonEncodingProblem(bytes, text, bom) {
  const declared = pythonCodingCookie(text);
  if (declared === null) return null;
  const normal = pythonNormalName(declared);
  if (bom) {
    if (normal === 'utf-8') return null;
    return `Python refuses to run this file: it starts with a UTF-8 byte order mark but declares the ${declared} encoding.`;
  }
  if (normal === 'utf-8') return null;
  const mod = pythonCodecModule(normal);
  if (mod && (PY_UTF8_MODULES.has(mod) || isAscii(bytes))) return null;
  return `The file declares the ${declared} encoding; only UTF-8 files (or plain-ASCII files in an encoding that keeps ASCII as it is) can be read exactly.`;
}

/**
 * True when every byte is below 0x80.
 * @param {Buffer} bytes
 * @returns {boolean}
 */
function isAscii(bytes) {
  for (let i = 0; i < bytes.length; i++) if (bytes[i] > 0x7f) return false;
  return true;
}

/**
 * The file's line ending: the more common of CRLF and LF, the first one seen on a tie, LF when the
 * file has no line break.
 * @param {string} text
 * @returns {'\n'|'\r\n'}
 */
function detectNewline(text) {
  let crlf = 0;
  let lf = 0;
  let first = null;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
    const isCrlf = i > 0 && text.charCodeAt(i - 1) === 13;
    if (isCrlf) crlf++; else lf++;
    if (first === null) first = isCrlf ? '\r\n' : '\n';
  }
  if (crlf !== lf) return crlf > lf ? '\r\n' : '\n';
  return first || '\n';
}

/**
 * Average characters (code points) per line, line breaks not counted. A final line break does not
 * start a new line. 0 for an empty text.
 * @param {string} text
 * @returns {number}
 */
function averageLineLength(text) {
  if (text === '') return 0;
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  let chars = 0;
  for (const line of lines) chars += line.length - (line.match(/[\ud800-\udbff][\udc00-\udfff]/g) || []).length;
  return chars / lines.length;
}

/**
 * True when a JS/TS file looks minified or bundled: average line length above 500 characters.
 * Python files are never treated as minified (long one-line prompts are common there).
 * @param {string} rel
 * @param {string} text
 * @returns {boolean}
 */
function looksMinified(rel, text) {
  const language = languageOf(rel);
  return language !== 'python' && averageLineLength(text) > MINIFIED_AVERAGE_LINE;
}

/**
 * Reads one file inside root exactly: bytes, decoded text (BOM removed), sha256, line ending.
 * Refuses paths outside the root, links that lead outside it, folders, and files over `maxBytes`.
 * @param {string} root
 * @param {string} rel  project-relative (or absolute inside root)
 * @param {{maxBytes?: number, realRoot?: string}} [options]  realRoot: the root's real path, if known
 * @returns {Promise<{path: string, bytes: Buffer, text: string, sha256: string, newline: '\n'|'\r\n', bom: boolean, size: number}>}
 */
async function readSourceFile(root, rel, options = {}) {
  const maxBytes = options.maxBytes || MAX_FILE_BYTES;
  const norm = normalizeRel(root, rel);
  if (!norm) throw new ReadError('OUTSIDE', `${rel} is outside the project folder.`);
  const abs = path.join(path.resolve(root), norm);
  let stat;
  try {
    // The real path, so a link or junction anywhere on the way cannot lead outside the project.
    const real = await fsp.realpath(abs);
    const realRoot = options.realRoot || await fsp.realpath(root);
    if (!isInside(realRoot, real)) throw new ReadError('OUTSIDE', `${norm} leads outside the project folder.`);
    stat = await fsp.stat(real);
  } catch (error) {
    if (error instanceof ReadError) throw error;
    throw new ReadError(error.code === 'ENOENT' ? 'NOT_FOUND' : 'IO', `${norm} could not be opened (${error.code || error.message}).`);
  }
  if (!stat.isFile()) throw new ReadError('NOT_FILE', `${norm} is not a file.`);
  if (stat.size > maxBytes) throw new ReadError('TOO_LARGE', `${norm} is larger than ${formatBytes(maxBytes)}.`);
  let bytes;
  try {
    bytes = await fsp.readFile(abs);
  } catch (error) {
    throw new ReadError('IO', `${norm} could not be read (${error.code || error.message}).`);
  }
  return decodeRecord(norm, bytes);
}

/**
 * Builds the read result from raw bytes, applying the UTF-8 and Python encoding rules.
 * @param {string} rel
 * @param {Buffer} bytes
 * @returns {{path: string, bytes: Buffer, text: string, sha256: string, newline: '\n'|'\r\n', bom: boolean, size: number}}
 */
function decodeRecord(rel, bytes) {
  const { text, bom } = decodeUtf8(bytes);
  if (languageOf(rel) === 'python') {
    const problem = pythonEncodingProblem(bytes, text, bom);
    if (problem) throw new ReadError('ENCODING', problem);
  }
  return { path: rel, bytes, text, sha256: sha256(bytes), newline: detectNewline(text), bom, size: bytes.length };
}

/**
 * "2 MB", "3.4 MB", "850 KB".
 * @param {number} n
 * @returns {string}
 */
function formatBytes(n) {
  if (n >= 1024 * 1024) return `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

// ---------------------------------------------------------------------------------------------
// AI-candidate prefilter (SPEC 4.3), built from the catalog

const GENERIC_TOKENS = new Set([
  'run', 'invoke', 'ainvoke', 'chat', 'achat', 'generate', 'stream', 'astream', 'query', 'complete', 'clone', 'iter',
  'create', 'update', 'post', 'request', 'send', 'parse', 'batch', 'call', 'get', 'connect', 'completion',
  'acompletion', 'responses', 'aresponses', 'agent', 'Agent', 'Task', 'Client', 'fetch', 'axios', 'pull', 'edit',
  'extend', 'remix', 'run_sync', 'run_stream', 'stream_chat', 'astream_chat', 'run_stream_events', 'chat_stream',
  'chatStream', 'generateLegacy', 'streamLegacy', 'generateVNext', 'streamVNext', 'Runner',
]);

/**
 * Escapes a string for use inside a RegExp.
 * @param {string} s
 * @returns {string}
 */
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * Regex sources that detect an import of a Python module (and its submodules), including
 * `from parent import child` for a dotted name.
 * @param {string} pkg
 * @returns {string[]}
 */
function pythonImportSources(pkg) {
  const name = escapeRe(pkg);
  const sources = [
    `(?:^|[\\n;])[ \\t]*from[ \\t]+${name}(?:\\.[\\w.]+)?[ \\t]+import\\b`,
    `(?:^|[\\n;])[ \\t]*import[ \\t][^\\n#;]*\\b${name}\\b`,
  ];
  const dot = pkg.lastIndexOf('.');
  if (dot > 0) {
    const parent = escapeRe(pkg.slice(0, dot));
    const child = escapeRe(pkg.slice(dot + 1));
    sources.push(`(?:^|[\\n;])[ \\t]*from[ \\t]+${parent}[ \\t]+import[ \\t]*(?:\\([^)]*|[^\\n#;]*)\\b${child}\\b`);
  }
  return sources;
}

/**
 * The regex source that detects an import of an npm package (or a subpath) in JS/TS: from, a
 * side-effect import, dynamic import() and require(). '@scope/*' covers the whole scope.
 * @param {string} pkg
 * @returns {string}
 */
function jsImportSource(pkg) {
  // No capture groups or backreferences: these sources are joined into one alternation, where a
  // backreference would point at another pattern's group (and match empty).
  const name = pkg.endsWith('/*') ? `${escapeRe(pkg.slice(0, -2))}\\/[^'"\`/\\n]+` : escapeRe(pkg);
  return `(?:\\bfrom|\\brequire[ \\t]*\\(|\\bimport[ \\t]*\\(|\\bimport)[ \\t]*['"\`]${name}(?:\\/[^'"\`\\n]*)?['"\`]`;
}

/**
 * Regex source for an attribute chain a.b with optional whitespace, line continuations, `?.` and `!.`.
 * @param {string[]} tokens
 * @returns {string}
 */
function chainSource(tokens) {
  const gap = '(?:\\s|\\\\)*';
  return `\\b${tokens.map(escapeRe).join(`${gap}[?!]?${gap}\\.${gap}`)}\\b`;
}

/**
 * Collects the prefilter patterns for one language, in three tiers:
 * - strong: an AI package import, an AI API host or an AI API path;
 * - weak: the other signals SPEC 4.3 lists (method-chain tails, distinctive function and class names,
 *   event types, prompt keywords) plus chat-message roles and LangChain message tuples;
 * - generic: signals that say little on their own (imports of catalog.genericPackages such as boto3,
 *   and app-route paths such as api/chat).
 * @param {object} catalog
 * @param {'python'|'javascript'} key
 * @returns {{strong: Array<{label: string, source: string}>, weak: Array<{label: string, source: string}>, generic: Array<{label: string, source: string}>}}
 */
function prefilterPatterns(catalog, key) {
  const strong = [];
  const weak = [];
  const generic = [];
  const seen = new Set();
  const add = (list, label, source) => {
    if (seen.has(source)) return;
    seen.add(source);
    list.push({ label, source });
  };
  const genericPackages = new Set(((catalog.genericPackages || {})[key]) || []);
  const importSources = (pkg) => (key === 'python' ? pythonImportSources(pkg) : [jsImportSource(pkg)]);
  const packages = new Set();
  for (const entry of catalog[key] || []) for (const pkg of entry.packages || []) packages.add(pkg);
  for (const group of ((catalog.unsupported || {})[key]) || []) for (const pkg of group.packages) packages.add(pkg);
  for (const pkg of [...packages].sort(compareStrings)) {
    for (const source of importSources(pkg)) add(genericPackages.has(pkg) ? generic : strong, `import ${pkg}`, source);
  }
  for (const entry of catalog[key] || []) {
    for (const matcher of [entry.match, ...(entry.alsoMatch || [])]) addMatcherPatterns(matcher, strong, weak, add);
  }
  for (const p of catalog.httpPaths || []) add(strong, `API path ${p}`, escapeRe(p));
  for (const p of catalog.httpPathsWeak || []) add(generic, `API path ${p}`, escapeRe(p));
  const keywords = (catalog.promptKeywords || []).map(escapeRe).join('|');
  if (keywords) {
    add(weak, 'prompt keyword', `(?:['"]|\\b)(?:${keywords})['"]?\\s*[:=](?!=)|\\.\\s*(?:${keywords})\\b`);
  }
  add(weak, 'chat message role', `\\brole['"]?\\s*[:=]\\s*['"](?:system|developer|user|assistant)['"]`);
  add(weak, 'message tuple', `[([]\\s*['"](?:system|human|user|ai|assistant)['"]\\s*,`);
  add(weak, 'model workflow node', `\\bclass_type['"]?\\s*:`);
  return { strong, weak, generic };
}

/**
 * Adds the prefilter patterns that one catalog matcher implies.
 * @param {object} matcher
 * @param {Array} strong
 * @param {Array} weak
 * @param {Function} add
 */
function addMatcherPatterns(matcher, strong, weak, add) {
  if (matcher.httpHosts) {
    for (const host of matcher.httpHosts) add(strong, `host ${host}`, escapeRe(host));
  } else if (matcher.methodChain) {
    const tokens = matcher.methodChain;
    if (tokens.length >= 2) add(weak, `.${tokens.slice(-2).join('.')}`, chainSource(tokens.slice(-2)));
    else if (!GENERIC_TOKENS.has(tokens[0])) add(weak, tokens[0], `\\b${escapeRe(tokens[0])}\\b`);
  } else if (matcher.callee || matcher.construct) {
    const parts = (matcher.callee || matcher.construct).split('.');
    for (const part of new Set([parts[0], parts[parts.length - 1]])) {
      if (!GENERIC_TOKENS.has(part) && !part.startsWith('$')) add(weak, part, `\\b${escapeRe(part)}\\b`);
    }
  } else if (matcher.eventObject) {
    add(weak, `event ${matcher.eventObject.value}`, `['"\`]${escapeRe(matcher.eventObject.value)}['"\`]`);
  }
}

/**
 * One RegExp that matches when any of the patterns does ('(?!)' never matches).
 * @param {Array<{source: string}>} patterns
 * @returns {RegExp}
 */
function anyOf(patterns) {
  return new RegExp(patterns.map((p) => `(?:${p.source})`).join('|') || '(?!)');
}

/**
 * Builds the AI-candidate prefilter from a catalog (tiers: prefilterPatterns).
 * - `isCandidate`: deliberately broad, any signal. The analyzers read these files.
 * - `isAiFile`: a strong or weak signal, so the file probably sends or builds a prompt. It becomes
 *   files[].ai, and the second reader reads these files even when the scanner found no call there.
 * - `isStrong`: the narrow test: an AI package import, an AI API host or an AI API path.
 * - `reasons`: the matching signals (for the CLI and tests).
 * @param {object} [catalog]
 * @returns {{isCandidate: Function, isAiFile: Function, isStrong: Function, reasons: Function}}  each (text, language)
 */
function buildPrefilter(catalog = defaultCatalog) {
  const compiled = {};
  for (const key of ['python', 'javascript']) {
    const { strong, weak, generic } = prefilterPatterns(catalog, key);
    compiled[key] = {
      strong: anyOf(strong),
      ai: anyOf([...strong, ...weak]),
      any: anyOf([...strong, ...weak, ...generic]),
      each: [...strong, ...weak, ...generic].map((p) => ({ label: p.label, re: new RegExp(p.source) })),
    };
  }
  const pick = (language) => compiled[language === 'python' ? 'python' : 'javascript'];
  return {
    isCandidate: (text, language) => pick(language).any.test(text),
    isAiFile: (text, language) => pick(language).ai.test(text),
    isStrong: (text, language) => pick(language).strong.test(text),
    reasons: (text, language) => pick(language).each.filter((p) => p.re.test(text)).map((p) => p.label),
  };
}

const defaultPrefilter = buildPrefilter(defaultCatalog);

/**
 * The 1-based line of the first import of `pkg` (or a submodule / subpath) in a source text, or 0.
 * Uses the same patterns as the prefilter.
 * @param {string} text
 * @param {string} pkg
 * @param {'python'|'javascript'|'typescript'} language
 * @returns {number}
 */
function findImportLine(text, pkg, language) {
  const sources = language === 'python' ? pythonImportSources(pkg) : [jsImportSource(pkg)];
  let best = -1;
  for (const source of sources) {
    const m = new RegExp(source).exec(text);
    if (!m) continue;
    let at = m.index;
    while (at < text.length && /[\n;\s]/.test(text[at])) at++;
    if (best === -1 || at < best) best = at;
  }
  if (best === -1) return 0;
  let line = 1;
  for (let i = 0; i < best; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) line++;
  }
  return line;
}

/**
 * The default prefilter: true when the text has any sign of AI use (SPEC 4.3).
 * @param {string} text
 * @param {'python'|'javascript'|'typescript'} language
 * @returns {boolean}
 */
function isAiCandidate(text, language) {
  return defaultPrefilter.isCandidate(text, language);
}

// ---------------------------------------------------------------------------------------------
// The project handed to the analyzers (SPEC 4.4)

/**
 * Turns a grep argument into a non-global RegExp. A string is a regex source; an invalid one is
 * searched as plain text.
 * @param {RegExp|string} pattern
 * @returns {RegExp}
 */
function toRegExp(pattern) {
  if (pattern instanceof RegExp) return new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  try {
    return new RegExp(String(pattern));
  } catch {
    return new RegExp(escapeRe(pattern));
  }
}

/**
 * Runs `worker` over items with limited concurrency, keeping results in item order.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

/**
 * Reads one listed file for the scan: the record when it can be scanned, or why it was skipped.
 * @param {string} root
 * @param {string} rel
 * @param {object} prefilter
 * @param {string} realRoot
 * @returns {Promise<{record?: object, skip?: {path: string, reason: string, detail: string, ai: boolean}, error?: {path: string, message: string}}>}
 */
async function readForScan(root, rel, prefilter, realRoot) {
  const language = languageOf(rel);
  let stat;
  try {
    stat = await fsp.lstat(path.join(root, rel));
  } catch {
    return {};
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return {};
  if (stat.size > MAX_FILE_BYTES) {
    const detail = `larger than ${formatBytes(MAX_FILE_BYTES)} (${formatBytes(stat.size)})`;
    let ai = true;
    if (stat.size <= MAX_PROBE_BYTES) {
      try {
        const probe = await readSourceFile(root, rel, { maxBytes: MAX_PROBE_BYTES, realRoot });
        ai = prefilter.isCandidate(probe.text, language);
      } catch {
        ai = true;
      }
    }
    return { skip: { path: rel, reason: 'too-large', detail, ai } };
  }
  let record;
  try {
    record = await readSourceFile(root, rel, { realRoot });
  } catch (error) {
    if (error.code === 'NOT_FOUND' || error.code === 'NOT_FILE') return {};
    return { error: { path: rel, message: error.message } };
  }
  if (isMinifiedName(rel)) {
    return { skip: { path: rel, reason: 'minified', detail: 'named *.min.js', ai: prefilter.isCandidate(record.text, language) } };
  }
  if (looksMinified(rel, record.text)) {
    const avg = Math.round(averageLineLength(record.text));
    return {
      skip: { path: rel, reason: 'minified', detail: `average line length ${avg} characters`, ai: prefilter.isCandidate(record.text, language) },
    };
  }
  record.language = language;
  record.candidate = prefilter.isCandidate(record.text, language);
  record.aiFile = record.candidate && prefilter.isAiFile(record.text, language);
  record.strong = record.aiFile && prefilter.isStrong(record.text, language);
  return { record };
}

/**
 * Lists and reads a project and returns the `project` object of SPEC 4.4, plus what was skipped
 * and what could not be read. Never throws for one bad file; throws only on abort or a missing root.
 * `allPaths` lists every file outside the always-skipped folders, of any type (for config files).
 * @param {string} root
 * @param {{signal?: AbortSignal, onProgress?: Function, catalog?: object, prefilter?: object}} [options]
 * @returns {Promise<{project: object, records: Map<string, object>, skipped: Array<object>, readErrors: Array<{path: string, message: string}>, allPaths: string[], source: 'git'|'walk'}>}
 */
async function openProject(root, options = {}) {
  const absRoot = path.resolve(root);
  const { signal } = options;
  const progress = throttle(options.onProgress);
  const stat = await fsp.stat(absRoot).catch(() => null);
  if (!stat || !stat.isDirectory()) throw new Error(`The folder ${absRoot} does not exist.`);
  const prefilter = options.prefilter || (options.catalog ? buildPrefilter(options.catalog) : defaultPrefilter);
  progress({ phase: 'listing', done: 0, total: 0 }, true);
  const listing = await listFiles(absRoot, { signal });
  if (signal) signal.throwIfAborted();
  const total = listing.files.length;
  progress({ phase: 'listing', done: total, total }, true);
  progress({ phase: 'reading', done: 0, total }, true);
  const realRoot = await fsp.realpath(absRoot);
  let done = 0;
  const results = await mapLimit(listing.files, READ_CONCURRENCY, async (rel) => {
    if (signal) signal.throwIfAborted();
    const result = await readForScan(absRoot, rel, prefilter, realRoot);
    done++;
    progress({ phase: 'reading', done, total, file: rel }, done === total);
    return result;
  });
  if (signal) signal.throwIfAborted();
  const records = new Map();
  const skipped = [];
  const readErrors = [];
  for (const r of results) {
    if (r.record) records.set(r.record.path, r.record);
    if (r.skip) skipped.push(r.skip);
    if (r.error) readErrors.push(r.error);
  }
  promoteImporters(records, options.catalog || defaultCatalog);
  const project = makeProject(absRoot, records);
  return { project, records, skipped, readErrors, allPaths: listing.all, source: listing.source };
}

/**
 * The one-word method names in a catalog language's method chains (run_sync, invoke, generate...):
 * on their own they are too common to mark a file as AI code.
 * @param {object} catalog
 * @param {'python'|'javascript'} key
 * @returns {string[]}
 */
function oneWordMethods(catalog, key) {
  const out = new Set();
  for (const e of catalog[key] || []) {
    for (const m of [e.match, ...(e.alsoMatch || [])]) if (m && m.methodChain && m.methodChain.length === 1) out.add(m.methodChain[0]);
  }
  return [...out].sort(compareStrings);
}

/**
 * The project modules a source file imports, as keys: Python dotted names (absolute, or resolved
 * from a relative import to a path), JS paths without extension (relative imports resolved, other
 * specifiers as written, minus an alias prefix such as '@/' or '~/').
 * @param {object} record
 * @returns {{dotted: string[], paths: string[]}}
 */
function importKeys(record) {
  const dotted = [];
  const paths = [];
  const dir = path.posix.dirname(record.path);
  if (record.language === 'python') {
    const re = /^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+\(?([^\n#]*)|^[ \t]*import[ \t]+([^\n#;]+)/gm;
    let m;
    while ((m = re.exec(record.text))) {
      if (m[4] !== undefined) {
        for (const part of m[4].split(',')) { const name = part.trim().split(/\s+/)[0]; if (name) dotted.push(name); }
        continue;
      }
      const names = m[3].split(',').map((s) => s.trim().split(/\s+/)[0]).filter((s) => /^\w+$/.test(s));
      if (m[1]) {
        let base = dir === '.' ? [] : dir.split('/');
        base = base.slice(0, Math.max(0, base.length - (m[1].length - 1)));
        const mod = [...base, ...(m[2] ? m[2].split('.') : [])].join('/');
        if (mod) paths.push(mod);
        for (const n of names) paths.push(mod ? `${mod}/${n}` : n);
      } else if (m[2]) {
        dotted.push(m[2]);
        for (const n of names) dotted.push(`${m[2]}.${n}`);
      }
    }
  } else {
    const re = /(?:\bfrom|\brequire[ \t]*\(|\bimport[ \t]*\(|\bimport)[ \t]*['"`]([^'"`\n]+)['"`]/g;
    let m;
    while ((m = re.exec(record.text))) {
      const spec = m[1];
      if (spec.startsWith('.')) paths.push(path.posix.normalize(path.posix.join(dir, spec)));
      else paths.push(spec.replace(/^(?:@|~|#)\//, ''));
    }
  }
  return { dotted, paths };
}

/**
 * A file whose only AI code is a one-word method on an object imported from AI code
 * (`digest_agent.run_sync(...)` with `digest_agent` made in agents.py, `agent.generate(...)`)
 * shows no sign of AI on its own, so the prefilter would leave it unread. This marks such files as
 * candidates: those that import (directly, or through files that only pass names on) from a
 * candidate file, and call one of the catalog's one-word methods. The analyzers then decide, by
 * the usual rules, whether a call there sends a prompt.
 * @param {Map<string, object>} records
 * @param {object} catalog
 */
function promoteImporters(records, catalog) {
  const all = [...records.values()];
  if (!all.some((r) => r.candidate)) return;
  const methodRe = {};
  for (const key of ['python', 'javascript']) {
    const words = oneWordMethods(catalog, key);
    methodRe[key] = words.length ? new RegExp(`\\.\\s*(?:${words.map(escapeRe).join('|')})\\s*\\(`) : null;
  }
  const stem = (r) => (r.language === 'python'
    ? r.path.replace(/\.pyi?$/i, '').replace(/\/__init__$/, '')
    : r.path.replace(/\.[cm]?[jt]sx?$/i, '').replace(/\/index$/, ''));
  const related = new Set(all.filter((r) => r.candidate));
  const keysOf = new Map(all.map((r) => [r, importKeys(r)]));
  const pyDotted = new Set();
  const pathKeys = new Set();
  const addKeys = (r) => {
    const s = stem(r);
    pathKeys.add(s);
    if (r.language === 'python') {
      const parts = s.split('/');
      for (let i = 0; i < parts.length; i++) pyDotted.add(parts.slice(i).join('.'));
    }
  };
  related.forEach(addKeys);
  const importsRelated = (r) => {
    const { dotted, paths } = keysOf.get(r);
    if (dotted.some((d) => pyDotted.has(d))) return true;
    for (const p of paths) {
      if (pathKeys.has(p)) return true;
      if (r.language !== 'python' && !p.startsWith('.')) {
        for (const k of pathKeys) if (k.endsWith('/' + p)) return true;
      }
    }
    return false;
  };
  for (let round = 0; round < 6; round++) {
    let grew = false;
    for (const r of all) {
      if (related.has(r) || !importsRelated(r)) continue;
      related.add(r);
      addKeys(r);
      grew = true;
      const re = methodRe[r.language === 'python' ? 'python' : 'javascript'];
      if (!r.candidate && re && re.test(r.text)) r.candidate = true;
    }
    if (!grew) break;
  }
}

/**
 * Wraps onProgress so it fires at most every 40 ms (plus every forced event).
 * @param {Function} [fn]
 * @returns {(event: object, force?: boolean) => void}
 */
function throttle(fn) {
  if (typeof fn !== 'function') return () => {};
  let last = 0;
  return (event, force) => {
    const now = Date.now();
    if (!force && now - last < 40) return;
    last = now;
    try { fn(event); } catch { /* a progress listener must not break the scan */ }
  };
}

/**
 * The project object passed to analyzers (SPEC 4.4): files metadata, read(), list(), language(),
 * isCandidate(), grep(), plus exists(). All synchronous. read() serves scanned files from memory and
 * any other file inside the root from disk, once (text files the code loads, config files); it
 * throws a ReadError for a path outside the root, a missing file, a folder, a file over 2 MB or
 * text that is not UTF-8. grep() searches the scanned source files, in path order.
 * @param {string} root
 * @param {Map<string, object>} records
 * @returns {object}
 */
function makeProject(root, records) {
  const listed = [...records.keys()].sort(compareStrings);
  const extra = new Map();
  const files = listed.map((rel) => {
    const r = records.get(rel);
    return { path: rel, language: r.language, sha256: r.sha256, size: r.size, ai: r.aiFile };
  });
  const view = (r) => ({ path: r.path, bytes: r.bytes, text: r.text, sha256: r.sha256, newline: r.newline, bom: r.bom, size: r.size });
  return {
    root,
    files,
    list: () => listed.slice(),
    language: (rel) => languageOf(normalizeRel(root, rel) || ''),
    isCandidate: (rel) => {
      const r = records.get(normalizeRel(root, rel));
      return Boolean(r && r.candidate);
    },
    read: (rel) => {
      const norm = normalizeRel(root, rel);
      if (!norm) throw new ReadError('OUTSIDE', `${rel} is outside the project folder.`);
      if (records.has(norm)) return view(records.get(norm));
      if (!extra.has(norm)) extra.set(norm, readExtraSync(root, norm));
      const cached = extra.get(norm);
      if (cached instanceof Error) throw cached;
      return view(cached);
    },
    exists: (rel) => {
      const norm = normalizeRel(root, rel);
      if (!norm) return false;
      if (records.has(norm)) return true;
      try {
        const abs = path.join(root, norm);
        return isInside(fs.realpathSync(root), fs.realpathSync(abs)) && fs.statSync(abs).isFile();
      } catch {
        return false;
      }
    },
    grep: (pattern) => {
      const re = toRegExp(pattern);
      return listed.filter((rel) => re.test(records.get(rel).text));
    },
  };
}

/**
 * Reads a file that was not part of the scan (synchronously, for project.read), or returns the
 * ReadError so the next call fails the same way.
 * @param {string} root
 * @param {string} rel
 * @returns {object|ReadError}
 */
function readExtraSync(root, rel) {
  const abs = path.join(root, rel);
  try {
    if (!isInside(fs.realpathSync(root), fs.realpathSync(abs))) {
      return new ReadError('OUTSIDE', `${rel} leads outside the project folder.`);
    }
    const st = fs.statSync(abs);
    if (!st.isFile()) return new ReadError('NOT_FILE', `${rel} is not a file.`);
    if (st.size > MAX_FILE_BYTES) return new ReadError('TOO_LARGE', `${rel} is larger than ${formatBytes(MAX_FILE_BYTES)}.`);
    return decodeRecord(rel, fs.readFileSync(abs));
  } catch (error) {
    if (error instanceof ReadError) return error;
    return new ReadError(error.code === 'ENOENT' ? 'NOT_FOUND' : 'IO', `${rel} could not be read (${error.code || error.message}).`);
  }
}

module.exports = {
  SKIP_DIRS,
  EXTENSIONS,
  MAX_FILE_BYTES,
  MINIFIED_AVERAGE_LINE,
  ReadError,
  toPosix,
  languageOf,
  inSkippedDir,
  isMinifiedName,
  isInside,
  normalizeRel,
  compareStrings,
  findGitProgram,
  walkFiles,
  listFiles,
  decodeUtf8,
  pythonCodingCookie,
  pythonNormalName,
  pythonCodecModule,
  pythonEncodingProblem,
  detectNewline,
  averageLineLength,
  looksMinified,
  readSourceFile,
  buildPrefilter,
  isAiCandidate,
  findImportLine,
  openProject,
  makeProject,
};
