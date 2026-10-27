'use strict';

// The Python view of a scanned project: parsed modules (cached for one scan), import
// resolution against the project root, its src/ folder and package folders, and read-only
// access to text files the code loads. Nothing here writes anywhere.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parsePythonSync, firstErrorNode } = require('./parse');
const { OffsetMap, bomLength } = require('./offsets');
const { buildScopes } = require('./scopes');

const MAX_TEXT_FILE = 2 * 1024 * 1024;
const PROJECT_MARKERS = ['pyproject.toml', 'setup.cfg', 'setup.py'];
// Top-level names of the AI packages the catalog reads: never taken from a project folder found
// only through a sibling workspace member (a vendored copy must not hide the real SDK).
const SDK_TOPS = (() => {
  try {
    const cat = require('../catalog');
    const out = new Set();
    for (const e of cat.python || []) for (const p of e.packages || []) out.add(String(p).split('.')[0]);
    return out;
  } catch {
    return new Set();
  }
})();

/** A project path with forward slashes and no leading "./". @param {string} rel */
function normRel(rel) {
  return String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
}

/** The folder of a project path ("" at the root). @param {string} rel */
function posixDir(rel) {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
}

/** Joins and normalises project path parts ("a/./b/../c" -> "a/c"). @param {...string} parts */
function joinRel(...parts) {
  return path.posix.normalize(parts.filter((p) => p !== '').join('/')).replace(/^\.\//, '').replace(/^\.$/, '');
}

/**
 * The file's line ending, as core/files.js decides it: the more common of CRLF and LF, the first
 * one seen on a tie, LF when there is no line break.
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

function decodeUtf8(bytes) {
  try {
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return { ok: false };
  }
}

class PyProject {
  /**
   * @param {object} project  the scan's project object (SPEC 4)
   */
  constructor(project) {
    this.project = project;
    this.root = project.root;
    let list = [];
    try {
      if (typeof project.list === 'function') list = project.list();
      else if (Array.isArray(project.files)) list = project.files.map((f) => (typeof f === 'string' ? f : f.path));
    } catch {
      list = [];
    }
    this.allFiles = list.map(normRel).sort();
    this.fileSet = new Set(this.allFiles);
    this.dirSet = new Set();
    for (const f of this.allFiles) {
      for (let d = posixDir(f); d; d = posixDir(d)) this.dirSet.add(d);
    }
    this.modules = new Map();
    this.treeMods = new Map();
    this.textFiles = new Map();
  }

  /** Python source files of the project (stubs excluded). */
  pythonFiles() {
    return this.allFiles.filter((f) => f.endsWith('.py'));
  }

  isCandidate(rel) {
    try {
      return typeof this.project.isCandidate === 'function' ? Boolean(this.project.isCandidate(rel)) : true;
    } catch {
      return true;
    }
  }

  /** Files whose text matches `regex` (the project's grep, or a scan of Python files). */
  grep(regex) {
    if (typeof this.project.grep === 'function') {
      try {
        return this.project.grep(regex).map(normRel);
      } catch {
        // fall through to our own scan
      }
    }
    const out = [];
    for (const rel of this.pythonFiles()) {
      const r = this.readRaw(rel);
      if (r.ok && regex.test(r.text)) out.push(rel);
      regex.lastIndex = 0;
    }
    return out;
  }

  exists(rel) {
    if (this.fileSet.has(rel)) return true;
    return false;
  }

  readRaw(rel) {
    let r;
    try {
      r = this.project.read(rel);
    } catch (err) {
      return { ok: false, reason: 'could not read the file (' + (err && err.message ? err.message : 'error') + ')' };
    }
    if (!r) return { ok: false, reason: 'could not read the file' };
    const bytes = r.bytes ? Buffer.from(r.bytes) : Buffer.from(String(r.text || ''), 'utf8');
    let text = r.text;
    if (typeof text !== 'string') {
      const d = decodeUtf8(bytes);
      if (!d.ok) return { ok: false, reason: 'the file is not valid UTF-8' };
      text = d.text;
    }
    if (text.charCodeAt(0) === 0xfeff && bytes[0] === 0xef) text = text.slice(1);
    const bom = bomLength(bytes, text);
    if (Buffer.byteLength(text, 'utf8') + bom !== bytes.length) {
      return { ok: false, reason: 'the file is not valid UTF-8, so byte positions cannot be trusted' };
    }
    const sha256 = r.sha256 || crypto.createHash('sha256').update(bytes).digest('hex');
    return { ok: true, bytes, text, bom, sha256, newline: r.newline || detectNewline(text) };
  }

  /**
   * The parsed module for a project file, or { error } when it cannot be read.
   * @param {string} rel
   */
  module(rel) {
    rel = normRel(rel);
    if (this.modules.has(rel)) return this.modules.get(rel);
    const raw = this.readRaw(rel);
    if (!raw.ok) {
      const failed = { rel, error: raw.reason };
      this.modules.set(rel, failed);
      return failed;
    }
    let tree;
    try {
      tree = parsePythonSync(raw.text);
    } catch (err) {
      const failed = { rel, error: 'could not parse: ' + (err && err.message ? err.message : 'error') };
      this.modules.set(rel, failed);
      return failed;
    }
    const root = tree.rootNode;
    const offsets = new OffsetMap(raw.text, raw.bom);
    // firstErrorNode also finds a one-line string with a raw line break (tree-sitter accepts it)
    const errNode = firstErrorNode(root);
    const { moduleScope, scopes } = buildScopes(root, raw.text, moduleNameOf(rel));
    const mod = {
      rel,
      text: raw.text,
      bytes: raw.bytes,
      bom: raw.bom,
      sha256: raw.sha256,
      newline: raw.newline,
      offsets,
      tree,
      root,
      scopes,
      moduleScope,
      hasError: Boolean(errNode) || root.hasError,
      errorLine: errNode ? offsets.line(errNode.startIndex) : null,
      isPackage: /(^|\/)__init__\.py$/.test(rel),
      dir: posixDir(rel),
      cache: new Map(),
    };
    this.modules.set(rel, mod);
    this.treeMods.set(tree, mod);
    return mod;
  }

  /** The module a tree-sitter node belongs to. */
  modOfNode(node) {
    return this.treeMods.get(node.tree) || null;
  }

  /**
   * Resolves `from <dots><module> import ...` / `import <module>` seen in `fromMod`.
   * @returns {{ kind: 'project', rel: string } | { kind: 'namespace', dir: string } | { kind: 'external', name: string } | { kind: 'ambiguous', options: string[] } | { kind: 'missing', name: string }}
   */
  resolveModule(fromMod, module, level) {
    const parts = module ? module.split('.') : [];
    if (level > 0) {
      let base = fromMod.dir;
      for (let i = 1; i < level; i++) {
        if (base === '') return { kind: 'missing', name: '.'.repeat(level) + module };
        base = posixDir(base);
      }
      const found = this.findModuleAt(joinRel(base, ...parts));
      return found || { kind: 'missing', name: '.'.repeat(level) + module };
    }
    const results = new Map();
    const roots = this.importRoots(fromMod.dir);
    for (const r of roots) {
      const found = this.findModuleAt(joinRel(r, ...parts));
      if (found) results.set(found.kind === 'project' ? found.rel : found.dir, found);
    }
    if (results.size === 1) return [...results.values()][0];
    if (results.size > 1) {
      const projectHits = [...results.values()].filter((x) => x.kind === 'project');
      if (projectHits.length === 1) return projectHits[0];
      return { kind: 'ambiguous', options: [...results.keys()] };
    }
    // A sibling workspace member (uv, Poetry or pip -e): libs/prompts/pyproject.toml makes
    // libs/prompts/<pkg> (or its src/<pkg>) importable from every other member. Only a package or
    // module file counts, and a name two members define is ambiguous.
    if (parts.length && !SDK_TOPS.has(parts[0])) {
      for (const r of this.workspaceRoots()) {
        const found = this.findModuleAt(joinRel(r, ...parts));
        if (found && found.kind === 'project') results.set(found.rel, found);
      }
      if (results.size === 1) return [...results.values()][0];
      if (results.size > 1) return { kind: 'ambiguous', options: [...results.keys()] };
    }
    return { kind: 'external', name: module };
  }

  /**
   * Every folder of the project that holds pyproject.toml, setup.cfg or setup.py (a workspace
   * member), with its src/ when it has one. Sorted, so the order is the same on every machine.
   * @returns {string[]}
   */
  workspaceRoots() {
    if (this.wsRoots) return this.wsRoots;
    const out = [];
    for (const d of [...this.dirSet].sort()) {
      if (!PROJECT_MARKERS.some((m) => this.fileExists(d + '/' + m))) continue;
      out.push(d);
      if (this.dirSet.has(d + '/src')) out.push(d + '/src');
    }
    this.wsRoots = out;
    return out;
  }

  /**
   * The folders an absolute import may be found from, for a module in `dir`: the opened folder and
   * its src/; the importing script's own folder when it is not a package; the folder above the
   * importing file's top package (where `python -m pkg.mod` and scripts inside it start); and each
   * ancestor folder that holds pyproject.toml, setup.cfg or setup.py, with its src/ (a sub-project
   * of a folder opened above it). A name found from two of them is ambiguous, never guessed.
   * @param {string} dir  the importing module's folder
   * @returns {string[]}
   */
  importRoots(dir) {
    if (!this.rootsCache) this.rootsCache = new Map();
    if (this.rootsCache.has(dir)) return this.rootsCache.get(dir);
    const roots = [''];
    const add = (r) => { if (!roots.includes(r)) roots.push(r); };
    if (this.dirSet.has('src')) add('src');
    const isPackage = (d) => this.fileSet.has(d + '/__init__.py');
    if (dir && dir !== 'src' && !isPackage(dir)) add(dir);
    if (dir && isPackage(dir)) {
      let d = dir;
      while (d && isPackage(d)) d = posixDir(d);
      add(d);
    }
    for (let d = dir; d; d = posixDir(d)) {
      if (!PROJECT_MARKERS.some((m) => this.fileExists(d + '/' + m))) continue;
      add(d);
      if (this.dirSet.has(d + '/src')) add(d + '/src');
    }
    this.rootsCache.set(dir, roots);
    return roots;
  }

  /**
   * True when a project file exists, listed or not (pyproject.toml is not a code file).
   * @param {string} rel
   * @returns {boolean}
   */
  fileExists(rel) {
    if (this.fileSet.has(rel)) return true;
    try {
      return typeof this.project.exists === 'function' && Boolean(this.project.exists(rel));
    } catch {
      return false;
    }
  }

  /**
   * The module an import names at `target`, in CPython's order (FileFinder): a regular package
   * (target/__init__.py) first, then a module file (target.py), then a namespace package folder.
   * @param {string} target
   * @returns {{kind: 'project', rel: string}|{kind: 'namespace', dir: string}|null}
   */
  findModuleAt(target) {
    if (!target) {
      return this.fileSet.has('__init__.py') ? { kind: 'project', rel: '__init__.py' } : null;
    }
    if (this.fileSet.has(target + '/__init__.py')) return { kind: 'project', rel: target + '/__init__.py' };
    if (this.fileSet.has(target + '.py')) return { kind: 'project', rel: target + '.py' };
    if (this.dirSet.has(target)) return { kind: 'namespace', dir: target };
    return null;
  }

  /**
   * Reads a text file the code loads (prompt files). Read-only; must stay inside the root. Goes
   * through the scan's project.read(), which refuses links that lead outside the root.
   * @param {string} rel  project-relative path (may contain ..)
   * @returns {{ ok: true, rel: string, text: string, bytes: Buffer, bom: number, newline: string, sha256: string } | { ok: false, reason: string }}
   */
  readTextFile(rel) {
    const norm = joinRel(rel);
    if (!norm || norm.startsWith('../') || norm === '..' || path.isAbsolute(norm) || /^[A-Za-z]:/.test(norm)) {
      return { ok: false, reason: 'the file is outside the project' };
    }
    if (this.textFiles.has(norm)) return this.textFiles.get(norm);
    const result = typeof this.project.read === 'function' ? this.readThroughProject(norm) : this.readFromDisk(norm);
    this.textFiles.set(norm, result);
    return result;
  }

  readThroughProject(norm) {
    let r;
    try {
      r = this.project.read(norm);
    } catch (err) {
      const code = err && err.code;
      if (code === 'NOT_FOUND' || code === 'ENOENT') return { ok: false, reason: 'missing' };
      return { ok: false, reason: err && err.message ? err.message : 'the file could not be read' };
    }
    if (!r) return { ok: false, reason: 'missing' };
    const bytes = r.bytes ? Buffer.from(r.bytes) : Buffer.from(String(r.text || ''), 'utf8');
    if (bytes.length > MAX_TEXT_FILE) return { ok: false, reason: 'the file is larger than 2 MB' };
    let text = typeof r.text === 'string' ? r.text : null;
    if (text === null) {
      const d = decodeUtf8(bytes);
      if (!d.ok) return { ok: false, reason: 'the file is not UTF-8 text' };
      text = d.text;
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const bom = bomLength(bytes, text);
    if (Buffer.byteLength(text, 'utf8') + bom !== bytes.length) return { ok: false, reason: 'the file is not UTF-8 text' };
    return {
      ok: true, rel: norm, text, bytes, bom, newline: r.newline || detectNewline(text),
      sha256: r.sha256 || crypto.createHash('sha256').update(bytes).digest('hex'),
    };
  }

  readFromDisk(norm) {
    const abs = path.join(this.root, ...norm.split('/'));
    try {
      const realRoot = fs.realpathSync(this.root);
      const real = fs.realpathSync(abs);
      const relReal = path.relative(realRoot, real);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) return { ok: false, reason: 'the file is outside the project' };
      const st = fs.statSync(abs);
      if (!st.isFile()) return { ok: false, reason: 'not a file' };
      if (st.size > MAX_TEXT_FILE) return { ok: false, reason: 'the file is larger than 2 MB' };
      const bytes = fs.readFileSync(abs);
      const d = decodeUtf8(bytes);
      if (!d.ok) return { ok: false, reason: 'the file is not UTF-8 text' };
      let text = d.text;
      const bom = text.charCodeAt(0) === 0xfeff ? 3 : 0;
      if (bom) text = text.slice(1);
      return {
        ok: true, rel: norm, text, bytes, bom, newline: detectNewline(text),
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      };
    } catch {
      return { ok: false, reason: 'missing' };
    }
  }

  /**
   * For every attribute name, the Python files that mention `.name`, plus the files that call
   * setattr() / delattr() or touch __dict__ (they can set any attribute). A text pass, no parsing:
   * callers parse only these files to find real attribute writes.
   * @returns {{ byName: Map<string, Set<string>>, dynamic: Set<string> }}
   */
  attributeIndex() {
    if (this.attrIndex) return this.attrIndex;
    const byName = new Map();
    const dynamic = new Set();
    for (const rel of this.pythonFiles()) {
      const r = this.readRaw(rel);
      if (!r.ok) continue;
      const re = /\.\s*([\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*)/gu;
      let m;
      while ((m = re.exec(r.text))) {
        let set = byName.get(m[1]);
        if (!set) byName.set(m[1], (set = new Set()));
        set.add(rel);
      }
      if (/\b(?:setattr|delattr)\s*\(|__dict__/.test(r.text)) dynamic.add(rel);
    }
    this.attrIndex = { byName, dynamic };
    return this.attrIndex;
  }

  /** Frees every parsed tree (WASM memory). */
  release() {
    for (const mod of this.modules.values()) {
      if (mod.tree) {
        try { mod.tree.delete(); } catch { /* already freed */ }
      }
    }
    this.modules.clear();
    this.treeMods.clear();
  }
}

function moduleNameOf(rel) {
  return rel.replace(/\.pyi?$/, '').replace(/\/__init__$/, '').replace(/\//g, '.');
}

module.exports = { PyProject, normRel, posixDir, joinRel, detectNewline };
