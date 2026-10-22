'use strict';

/**
 * Wrapper functions (SPEC section 5): when a prompt depends on parameter P of the function F
 * around the call, every call of F in the project becomes its own call site, with P bound to
 * that call's argument, repeated up to 4 levels. F's own call site stays only when F is never
 * called, or when some calls cannot be seen: F passed around as a value (`f.call`, `f.apply`,
 * `f.bind`, a JSX element, a callback...), called with spread arguments, or (for a method) called
 * on a receiver the scanner cannot trace.
 */

const { ts } = require('./parse');
const scope = require('./scope');
const modules = require('./modules');
const { bindArguments, unwrap } = require('./resolve');
const { functionName, isMethodLike } = require('./naming');

const MAX_LEVELS = 4;

/** Browser and Node globals whose methods are the platform's own, never a project function. */
const PLATFORM_GLOBALS = new Set(['speechSynthesis', 'console', 'document', 'navigator', 'localStorage', 'sessionStorage',
  'performance', 'crypto', 'Math', 'JSON', 'Intl', 'Reflect', 'Atomics', 'Promise', 'Object', 'Array', 'Date', 'Number', 'String']);

/**
 * Escapes text for a RegExp.
 * @param {string} s
 * @returns {string}
 */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

class Wrappers {
  /**
   * @param {object} an  analyzer state ({ ws })
   * @param {object} ev  the Evaluator
   */
  constructor(an, ev) {
    this.an = an;
    this.ev = ev;
    this.callCache = new Map();
    this.reported = new Set();
  }

  /**
   * The context a site's slots are evaluated in, with every hop's parameters bound to the
   * arguments of the call one level out (hops are innermost first).
   * @param {object} site  { fi }
   * @param {Array<{fn: object, call: object, fi: object}>} hops
   * @returns {object}
   */
  contextFor(site, hops) {
    if (!hops.length) return this.ev.ctxFor(site.fi);
    let outer = this.ev.ctxFor(hops[hops.length - 1].fi);
    for (let i = hops.length - 1; i >= 0; i--) {
      const env = new Map(outer.env || []);
      bindArguments(env, hops[i].fn, hops[i].call.arguments || [], outer);
      const fi = i === 0 ? site.fi : hops[i - 1].fi;
      outer = { fi, env, depth: 0, nest: 0, stack: [] };
    }
    return outer;
  }

  /**
   * Expands one matched site into its final call sites.
   * @param {object} site  a matched site
   * @param {(site: object, ctx: object) => object} evaluate  returns { parts, deps, ... } for the site
   * @param {Array<object>} [hops]
   * @param {object[]} [issues]
   * @returns {Array<{site: object, hops: object[], result: object}>}
   */
  expand(site, evaluate, hops = [], issues = []) {
    const ctx = this.contextFor(site, hops);
    const result = evaluate(site, ctx);
    const anchor = hops.length ? hops[hops.length - 1].call : site.node;
    const anchorFi = hops.length ? hops[hops.length - 1].fi : site.fi;
    const fn = dependedOnFunction(anchor, result.deps);
    const own = [{ site, hops, result }];
    if (!fn) return own;
    if (hops.some((h) => h.fn === fn)) return own;
    if (hops.length >= MAX_LEVELS) {
      issues.push({ file: anchorFi.rel, line: anchorFi.map.position(anchor.getStart(anchorFi.sf)).line, kind: 'unresolved-call',
        message: `This prompt is passed through more than ${MAX_LEVELS} wrapper functions; Recall stops following it here.` });
      return own;
    }
    const found = this.callsOf(fn, anchorFi);
    this.reportUnseen(fn, anchorFi, found, issues, `${anchorFi.rel}:${anchorFi.map.position(anchor.getStart(anchorFi.sf)).line}`);
    if (!found.calls.length) return own;
    const out = [];
    let keepOwn = found.escapes;
    for (const c of found.calls) {
      if (c.spread) { keepOwn = true; continue; }
      out.push(...this.expand(site, evaluate, [...hops, { fn, call: c.node, fi: c.fi }], issues));
    }
    if (keepOwn) out.push(...own);
    return out;
  }

  /**
   * One `possible-call` issue per file for the method calls whose receiver the scanner cannot
   * trace, so the owner sees where a wrapper's prompt may come from (its own call site is kept).
   * @param {import('typescript').Node} fn
   * @param {object} fnFi
   * @param {{unseen: Array<{node: object, fi: object}>}} found
   * @param {object[]} issues
   * @param {string} [listedAt]  file:line of the call site that keeps the parameters as placeholders
   */
  reportUnseen(fn, fnFi, found, issues, listedAt) {
    // one issue per file: a file that calls the name many times on objects it cannot trace
    // (test helpers, fakes) gets one line that lists them all
    const byFile = new Map();
    for (const u of found.unseen) {
      const line = u.fi.map.position(u.node.getStart(u.fi.sf)).line;
      const key = `${u.fi.rel}:${fnFi.rel}:${fn.pos}`;
      if (!byFile.has(key)) byFile.set(key, { fi: u.fi, lines: [], recv: new Set() });
      const g = byFile.get(key);
      if (!g.lines.includes(line)) g.lines.push(line);
      const callee = unwrap(u.node.expression);
      g.recv.add(ts.isPropertyAccessExpression(callee) ? shorten(callee.expression.getText(u.fi.sf)) : 'the receiver');
    }
    const where = `${fnFi.rel}:${fnFi.map.position(fn.getStart(fnFi.sf)).line}`;
    for (const [key, g] of byFile) {
      if (this.reported.has(key)) continue;
      this.reported.add(key);
      g.lines.sort((a, b) => a - b);
      const recv = [...g.recv];
      const what = recv.length === 1 ? `\`${recv[0]}\` is` : `the objects they are called on (${recv.slice(0, 3).map((r) => `\`${r}\``).join(', ')}${recv.length > 3 ? ', ...' : ''}) are`;
      const head = g.lines.length === 1 ? 'This may call' : `These ${g.lines.length} calls (lines ${g.lines.join(', ')}) may call`;
      issues.push({ file: g.fi.rel, line: g.lines[0], kind: 'possible-call',
        message: `${head} ${qualifiedName(fn)} (${where}), which sends an AI prompt made from what is passed here, but Recall can't tell what ${what}. `
          + `The prompt is listed at ${listedAt || where} with these values as placeholders.` });
    }
  }

  /**
   * Every call of a project function, and whether some calls cannot be seen. Calls are found by
   * name with project.grep, following every name the function is known by: its own name, renamed
   * and default imports (`import { f as g }`, `import g from './f'`), `const g = f` aliases and
   * re-exports. A use of the function as a value (passed, stored, `f.call` / `f.apply` /
   * `f.bind`, a JSX element) means calls the scanner cannot see (escapes). So does a method call
   * whose receiver cannot be traced (`obj.f(...)` on a parameter): it may be a call of f.
   * @param {import('typescript').Node} fn
   * @param {object} fnFi
   * @returns {{calls: Array<{node: object, fi: object, spread: boolean}>, escapes: boolean, unseen: Array<{node: object, fi: object}>}}
   */
  callsOf(fn, fnFi) {
    const key = `${fnFi.rel}:${fn.pos}`;
    if (this.callCache.has(key)) return this.callCache.get(key);
    const result = { calls: [], escapes: false, unseen: [] };
    this.callCache.set(key, result);
    if (ts.isConstructorDeclaration(fn)) { result.escapes = true; return result; }
    let name = functionName(fn);
    if (!name && this.exportedNamesOf(fnFi, fn).includes('default')) name = 'default';
    if (!name) { result.escapes = true; return result; }
    const method = isMethodLike(fn) || isObjectMember(fn);
    const { files, names } = this.namesOf(fn, fnFi, name, method);
    for (const rel of [...files].sort()) {
      const fi = this.an.ws.file(rel);
      if (!fi) continue;
      const local = new Set(names);
      if (!method) for (const n of this.localAliases(fi, fn)) local.add(n);
      const visit = (n) => {
        if (ts.isIdentifier(n) && local.has(n.text)) this.classifyReference(n, fn, fi, result, false);
        else if (ts.isPropertyAccessExpression(n) && (names.has(n.name.text) || (!method && n.name.text === 'default'))) {
          this.classifyReference(n, fn, fi, result, method);
        }
        ts.forEachChild(n, visit);
      };
      visit(fi.sf);
    }
    result.calls.sort((a, b) => (a.fi.rel < b.fi.rel ? -1 : a.fi.rel > b.fi.rel ? 1 : a.node.pos - b.node.pos));
    return result;
  }

  /**
   * The files that may call fn, and the names fn is exported or re-exported under, found by
   * following exports from file to file (a few rounds). A file that exports fn (by any name,
   * or as the default) also brings in every file that names its module in an import.
   * @param {import('typescript').Node} fn
   * @param {object} fnFi
   * @param {string} name
   * @param {boolean} method
   * @returns {{files: Set<string>, names: Set<string>}}
   */
  namesOf(fn, fnFi, name, method) {
    const names = new Set(name === 'default' ? [] : [name]);
    const files = new Set([fnFi.rel]);
    if (method) {
      for (const rel of this.an.ws.grep(new RegExp(`\\b${escapeRe(name)}\\b`))) files.add(rel);
      return { files, names };
    }
    const stems = new Set();
    const checked = new Set();
    let pending = [fnFi.rel];
    for (let round = 0; round < 6 && pending.length; round++) {
      for (const rel of pending) {
        checked.add(rel);
        const fi = this.an.ws.file(rel);
        if (!fi) continue;
        const exported = this.exportedNamesOf(fi, fn);
        if (!exported.length) continue;
        stems.add(moduleStem(rel));
        for (const n of exported) if (n !== 'default') names.add(n);
      }
      const found = new Set();
      for (const n of names) for (const rel of this.an.ws.grep(new RegExp(`\\b${escapeRe(n)}\\b`))) found.add(rel);
      for (const s of stems) {
        if (!s) continue;
        const re = new RegExp(`['"\`/]${escapeRe(s)}(?:\\.[cm]?[jt]sx?)?(?:/index(?:\\.[cm]?[jt]sx?)?)?['"\`]`);
        for (const rel of this.an.ws.grep(re)) found.add(rel);
      }
      for (const rel of found) files.add(rel);
      pending = [...found].filter((rel) => !checked.has(rel)).sort();
    }
    return { files, names };
  }

  /**
   * The names under which a file exports fn: ESM named exports, the default export, CommonJS
   * members and the keys of `module.exports = { ... }`.
   * @param {object} fi
   * @param {import('typescript').Node} fn
   * @returns {string[]}
   */
  exportedNamesOf(fi, fn) {
    let table;
    try { table = modules.exportsOf(fi); } catch { return []; }
    const candidates = new Set([...table.named.keys(), ...table.cjs.members.keys()]);
    if (table.default || table.cjs.replaced) candidates.add('default');
    const replaced = table.cjs.replaced && unwrap(table.cjs.replaced);
    if (replaced && ts.isObjectLiteralExpression(replaced)) {
      for (const p of replaced.properties) {
        const k = p.name ? modules.propName(p.name) : null;
        if (k) candidates.add(k);
      }
    }
    const out = [];
    for (const n of [...candidates].sort()) {
      let v;
      try { v = this.ev.exportValue(fi.rel, n, fi.sf, this.ev.ctxFor(fi)); } catch { continue; }
      if (v && v.k === 'fn' && v.node === fn) out.push(n);
    }
    return out;
  }

  /**
   * Local names in a file that hold fn: import bindings (renamed, default, `import x = require`)
   * and `const g = f` / `const { f: g } = require(...)` declarations.
   * @param {object} fi
   * @param {import('typescript').Node} fn
   * @returns {string[]}
   */
  localAliases(fi, fn) {
    const out = [];
    const ctx = this.ev.ctxFor(fi);
    const holds = (id) => {
      try {
        const v = this.ev.evaluate(id, ctx);
        return v.k === 'fn' && v.node === fn;
      } catch {
        return false;
      }
    };
    const visit = (n) => {
      if (ts.isImportClause(n) && n.name && holds(n.name)) out.push(n.name.text);
      else if (ts.isImportSpecifier(n) && holds(n.name)) out.push(n.name.text);
      else if (ts.isImportEqualsDeclaration(n) && holds(n.name)) out.push(n.name.text);
      else if (ts.isVariableDeclaration(n) && n.initializer && isAliasInit(n.initializer)) {
        const ids = [];
        collectIds(n.name, ids);
        for (const id of ids) if (holds(id)) out.push(id.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(fi.sf);
    return out;
  }

  /**
   * Sorts one mention of fn: a call, a use of fn as a value (escape), or neither.
   * @param {import('typescript').Node} n  an identifier, or a property access ending in a name of fn
   * @param {import('typescript').Node} fn
   * @param {object} fi
   * @param {{calls: object[], escapes: boolean, unseen: object[]}} result
   * @param {boolean} method  fn is a method: a call on a receiver that cannot be traced may be one
   */
  classifyReference(n, fn, fi, result, method) {
    if (ts.isIdentifier(n) && (scope.isPropertyNamePosition(n) || isDeclarationName(n))) return;
    if (ts.isIdentifier(n) && n.parent && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) return;
    let top = n;
    while (top.parent && (ts.isParenthesizedExpression(top.parent) || ts.isNonNullExpression(top.parent) || ts.isAsExpression(top.parent))) top = top.parent;
    if (isHarmlessPosition(top)) return;
    const p = top.parent;
    const isCallee = Boolean(p && (ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === top);
    let v;
    try {
      v = this.ev.evaluate(n, this.ev.ctxFor(fi));
    } catch {
      v = { k: 'unknown' };
    }
    if (v.k !== 'fn' || v.node !== fn) {
      // recv.f(...) on a receiver the scanner cannot trace may be a call of the method f
      if (method && isCallee && ts.isCallExpression(p) && ts.isPropertyAccessExpression(n) && mayBeAnything(v)) {
        // an AI SDK method chain (this.client.responses.create) is the SDK, not fn
        if (typeof this.an.isReader === 'function' && this.an.isReader(v, n)) return;
        // a platform object (speechSynthesis.speak, console.log...) is not a project object
        const recv = unwrap(n.expression);
        if (ts.isIdentifier(recv) && PLATFORM_GLOBALS.has(recv.text) && !scope.lookup(recv, recv.text)) return;
        result.escapes = true;
        // a function stored in an object literal ({ create: ... }) has a name too common to say
        // where it may be called from: its own call site is kept, without an issue per call
        if (isObjectMember(fn)) return;
        if (!result.unseen.some((u) => u.node === p)) result.unseen.push({ node: p, fi });
      }
      return;
    }
    if (!isCallee || ts.isNewExpression(p)) { result.escapes = true; return; }
    const spread = (p.arguments || []).some((a) => ts.isSpreadElement(a));
    if (!result.calls.some((c) => c.node === p)) result.calls.push({ node: p, fi, spread });
  }
}

/**
 * The function whose callers bind the prompt's parameters: the innermost function around the
 * call whose parameter the prompt depends on. Usually the one the call sits in; for a curried
 * arrow (`(fields) => async () => send({ ...fields })`) it is the outer one, since each of its
 * calls fixes `fields` for the inner function it returns. Null when the prompt depends on no
 * parameter of a function around the call.
 * @param {import('typescript').Node} anchor
 * @param {Array<{fn: object}>} deps
 * @returns {import('typescript').Node|null}
 */
function dependedOnFunction(anchor, deps) {
  for (let fn = scope.enclosingFunction(anchor); fn; fn = scope.enclosingFunction(fn)) {
    if (deps.some((d) => d.fn === fn)) return fn;
  }
  return null;
}

/**
 * True for a value that may be anything at runtime (so may hold a given function).
 * @param {object} v
 * @returns {boolean}
 */
function mayBeAnything(v) {
  return v.k === 'unknown' || v.k === 'param';
}

/**
 * True for a function stored as a member of an object literal (`{ ask: (q) => ... }`).
 * @param {import('typescript').Node} fn
 * @returns {boolean}
 */
function isObjectMember(fn) {
  const p = fn.parent;
  return Boolean(p && ts.isPropertyAssignment(p) && p.initializer === fn && ts.isObjectLiteralExpression(p.parent));
}

/**
 * The name shown for a function in messages: Class.method or the function's name.
 * @param {import('typescript').Node} fn
 * @returns {string}
 */
function qualifiedName(fn) {
  const name = functionName(fn) || 'a function';
  const cls = fn.parent && (ts.isClassDeclaration(fn.parent) || ts.isClassExpression(fn.parent)) && fn.parent.name ? fn.parent.name.text : null;
  return cls ? `${cls}.${name}` : name;
}

/**
 * Shortens source text for a message.
 * @param {string} s
 * @returns {string}
 */
function shorten(s) {
  const one = s.replace(/\s+/g, ' ');
  return one.length > 60 ? `${one.slice(0, 57)}...` : one;
}

/**
 * The name a module is imported by: the file name without its extension, or the folder name for
 * an index file.
 * @param {string} rel
 * @returns {string}
 */
function moduleStem(rel) {
  const parts = rel.split('/');
  const base = parts[parts.length - 1].replace(/\.[^.]+$/, '');
  if (base === 'index') return parts.length > 1 ? parts[parts.length - 2] : '';
  return base;
}

/**
 * True for an initializer that may simply hand on a function: a name, a member, a require().
 * @param {import('typescript').Expression} e
 * @returns {boolean}
 */
function isAliasInit(e) {
  const u = unwrap(e);
  return ts.isIdentifier(u) || ts.isPropertyAccessExpression(u) || ts.isElementAccessExpression(u)
    || (ts.isCallExpression(u) && ts.isIdentifier(u.expression) && u.expression.text === 'require');
}

/**
 * The identifiers a binding name declares.
 * @param {import('typescript').BindingName} name
 * @param {import('typescript').Identifier[]} out
 */
function collectIds(name, out) {
  if (ts.isIdentifier(name)) { out.push(name); return; }
  for (const el of name.elements) if (!ts.isOmittedExpression(el)) collectIds(el.name, out);
}

/**
 * True when an identifier is the name being declared (function f, const f =, import { f }).
 * @param {import('typescript').Identifier} id
 * @returns {boolean}
 */
function isDeclarationName(id) {
  const p = id.parent;
  return Boolean(p && ((ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p)) && p.name === id
    || (ts.isVariableDeclaration(p) && p.name === id) || ts.isImportSpecifier(p) || ts.isImportClause(p)
    || ts.isNamespaceImport(p) || ts.isExportSpecifier(p) || ts.isImportEqualsDeclaration(p)
    || (ts.isParameter(p) && p.name === id) || (ts.isBindingElement(p))));
}

/**
 * True for a mention that neither calls the function nor hands it on: an export of it, typeof,
 * a type position, a comparison, a read of one of its properties (other than call/apply/bind).
 * @param {import('typescript').Node} ref
 * @returns {boolean}
 */
function isHarmlessPosition(ref) {
  const p = ref.parent;
  if (!p) return true;
  if (ts.isExportAssignment(p) || ts.isTypeOfExpression(p) || ts.isExportSpecifier(p) || ts.isExpressionStatement(p)) return true;
  for (let n = p; n && !ts.isSourceFile(n); n = n.parent) {
    if (ts.isTypeNode(n) || ts.isTypeQueryNode(n) || ts.isHeritageClause(n)) return true;
    if (ts.isStatement(n) || ts.isExpression(n)) break;
  }
  if (ts.isBinaryExpression(p)) {
    const k = p.operatorToken.kind;
    if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InstanceOfKeyword].includes(k)) return true;
    if (p.right === ref && k === ts.SyntaxKind.EqualsToken && isExportTarget(p.left)) return true;
  }
  if ((ts.isPropertyAssignment(p) && p.initializer === ref) || ts.isShorthandPropertyAssignment(p)) {
    const obj = p.parent;
    const assign = obj && obj.parent;
    if (assign && ts.isBinaryExpression(assign) && assign.right === obj && isExportTarget(assign.left)) return true;
  }
  if (ts.isPropertyAccessExpression(p) && p.expression === ref && !['call', 'apply', 'bind'].includes(p.name.text)) {
    const outer = p.parent;
    const written = outer && ts.isBinaryExpression(outer) && outer.left === p;
    return !written;
  }
  return false;
}

/**
 * True for module.exports / exports.x / module.exports.x.
 * @param {import('typescript').Expression} e
 * @returns {boolean}
 */
function isExportTarget(e) {
  const t = unwrap(e).getText();
  return /^(module\.)?exports(\.[A-Za-z_$][\w$]*)?$/.test(t);
}

module.exports = { Wrappers, MAX_LEVELS };
