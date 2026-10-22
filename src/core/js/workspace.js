'use strict';

/**
 * Read-only access to the scanned project for the JS analyzer, through the `project` object
 * of SPEC section 4 (never the file system directly), with parse and read caches.
 */

const path = require('node:path');
const model = require('../model');
const { parseJs, isJsFile, languageOf, syntaxErrors } = require('./parse');

/**
 * Normalises a project-relative path: forward slashes, no "./", no ".." escaping the root.
 * @param {string} rel
 * @returns {string|null}  null when the path leaves the project
 */
function normalizeRel(rel) {
  const p = path.posix.normalize(String(rel).replace(/\\/g, '/'));
  if (p === '..' || p.startsWith('../') || path.posix.isAbsolute(p)) return null;
  return p === '.' ? '' : p.replace(/^\.\//, '');
}

class Workspace {
  /**
   * @param {object} project  { root, files, read(rel), list(), language(rel), isCandidate(rel), grep(regex) }
   */
  constructor(project) {
    this.project = project;
    this.files = new Map();
    this.texts = new Map();
    this.listed = null;
  }

  /** @returns {Set<string>} every listed project file */
  listing() {
    if (this.listed) return this.listed;
    let list = [];
    try {
      if (typeof this.project.list === 'function') list = this.project.list() || [];
      else if (Array.isArray(this.project.files)) list = this.project.files.map((f) => f.path);
    } catch {
      list = [];
    }
    this.listed = new Set(list.map((r) => normalizeRel(typeof r === 'string' ? r : r.path)).filter((r) => r !== null));
    return this.listed;
  }

  /**
   * Reads any project file as text (a text file a prompt is read from, package.json, tsconfig).
   * @param {string} rel
   * @returns {{rel: string, text: string, bytes: Buffer, bom: boolean, newline: string, validUtf8: boolean}|null}
   */
  readText(rel) {
    const r = normalizeRel(rel);
    if (r === null || r === '') return null;
    if (this.texts.has(r)) return this.texts.get(r);
    let out = null;
    try {
      const got = this.project.read(r);
      if (got && (got.bytes || typeof got.text === 'string')) {
        const bytes = got.bytes ? Buffer.from(got.bytes) : Buffer.from(got.text, 'utf8');
        const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
        const text = typeof got.text === 'string' ? got.text.replace(/^\uFEFF/, '') : bytes.subarray(bom ? 3 : 0).toString('utf8');
        const validUtf8 = Buffer.from(text, 'utf8').equals(bytes.subarray(bom ? 3 : 0));
        const newline = got.newline === '\r\n' || got.newline === '\n' ? got.newline : (/\r\n/.test(text) ? '\r\n' : '\n');
        out = { rel: r, text, bytes, bom, newline, validUtf8, sha256: got.sha256 || model.sha256(bytes) };
      }
    } catch {
      out = null;
    }
    this.texts.set(r, out);
    return out;
  }

  /**
   * True when a project file exists (listed, or readable).
   * @param {string} rel
   * @returns {boolean}
   */
  exists(rel) {
    const r = normalizeRel(rel);
    if (r === null || r === '') return false;
    if (this.listing().has(r)) return true;
    return this.readText(r) !== null;
  }

  /**
   * A parsed JS/TS file, cached.
   * @param {string} rel
   * @returns {object|null}  FileInfo, or null when it cannot be read or is not JS/TS
   */
  file(rel) {
    const r = normalizeRel(rel);
    if (r === null || !isJsFile(r)) return null;
    if (this.files.has(r)) return this.files.get(r);
    const t = this.readText(r);
    let fi = null;
    if (t) {
      const sf = parseJs(t.text, r);
      fi = {
        rel: r, text: t.text, bom: t.bom, newline: t.newline, validUtf8: t.validUtf8, sha256: t.sha256,
        sf, map: model.createOffsetMap(t.text, { bom: t.bom }), language: languageOf(r),
        errors: syntaxErrors(sf),
      };
    }
    this.files.set(r, fi);
    return fi;
  }

  /**
   * Files whose text matches `regex` (project.grep when present, else a scan of listed JS files).
   * @param {RegExp} regex
   * @returns {string[]}
   */
  grep(regex) {
    try {
      if (typeof this.project.grep === 'function') {
        return (this.project.grep(regex) || []).map((r) => normalizeRel(r)).filter((r) => r !== null);
      }
    } catch {
      /* fall back to scanning */
    }
    const out = [];
    for (const r of this.listing()) {
      if (!isJsFile(r)) continue;
      const t = this.readText(r);
      regex.lastIndex = 0;
      if (t && regex.test(t.text)) out.push(r);
    }
    return out;
  }

  /**
   * Whether the prefilter marks a file as an AI candidate (true when the project cannot say).
   * @param {string} rel
   * @returns {boolean}
   */
  isCandidate(rel) {
    try {
      if (typeof this.project.isCandidate === 'function') return Boolean(this.project.isCandidate(rel));
    } catch {
      return true;
    }
    return true;
  }
}

module.exports = { Workspace, normalizeRel };
