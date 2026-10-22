'use strict';

/**
 * Module resolution of our own (SPEC section 5, Names): relative paths, extensions and index
 * files, TypeScript's .js → .ts mapping, tsconfig.json / jsconfig.json `paths` and `baseUrl`
 * (with `extends`), and the export tables of ESM and CommonJS files.
 */

const path = require('node:path');
const { ts } = require('./parse');
const { normalizeRel } = require('./workspace');
const { inSkippedDir } = require('../files');

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const JS_TO_TS = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

/**
 * Splits "./x.md?raw" into its path and query.
 * @param {string} spec
 * @returns {{path: string, query: string}}
 */
function splitQuery(spec) {
  const q = spec.indexOf('?');
  return q < 0 ? { path: spec, query: '' } : { path: spec.slice(0, q), query: spec.slice(q + 1) };
}

/**
 * The package name of a bare specifier ("@scope/pkg/sub" → "@scope/pkg").
 * @param {string} spec
 * @returns {string}
 */
function packageName(spec) {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * Tries a path as a code file, then as a folder with an index file.
 * @param {object} ws  Workspace
 * @param {string} p   normalised project-relative path
 * @returns {string|null}
 */
function resolveFileOrFolder(ws, p) {
  if (p === null) return null;
  const ext = path.posix.extname(p).toLowerCase();
  if (ext && ws.exists(p) && CODE_EXTENSIONS.includes(ext)) return p;
  if (JS_TO_TS[ext]) {
    const stem = p.slice(0, -ext.length);
    for (const alt of JS_TO_TS[ext]) if (ws.exists(stem + alt)) return stem + alt;
  }
  for (const e of CODE_EXTENSIONS) if (ws.exists(p + e)) return p + e;
  for (const e of CODE_EXTENSIONS) {
    const idx = p ? `${p}/index${e}` : `index${e}`;
    if (ws.exists(idx)) return idx;
  }
  if (ext && ws.exists(p)) return p;
  return null;
}

/**
 * Reads a tsconfig/jsconfig and the configs it extends; returns the effective baseUrl and paths.
 * @param {object} ws
 * @param {string} rel  the config file
 * @param {Set<string>} seen
 * @returns {{baseUrl: string|null, paths: object|null, pathsBase: string|null}|null}
 */
function readConfig(ws, rel, seen = new Set()) {
  if (seen.has(rel) || seen.size > 10) return null;
  seen.add(rel);
  const t = ws.readText(rel);
  if (!t) return null;
  const parsed = ts.parseConfigFileTextToJson(rel, t.text);
  if (!parsed.config || typeof parsed.config !== 'object') return null;
  const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
  let result = { baseUrl: null, paths: null, pathsBase: null };
  const ext = parsed.config.extends;
  for (const parent of Array.isArray(ext) ? ext : ext ? [ext] : []) {
    if (typeof parent !== 'string') continue;
    let parentRel = null;
    if (parent.startsWith('.')) {
      parentRel = normalizeRel(path.posix.join(dir, parent));
      if (parentRel && !parentRel.endsWith('.json') && !ws.exists(parentRel)) parentRel += '.json';
    } else {
      parentRel = normalizeRel(path.posix.join('node_modules', parent));
      if (parentRel && !parentRel.endsWith('.json')) parentRel = ws.exists(parentRel + '.json') ? parentRel + '.json' : `${parentRel}/tsconfig.json`;
    }
    const inherited = parentRel ? readConfig(ws, parentRel, seen) : null;
    if (inherited) result = { ...result, ...Object.fromEntries(Object.entries(inherited).filter(([, v]) => v !== null)) };
  }
  const co = parsed.config.compilerOptions || {};
  if (typeof co.baseUrl === 'string') result.baseUrl = normalizeRel(path.posix.join(dir, co.baseUrl));
  if (co.paths && typeof co.paths === 'object') {
    result.paths = co.paths;
    result.pathsBase = null;
    result.pathsConfigDir = dir;
  }
  if (result.paths) result.pathsBase = result.baseUrl !== null ? result.baseUrl : (result.pathsConfigDir || '');
  return result;
}

/**
 * The nearest tsconfig.json or jsconfig.json above a file, read once per folder.
 * @param {object} ws
 * @param {string} fromRel
 * @returns {object|null}
 */
function configFor(ws, fromRel) {
  if (!ws._configs) ws._configs = new Map();
  let dir = path.posix.dirname(fromRel);
  const visited = [];
  for (;;) {
    const d = dir === '.' ? '' : dir;
    if (ws._configs.has(d)) { const c = ws._configs.get(d); visited.forEach((v) => ws._configs.set(v, c)); return c; }
    visited.push(d);
    for (const name of ['tsconfig.json', 'jsconfig.json']) {
      const rel = d ? `${d}/${name}` : name;
      if (ws.exists(rel)) {
        const c = readConfig(ws, rel);
        visited.forEach((v) => ws._configs.set(v, c));
        return c;
      }
    }
    if (d === '') break;
    dir = path.posix.dirname(d);
  }
  visited.forEach((v) => ws._configs.set(v, null));
  return null;
}

/**
 * Tries tsconfig `paths` for a bare specifier (the pattern with the longest prefix wins).
 * @param {object} ws
 * @param {object} config
 * @param {string} spec
 * @returns {string|null}
 */
function resolveWithPaths(ws, config, spec) {
  if (!config || !config.paths) return null;
  let best = null;
  for (const [pattern, targets] of Object.entries(config.paths)) {
    const star = pattern.indexOf('*');
    if (star < 0) {
      if (pattern === spec && (!best || best.prefix.length < pattern.length + 1)) best = { pattern, targets, matched: '', prefix: pattern + '\0' };
      continue;
    }
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (spec.length >= prefix.length + suffix.length && spec.startsWith(prefix) && spec.endsWith(suffix)) {
      if (!best || prefix.length > best.prefix.length) {
        best = { pattern, targets, matched: spec.slice(prefix.length, spec.length - suffix.length), prefix };
      }
    }
  }
  if (!best || !Array.isArray(best.targets)) return null;
  for (const target of best.targets) {
    if (typeof target !== 'string') continue;
    const sub = target.replace('*', best.matched);
    const resolved = resolveFileOrFolder(ws, normalizeRel(path.posix.join(config.pathsBase || '', sub)));
    if (resolved) return resolved;
  }
  return null;
}

/**
 * Resolves an import specifier from a project file.
 * @param {object} ws
 * @param {string} fromRel
 * @param {string} spec
 * @returns {{kind: 'file', rel: string, query: string}|{kind: 'package', name: string, spec: string}|{kind: 'missing', spec: string}}
 */
function resolveModule(ws, fromRel, spec) {
  if (!ws._modules) ws._modules = new Map();
  const key = `${path.posix.dirname(fromRel)}\0${spec}`;
  if (ws._modules.has(key)) return ws._modules.get(key);
  const result = resolveUncached(ws, fromRel, spec);
  ws._modules.set(key, result);
  return result;
}

/**
 * @param {object} ws
 * @param {string} fromRel
 * @param {string} spec
 * @returns {object}
 */
function resolveUncached(ws, fromRel, spec) {
  const { path: p, query } = splitQuery(String(spec));
  const dir = path.posix.dirname(fromRel) === '.' ? '' : path.posix.dirname(fromRel);
  if (p.startsWith('./') || p.startsWith('../') || p === '.' || p === '..') {
    const joined = normalizeRel(path.posix.join(dir, p));
    if (joined === null) return { kind: 'missing', spec, outside: true };
    if (query) return ws.exists(joined) ? { kind: 'file', rel: joined, query } : { kind: 'missing', spec };
    const rel = resolveFileOrFolder(ws, joined);
    return rel ? { kind: 'file', rel, query } : { kind: 'missing', spec };
  }
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return { kind: 'missing', spec, outside: true };
  if (p.startsWith('node:')) return { kind: 'package', name: p, spec };
  const config = configFor(ws, fromRel);
  const viaPaths = resolveWithPaths(ws, config, p);
  if (viaPaths) return { kind: 'file', rel: viaPaths, query };
  if (config && config.baseUrl !== null && config.baseUrl !== undefined) {
    const viaBase = query ? normalizeRel(path.posix.join(config.baseUrl, p)) : resolveFileOrFolder(ws, normalizeRel(path.posix.join(config.baseUrl, p)));
    if (viaBase && ws.exists(viaBase)) return { kind: 'file', rel: viaBase, query };
  }
  const local = workspacePackageFile(ws, p);
  if (local) return { kind: 'file', rel: local, query };
  return { kind: 'package', name: packageName(p), spec };
}

// ---------------------------------------------------------------------------------------------
// Monorepo workspace packages

/**
 * The project file a bare import of a workspace package runs (`import { ask } from '@acme/llm'`,
 * where packages/llm/package.json is named @acme/llm and the root package.json `workspaces` or
 * pnpm-workspace.yaml lists its folder: the package manager links it there). Null unless the
 * entry is a source file in the project: a built file (dist/...) is not the code shown, and an
 * entry that differs by condition (import vs require, main vs module) depends on the tool.
 * @param {object} ws
 * @param {string} spec
 * @returns {string|null}
 */
function workspacePackageFile(ws, spec) {
  const packages = workspacePackages(ws);
  const name = packageName(spec);
  const pkg = packages.get(name);
  if (!pkg) return null;
  const sub = spec.slice(name.length).replace(/^\//, '');
  let target;
  if (sub) {
    if (pkg.json.exports !== undefined) return null;   // subpath exports: not read
    target = resolveFileOrFolder(ws, normalizeRel(path.posix.join(pkg.dir, sub)));
  } else {
    const entry = packageEntry(pkg.json);
    if (entry === null) return null;
    target = resolveFileOrFolder(ws, normalizeRel(path.posix.join(pkg.dir, entry)));
  }
  if (!target || inSkippedDir(target) || !ws.listing().has(target)) return null;
  return target;
}

/**
 * The entry of a package.json, as Node and bundlers agree on it, or null when they may not.
 * @param {object} json
 * @returns {string|null}
 */
function packageEntry(json) {
  if (json.exports !== undefined) {
    let e = json.exports;
    if (e && typeof e === 'object' && !Array.isArray(e) && Object.keys(e).some((k) => k.startsWith('.'))) e = e['.'];
    const picks = new Set();
    const walk = (v, depth) => {
      if (typeof v === 'string') { picks.add(v); return; }
      if (!v || typeof v !== 'object' || Array.isArray(v) || depth > 4) { picks.add(null); return; }
      for (const [k, x] of Object.entries(v)) if (k !== 'types') walk(x, depth + 1);
    };
    walk(e, 0);
    return picks.size === 1 ? [...picks][0] : null;
  }
  const main = typeof json.main === 'string' ? json.main : null;
  const mod = typeof json.module === 'string' ? json.module : null;
  if (main && mod && normalizeRel(main) !== normalizeRel(mod)) return null;
  return main || mod || 'index';
}

/**
 * The workspace packages of the project: name → { dir, json }, for every package.json in a
 * folder that the root package.json `workspaces` (or pnpm-workspace.yaml) lists.
 * @param {object} ws
 * @returns {Map<string, {dir: string, json: object}>}
 */
function workspacePackages(ws) {
  if (ws._workspacePackages) return ws._workspacePackages;
  const out = new Map();
  ws._workspacePackages = out;
  const patterns = workspacePatterns(ws);
  if (!patterns.length) return out;
  const dirs = new Set();
  for (const rel of ws.listing()) for (let d = path.posix.dirname(rel); d && d !== '.'; d = path.posix.dirname(d)) dirs.add(d);
  for (const dir of [...dirs].sort()) {
    if (inSkippedDir(`${dir}/package.json`) || !patterns.some((re) => re.test(dir))) continue;
    const json = readJson(ws, `${dir}/package.json`);
    if (!json || typeof json.name !== 'string') continue;
    if (out.has(json.name)) { out.set(json.name, { dir: null, json: {} }); continue; }   // two packages of one name: not guessed
    out.set(json.name, { dir, json });
  }
  for (const [k, v] of out) if (v.dir === null) out.delete(k);
  return out;
}

/**
 * The workspace folder patterns as regular expressions ('packages/*', 'apps/**', 'tools/cli').
 * @param {object} ws
 * @returns {RegExp[]}
 */
function workspacePatterns(ws) {
  const globs = [];
  const root = readJson(ws, 'package.json');
  const w = root && root.workspaces;
  if (Array.isArray(w)) globs.push(...w);
  else if (w && Array.isArray(w.packages)) globs.push(...w.packages);
  const pnpm = ws.readText('pnpm-workspace.yaml');
  if (pnpm) {
    let inPackages = false;
    for (const line of pnpm.text.split(/\r?\n/)) {
      if (/^packages\s*:/.test(line)) { inPackages = true; continue; }
      if (inPackages && /^\S/.test(line)) inPackages = false;
      const m = inPackages && /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(line);
      if (m) globs.push(m[1]);
    }
  }
  return globs.filter((g) => typeof g === 'string' && !g.startsWith('!')).map((g) => {
    const clean = g.replace(/^\.\//, '').replace(/\/+$/, '');
    const re = clean.split('/').map((part) => (part === '**' ? '.*' : part.split('*').map(escapeRe).join('[^/]*'))).join('/');
    return new RegExp(`^${re}$`);
  });
}

/**
 * A project JSON file, parsed, or null.
 * @param {object} ws
 * @param {string} rel
 * @returns {object|null}
 */
function readJson(ws, rel) {
  const t = ws.readText(rel);
  if (!t) return null;
  try {
    return JSON.parse(t.text);
  } catch {
    return null;
  }
}

/**
 * @param {string} s
 * @returns {string}
 */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------------------------
// Export tables

/**
 * The name of a property-like node, or null when computed.
 * @param {import('typescript').PropertyName} name
 * @returns {string|null}
 */
function propName(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

/**
 * True for `module.exports` (and `module['exports']`).
 * @param {import('typescript').Expression} e
 * @returns {boolean}
 */
function isModuleExports(e) {
  if (ts.isPropertyAccessExpression(e)) return ts.isIdentifier(e.expression) && e.expression.text === 'module' && e.name.text === 'exports';
  if (ts.isElementAccessExpression(e)) return ts.isIdentifier(e.expression) && e.expression.text === 'module'
    && ts.isStringLiteral(e.argumentExpression) && e.argumentExpression.text === 'exports';
  return false;
}

/**
 * For `exports.X` / `module.exports.X` / `exports['X']`, the name X; else null.
 * @param {import('typescript').Expression} e
 * @returns {string|null}
 */
function cjsMemberName(e) {
  if (!(ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e))) return null;
  const obj = e.expression;
  const isExportsObj = (ts.isIdentifier(obj) && obj.text === 'exports') || isModuleExports(obj);
  if (!isExportsObj) return null;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return ts.isStringLiteral(e.argumentExpression) ? e.argumentExpression.text : null;
}

/**
 * Builds the export table of a file once:
 *   named: name → { kind: 'decl', decl } | { kind: 'local', local } | { kind: 'reexport', module, name } | { kind: 'expr', node } | { kind: 'namespace', module }
 *   stars: specifiers of `export * from`
 *   default: like a named entry, or null
 *   cjs: { replaced: node|null (the last module.exports = ...), members: name → node[] } — writes to
 *        exports.X before a replacement are dropped, as Node does.
 *        cjs.dynamic: names written somewhere other than a top-level statement (in a branch, a
 *        function...); cjs.dynamicAll: module.exports replaced or changed in a way that is not one
 *        plain top-level statement (Object.assign(module.exports, ...), a computed key...).
 * @param {object} fi  FileInfo
 * @returns {object}
 */
function exportsOf(fi) {
  if (fi._exports) return fi._exports;
  const table = {
    named: new Map(), stars: [], default: null, esm: false,
    cjs: { replaced: null, members: new Map(), any: false, dynamic: new Set(), dynamicAll: false },
  };
  const sf = fi.sf;
  for (const st of sf.statements) {
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) || [] : [];
    const isExport = mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (isExport) table.esm = true;
    if (ts.isVariableStatement(st) && isExport) {
      for (const d of st.declarationList.declarations) {
        collectPatternNames(d.name, (n) => table.named.set(n, { kind: 'local', local: n }));
      }
    } else if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && isExport) {
      if (isDefault) table.default = st.name ? { kind: 'local', local: st.name.text } : { kind: 'decl', decl: st };
      else if (st.name) table.named.set(st.name.text, { kind: 'local', local: st.name.text });
    } else if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
      table.esm = true;
      const module = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
      if (!st.exportClause) {
        if (module) table.stars.push(module);
      } else if (ts.isNamespaceExport(st.exportClause)) {
        table.named.set(st.exportClause.name.text, { kind: 'namespace', module });
      } else {
        for (const el of st.exportClause.elements) {
          if (el.isTypeOnly) continue;
          const exported = el.name.text;
          const local = el.propertyName ? el.propertyName.text : el.name.text;
          const entry = module ? { kind: 'reexport', module, name: local } : { kind: 'local', local };
          if (exported === 'default') table.default = entry;
          else table.named.set(exported, entry);
        }
      }
    } else if (ts.isExportAssignment(st)) {
      table.esm = true;
      if (st.isExportEquals) table.cjs.replaced = st.expression;
      else table.default = { kind: 'expr', node: st.expression };
    } else if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression)
      && st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const { left, right } = st.expression;
      if (isModuleExports(left)) {
        table.cjs.replaced = right;
        table.cjs.members = new Map();
        table.cjs.any = true;
        continue;
      }
      const name = cjsMemberName(left);
      if (name !== null) {
        const viaExportsAlias = ts.isIdentifier(left.expression) && left.expression.text === 'exports';
        if (table.cjs.replaced && viaExportsAlias) continue;   // exports.x after module.exports = ... is lost
        if (!table.cjs.members.has(name)) table.cjs.members.set(name, []);
        table.cjs.members.get(name).push(right);
        table.cjs.any = true;
      }
    }
  }
  markDynamicExports(sf, table);
  fi._exports = table;
  return table;
}

/**
 * Finds the CommonJS export writes exportsOf's top-level pass cannot read exactly: a write to
 * exports.X / module.exports.X / module.exports that is not itself a top-level statement, a
 * computed key, or exports handed to a function (Object.assign(module.exports, ...)).
 * @param {import('typescript').SourceFile} sf
 * @param {object} table
 */
function markDynamicExports(sf, table) {
  const topLevel = new Set(sf.statements.filter((st) => ts.isExpressionStatement(st)).map((st) => st.expression));
  const isExportsRoot = (e) => (ts.isIdentifier(e) && e.text === 'exports') || isModuleExports(e);
  const visit = (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      const left = n.left;
      const plain = topLevel.has(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      if (isModuleExports(left)) {
        if (!plain) { table.cjs.dynamicAll = true; table.cjs.any = true; }
      } else if ((ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) && isExportsRoot(left.expression)) {
        const name = cjsMemberName(left);
        if (name === null) table.cjs.dynamicAll = true;
        else if (!plain) table.cjs.dynamic.add(name);
        table.cjs.any = true;
      }
    } else if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && (n.arguments || []).some((a) => isExportsRoot(a))) {
      const define = ts.isCallExpression(n) && n.expression.getText(sf) === 'Object.defineProperty' && isExportsRoot(n.arguments[0])
        && n.arguments[1] && ts.isStringLiteralLike(n.arguments[1]) ? n.arguments[1].text : null;
      if (define === '__esModule') { /* the interop flag compiled TypeScript sets: no export */ } else if (define !== null) {
        table.cjs.dynamic.add(define);
      } else {
        table.cjs.dynamicAll = true;
      }
      table.cjs.any = true;
    } else if (ts.isDeleteExpression(n) && (ts.isPropertyAccessExpression(n.expression) || ts.isElementAccessExpression(n.expression))
      && isExportsRoot(n.expression.expression)) {
      table.cjs.dynamicAll = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

/**
 * Every identifier a binding pattern declares.
 * @param {import('typescript').BindingName} name
 * @param {(n: string) => void} add
 */
function collectPatternNames(name, add) {
  if (ts.isIdentifier(name)) { add(name.text); return; }
  for (const el of name.elements) if (!ts.isOmittedExpression(el)) collectPatternNames(el.name, add);
}

module.exports = {
  CODE_EXTENSIONS,
  splitQuery,
  packageName,
  resolveModule,
  resolveFileOrFolder,
  configFor,
  exportsOf,
  propName,
  isModuleExports,
  cjsMemberName,
};
