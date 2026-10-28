'use strict';

const { isManagementRequest } = require('../http-purpose');

// analyzePython(project, catalog, opts): finds every AI call in the project's Python files
// (driven by the catalog, see core/catalog.js), reads each prompt slot by SPEC 5's rules, follows
// wrapper functions up to four levels, and reports what it cannot read as issues. Ids, names,
// sharedBy and verification are filled in by core/index.js, which also reports unsupported
// frameworks and CrewAI config files from the catalog's tables.

const { loadPython, parsePython, parsePythonSync, countPythonErrors, firstErrorNode } = require('./parse');
const { PyProject } = require('./project');
const { Evaluator, parseArgs, withEnv, withWindow, rootCtx, decoratorName } = require('./resolve');
const { SlotReader } = require('./shapes');
const { valToSegments, promptStatus } = require('./segments');
const V = require('./values');
const { escapeRegExp } = require('./util');
const { humanizeName } = require('../model');
const { findLiteralAt, literalValue } = require('./edithelpers');
const { decodeLiteral, encodeContent } = require('./strings');
const { listFunctions } = require('./functions');
const { findTemplates } = require('./templates');

const MAX_WRAPPER_LEVELS = 4;
const SAFE_DECORATORS = new Set(['staticmethod', 'classmethod', 'cache', 'lru_cache', 'functools.cache', 'functools.lru_cache', 'functools.wraps']);

// ---------------------------------------------------------------------------------------------
// Catalog

function qualInPackage(qual, pkg) {
  return qual === pkg || qual.startsWith(pkg + '.');
}

function tokens(name) {
  return String(name).split('.').length;
}

/**
 * Indexes the catalog's Python entries by the last name each matcher ends with.
 * @param {object} catalog  the full catalog (core/catalog.js shape)
 */
function compileCatalog(catalog) {
  const entries = catalog && Array.isArray(catalog.python) ? catalog.python : [];
  const chains = new Map();
  const callees = new Map();
  const events = [];
  const http = [];
  const packages = new Set();
  const add = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  entries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || !entry.match) return;
    for (const p of entry.packages || []) packages.add(p);
    const matchers = [entry.match, ...(Array.isArray(entry.alsoMatch) ? entry.alsoMatch : [])];
    for (const m of matchers) {
      if (!m || typeof m !== 'object') continue;
      const receiverFrom = m.receiverFrom || entry.receiverFrom || null;
      if (Array.isArray(m.methodChain) && m.methodChain.length) {
        add(chains, m.methodChain[m.methodChain.length - 1], { chain: m.methodChain, entry, index, receiverFrom });
      } else if (typeof m.callee === 'string' || typeof m.construct === 'string') {
        const name = m.callee || m.construct;
        add(callees, name.split('.').pop(), { name, entry, index });
      } else if (m.eventObject && m.eventObject.key) {
        events.push({ key: m.eventObject.key, value: m.eventObject.value, entry, index });
      } else if (Array.isArray(m.httpHosts) && m.httpHosts.length) {
        http.push({ hosts: m.httpHosts, entry, index });
      }
    }
  });
  const httpClients = catalog && catalog.http && Array.isArray(catalog.http.python) ? catalog.http.python : [];
  const remote = catalog && catalog.remoteSources && Array.isArray(catalog.remoteSources.python) ? catalog.remoteSources.python : [];
  const hosts = new Set();
  for (const h of http) for (const host of h.hosts) hosts.add(host);
  // requiresPackage is about generic method chains (catalog.js). An entry that also has a
  // method chain keeps its event objects ungated; an event-only entry ("user.message") is gated.
  const chainEntries = new Set();
  for (const list of chains.values()) for (const c of list) chainEntries.add(c.entry);
  for (const e of events) e.gated = Boolean(e.entry.requiresPackage) && !chainEntries.has(e.entry);
  return { chains, callees, events, http, httpClients, remote, packages, hosts };
}

const HTTP_VERBS = new Set(['post', 'request', 'put', 'patch', 'stream', 'urlopen', 'Request', 'fetch', 'send']);

// ---------------------------------------------------------------------------------------------
// Analysis

class PythonAnalyzer {
  constructor(project, catalog, opts) {
    this.pp = new PyProject(project);
    this.ev = new Evaluator(this.pp);
    this.reader = new SlotReader(this.ev, catalog);
    this.cat = compileCatalog(catalog);
    this.opts = opts || {};
    this.issues = [];
    this.sites = [];
    this.callerCache = new Map();
    this.siteKeys = new Set();
    this.ev.remote = (fnNode, callNode) => this.remoteReason(fnNode, callNode);
    this.ev.isAiCall = (callNode) => this.looksLikeAiCall(callNode);
  }

  /**
   * True when a call is written like an AI call of the catalog (its method chain or callee name
   * matches). The mutation check uses it: an SDK call reads the lists it is given.
   * @param {object} call  a tree-sitter call node
   */
  looksLikeAiCall(call) {
    const fn = call.childForFieldName('function');
    if (!fn) return false;
    const { names } = this.chainOf(fn);
    if (!names.length) return false;
    const last = names[names.length - 1];
    const endsWith = (parts) => names.length >= parts.length && parts.every((p, i) => names[names.length - parts.length + i] === p);
    for (const c of this.cat.chains.get(last) || []) if (endsWith(c.chain)) return true;
    for (const c of this.cat.callees.get(last) || []) if (endsWith(c.name.split('.'))) return true;
    return false;
  }

  issue(file, line, kind, message) {
    this.issues.push({ file, line, kind, message });
  }

  /** Every module path a module imports (with all dotted prefixes; 'from google import genai' adds google.genai). */
  importedNames(mod) {
    if (mod._imported) return mod._imported;
    const out = new Set();
    for (const scope of mod.scopes.values()) {
      for (const list of scope.bindings.values()) {
        for (const b of list) {
          if (!b.imp || b.imp.level) continue;
          const names = [b.imp.full || b.imp.module];
          if (b.kind === 'importfrom' && b.imp.module) names.push(b.imp.module + '.' + b.imp.name);
          for (const n of names) {
            if (!n) continue;
            const parts = n.split('.');
            for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join('.'));
          }
        }
      }
    }
    mod._imported = out;
    return out;
  }

  /** Local names a module binds by `import x as y` or `from x import a as b` (b != a). */
  importAliases(mod) {
    if (mod._aliases) return mod._aliases;
    const out = new Set();
    for (const scope of mod.scopes.values()) {
      for (const [local, list] of scope.bindings) {
        for (const b of list) {
          if (b.kind === 'import' && b.imp.full.split('.')[0] !== local) out.add(local);
          else if (b.kind === 'importfrom' && b.imp.name !== local) out.add(local);
        }
      }
    }
    mod._aliases = out;
    return out;
  }

  importsAny(mod, packages) {
    const names = this.importedNames(mod);
    return (packages || []).some((p) => names.has(p));
  }

  run() {
    const files = this.pp.pythonFiles().filter((rel) => this.pp.isCandidate(rel));
    const { onProgress, signal } = this.opts;
    let done = 0;
    const progress = (event) => {
      if (!onProgress) return;
      try { onProgress(event); } catch { /* a listener must not break the scan */ }
    };
    for (const rel of files) {
      if (signal && signal.aborted) throw abortError(signal);
      progress({ phase: 'analyzing', done, total: files.length, file: rel });
      try {
        this.analyzeFile(rel);
      } catch (err) {
        this.issue(rel, 1, 'parse-error', 'Iris could not analyze this file (' + (err && err.message ? err.message : 'error') + ')');
      }
      done++;
    }
    progress({ phase: 'analyzing', done, total: files.length });
    if (signal && signal.aborted) throw abortError(signal);
    const expanded = this.expandWrappers(this.sites);
    const calls = [];
    for (const site of expanded) {
      if (site.entry.nestable && this.reader.isConsumed(site.mod, site.node)) continue;
      try {
        calls.push(this.output(site));
      } catch (err) {
        this.issue(site.mod.rel, site.mod.offsets.line(site.node.startIndex), 'unsupported', 'Iris could not read this AI call (' + (err && err.message ? err.message : 'error') + ')');
      }
    }
    calls.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column));
    // the functions and their calls, for the workflow map (core/flows.js); a failure here never
    // costs the calls themselves
    // With no AI call there is no workflow to find, and on a big project the call graph is the
    // slowest part of the scan, so it is skipped.
    let functions = [];
    try {
      if (calls.length || !this.opts.skipIdleFunctions) functions = listFunctions(this.pp, this.ev, calls);
    } catch {
      functions = [];
    }
    let templates = [];
    try {
      templates = findTemplates(this, calls);
    } catch (err) {
      this.issue('', 1, 'read-error', 'Iris could not finish reading source templates (' + (err.message || 'error') + '). AI calls are still listed.');
    }
    return { calls, templates, issues: this.issues, filesAnalyzed: files.length, functions };
  }

  analyzeFile(rel) {
    const mod = this.pp.module(rel);
    if (!mod || mod.error) {
      this.issue(rel, 1, 'read-error', 'Iris could not read this file: ' + (mod && mod.error ? mod.error : 'unknown error'));
      return;
    }
    if (mod.hasError) {
      this.issue(rel, mod.errorLine || 1, 'parse-error', 'Python cannot parse this file (near line ' + (mod.errorLine || 1) + '), so its prompts are shown read-only until the syntax error is fixed.');
    }
    const stack = [mod.root];
    while (stack.length) {
      const n = stack.pop();
      if (n.type === 'call') this.matchCall(n, mod);
      else if (n.type === 'dictionary') this.matchEvent(n, mod);
      else if (n.type === 'attribute') this.matchMethodValue(n, mod);
      const kids = n.namedChildren;
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Matching

  chainOf(fnNode) {
    const names = [];
    let n = fnNode;
    while (n && n.type === 'attribute') {
      names.unshift(n.childForFieldName('attribute').text);
      n = n.childForFieldName('object');
    }
    let receiverIsName = false;
    if (n && n.type === 'identifier') { names.unshift(n.text); receiverIsName = true; }
    return { names, base: n, receiverIsName };
  }

  /** The object a method chain is called on (the part before the matched suffix). */
  receiverNode(fnNode, chainLength) {
    let n = fnNode;
    for (let i = 0; i < chainLength; i++) {
      if (!n || n.type !== 'attribute') return null;
      n = n.childForFieldName('object');
    }
    return n;
  }

  /**
   * Where a receiver object comes from: the calls that made it, outermost last, each with its
   * resolved name (when it is an imported function or class) and its attribute chain.
   * @returns {Array<{ qual: string|null, chain: string[] }>}
   */
  receiverOrigins(node) {
    if (!node) return [];
    const av = this.ev.tracing(() => this.ev.expr(node, rootCtx()));
    const out = [];
    let cur = av;
    for (let depth = 0; cur && depth < 8; depth++) {
      if (cur.k === 'call') {
        const fn = cur.node && cur.node.childForFieldName('function');
        out.push({ qual: cur.qual || null, chain: fn ? this.chainOf(fn).names : [] });
        cur = cur.recv || null;
      } else if (cur.k === 'objattr') {
        cur = cur.base;
      } else if (cur.k === 'ext') {
        out.push({ qual: cur.qual, chain: [] });
        break;
      } else break;
    }
    return out;
  }

  /** receiverFrom: the receiver was made by one of these names (from the entry's packages). */
  receiverMatches(origins, names, packages) {
    for (const o of origins) {
      for (const n of names) {
        if (o.qual) {
          if ((o.qual === n || o.qual.endsWith('.' + n)) && (!packages.length || packages.some((p) => qualInPackage(o.qual, p)))) return true;
        } else {
          const parts = n.split('.');
          const ch = o.chain;
          if (ch.length >= parts.length && parts.every((p, i) => ch[ch.length - parts.length + i] === p)) return true;
        }
      }
    }
    return false;
  }

  originPackage(origins) {
    for (const o of origins) if (o.qual && !o.qual.startsWith('builtins.')) return o.qual;
    return null;
  }

  matchCall(node, mod) {
    let fnNode = node.childForFieldName('function');
    if (!fnNode) return;
    // a generic class written with its type argument: `Agent[Guest](...)` builds an Agent
    if (fnNode.type === 'subscript' && fnNode.childForFieldName('value')) fnNode = fnNode.childForFieldName('value');
    let found = this.candidatesFor(fnNode, mod);
    if (!found) return;
    if (!found.cands.length && !found.possible) {
      // an SDK method kept under another name: `create = client.messages.create; create(...)`
      const target = this.aliasTarget(fnNode);
      const targetMod = target && this.ev.mod(target);
      const viaAlias = target && targetMod ? this.candidatesFor(target, targetMod) : null;
      if (viaAlias && viaAlias.cands.length) found = viaAlias;
    }
    const { cands, possible } = found;
    if (!cands.length) {
      if (possible) {
        this.issue(mod.rel, mod.offsets.line(node.startIndex), 'possible-call',
          'This looks like ' + articleLabel(possible.entry) + ' (.' + possible.chain.join('.') + '), but the file does not import ' + (possible.entry.packages || []).join(' or ') + ', so Iris could not confirm it.');
        return;
      }
      if (this.cat.http.length) this.matchHttp(node, mod, fnNode, found.names, found.receiverIsName);
      return;
    }
    cands.sort((a, b) => b.specificity - a.specificity
      || Number(this.importsAny(mod, b.entry.packages)) - Number(this.importsAny(mod, a.entry.packages))
      || a.index - b.index);
    const best = cands[0];
    if (best.entry.unsupported) {
      this.issue(mod.rel, mod.offsets.line(node.startIndex), 'unsupported', best.entry.unsupported);
      return;
    }
    const args = parseArgs(node.childForFieldName('arguments'));
    let unconfirmed = null;
    if (best.confident === false) {
      const pk = (best.entry.packages || []).join(' or ');
      unconfirmed = 'This looks like ' + articleLabel(best.entry) + ' (.' + best.chain.join('.') + '), but it has no prompt argument and '
        + (best.origin ? 'its client comes from ' + best.origin.split('.')[0] + ', not ' + pk : 'the file does not import ' + pk)
        + ', so Iris could not confirm it.';
    }
    this.addSite(best.entry, node, mod, (ctx) => ({ kind: 'call', node, args, ctx }), best.origin, unconfirmed);
  }

  /**
   * An SDK method named without being called (`asyncio.to_thread(client.messages.create, ...)`,
   * `pool.submit(...)`, `functools.partial(...)`, a callback): it runs where the scanner cannot
   * follow, so it gets an unresolved-call issue instead of being skipped. An alias that is only
   * ever called (`create = client.messages.create; create(...)`) is read at its calls instead.
   * @param {object} n  an attribute node
   * @param {object} mod
   */
  matchMethodValue(n, mod) {
    const p = n.parent;
    if (!p) return;
    if (p.type === 'attribute' && p.childForFieldName('object') && p.childForFieldName('object').id === n.id) return;
    if (p.type === 'call' && p.childForFieldName('function') && p.childForFieldName('function').id === n.id) return;
    if ((p.type === 'assignment' || p.type === 'augmented_assignment') && p.childForFieldName('left') && p.childForFieldName('left').id === n.id) return;
    if (p.type === 'delete_statement' || p.type === 'decorator') return;
    const last = n.childForFieldName('attribute').text;
    if (!this.cat.chains.has(last)) return;
    const found = this.candidatesFor(n, mod);
    if (!found || !found.cands.length || found.cands.every((c) => c.entry.unsupported)) return;
    const best = found.cands.sort((a, b) => b.specificity - a.specificity || a.index - b.index)[0];
    const label = articleLabel(best.entry) + ' (.' + best.chain.join('.') + ')';
    if (p.type === 'assignment' && p.childForFieldName('right') && p.childForFieldName('right').id === n.id) {
      const left = p.childForFieldName('left');
      if (left && this.aliasOnlyCalled(left, n, mod)) return;
      this.issue(mod.rel, mod.offsets.line(p.startIndex), 'unresolved-call', 'This keeps ' + label + ' under another name and uses it in a way Iris cannot follow, so the prompt it is sent with is not read.');
      return;
    }
    const call = enclosingArgumentCall(n);
    const at = call || n;
    const where = call ? ' to ' + shortText(call.childForFieldName('function').text) + '()' : '';
    this.issue(mod.rel, mod.offsets.line(at.startIndex), 'unresolved-call', 'This hands ' + label + where + ' instead of calling it, so it is called where Iris cannot follow and the prompt it is sent with is not read.');
  }

  /**
   * True when every mention of an alias of an SDK method is a call of it (each such call is read as
   * that SDK call). `name = ...` is checked in every project file that names it, `self.x = ...` in
   * its own file.
   * @param {object} left  the alias target (an identifier, or self.x)
   * @param {object} source  the SDK method's attribute node
   * @param {object} mod
   * @returns {boolean}
   */
  aliasOnlyCalled(left, source, mod) {
    const isCallee = (m) => m.parent && m.parent.type === 'call' && m.parent.childForFieldName('function').id === m.id;
    if (left.type === 'attribute') {
      const name = left.childForFieldName('attribute').text;
      const stack = [mod.root];
      while (stack.length) {
        const m = stack.pop();
        if (m.type === 'attribute' && m.id !== left.id && m.childForFieldName('attribute').text === name && !isCallee(m)) return false;
        for (const c of m.namedChildren) stack.push(c);
      }
      return true;
    }
    if (left.type !== 'identifier') return false;
    const re = new RegExp('\\b' + escapeRegExp(left.text) + '\\b');
    for (const rel of this.pp.grep(re).filter((f) => f.endsWith('.py'))) {
      const other = this.pp.module(rel);
      if (!other || other.error) continue;
      const stack = [other.root];
      while (stack.length) {
        const m = stack.pop();
        if (m.type === 'import_statement' || m.type === 'import_from_statement') continue;
        if (m.type === 'identifier' && m.text === left.text && m.id !== left.id && !isCallee(m)) {
          const parent = m.parent;
          const isAttrName = parent && parent.type === 'attribute' && parent.childForFieldName('attribute').id === m.id;
          const isKeyword = parent && parent.type === 'keyword_argument' && parent.childForFieldName('name').id === m.id;
          if (!isAttrName && !isKeyword) {
            let v;
            try { v = this.ev.expr(m, rootCtx()); } catch { v = null; }
            if (!v) return false;
            if (v.k === 'objattr' && v.node && sameSyntaxNode(this.ev, v.node, source)) return false;
          }
        }
        for (const c of m.namedChildren) stack.push(c);
      }
    }
    return true;
  }

  /**
   * The attribute node an SDK method was taken from, for a callee that holds it under another
   * name (`create = client.messages.create`, or `self._complete = oai.chat.completions.create` set
   * once in __init__); null for anything else.
   * @param {object} fnNode
   * @returns {object|null}
   */
  aliasTarget(fnNode) {
    if (fnNode.type !== 'identifier' && fnNode.type !== 'attribute') return null;
    let v;
    try { v = this.ev.tracing(() => this.ev.expr(fnNode, rootCtx())); } catch { return null; }
    if (!v || v.k !== 'objattr' || !v.node || v.node.type !== 'attribute' || sameSyntaxNode(this.ev, v.node, fnNode)) return null;
    return v.node;
  }

  /**
   * The catalog entries a callee expression may be: { cands, possible, names, receiverIsName }, or
   * null when it has no name chain. Reads only; matchCall decides what to do with them.
   * @param {object} fnNode
   * @param {object} mod
   * @returns {object|null}
   */
  candidatesFor(fnNode, mod) {
    const { names, receiverIsName } = this.chainOf(fnNode);
    if (!names.length) return null;
    const last = names[names.length - 1];
    const cands = [];
    let originsCache;
    const origins = (recvNode) => {
      if (!originsCache) originsCache = new Map();
      const key = recvNode ? recvNode.id : 0;
      if (!originsCache.has(key)) originsCache.set(key, this.receiverOrigins(recvNode));
      return originsCache.get(key);
    };
    let calleeCands = this.cat.callees.get(last);
    let callee = null;
    if (!calleeCands && this.importAliases(mod).has(names[0])) {
      // imported under another name: `from acme import complete as done; done(...)`
      callee = this.ev.expr(fnNode, rootCtx());
      if (callee.k === 'ext') calleeCands = this.cat.callees.get(callee.qual.split('.').pop());
    }
    if (calleeCands) {
      if (!callee) callee = this.ev.expr(fnNode, rootCtx());
      if (callee.k === 'ext') {
        for (const c of calleeCands) {
          if (!(callee.qual === c.name || callee.qual.endsWith('.' + c.name))) continue;
          const pk = c.entry.packages || [];
          if (pk.length && !pk.some((p) => qualInPackage(callee.qual, p)) && !(callee.viaStar && this.importsAny(mod, pk))) continue;
          cands.push({ entry: c.entry, index: c.index, specificity: tokens(c.name), origin: callee.qual });
        }
      }
    }
    const chainCands = this.cat.chains.get(last);
    let possible = null;
    if (chainCands) {
      for (const c of chainCands) {
        const L = c.chain.length;
        if (names.length < L || (names.length === L && receiverIsName)) continue;
        let ok = true;
        for (let i = 0; i < L; i++) if (names[names.length - L + i] !== c.chain[i]) { ok = false; break; }
        if (!ok) continue;
        const pk = c.entry.packages || [];
        const recvOrigins = origins(this.receiverNode(fnNode, L));
        const origin = this.originPackage(recvOrigins);
        if (c.receiverFrom) {
          if (!this.receiverMatches(recvOrigins, c.receiverFrom, pk)) continue;
        } else if (origin && pk.length && !pk.some((p) => qualInPackage(origin, p))) {
          const top = origin.split('.')[0];
          if ([...this.cat.packages].some((p) => p.split('.')[0] === top)) continue; // another provider's client
        }
        const fromPackage = Boolean(origin) && pk.some((p) => qualInPackage(origin, p));
        if (c.entry.requiresPackage && pk.length && !fromPackage && !this.importsAny(mod, pk)) {
          if (L >= 2 && !c.receiverFrom && (!possible || L > possible.chain.length)) possible = c;
          continue;
        }
        // confirmed: the client comes from the entry's package, or the file imports it
        const confident = !pk.length || fromPackage || Boolean(c.receiverFrom) || (!origin && this.importsAny(mod, pk));
        cands.push({ entry: c.entry, index: c.index, specificity: L, origin, confident, chain: c.chain });
      }
    }
    return { cands, possible, names, receiverIsName };
  }

  matchEvent(node, mod) {
    if (!this.cat.events.length) return;
    for (const pair of node.namedChildren) {
      if (pair.type !== 'pair') continue;
      const keyNode = pair.childForFieldName('key');
      const valueNode = pair.childForFieldName('value');
      if (!keyNode || keyNode.type !== 'string' || !valueNode || valueNode.type !== 'string') continue;
      const key = this.ev.plainText(this.ev.expr(keyNode, rootCtx()));
      const value = this.ev.plainText(this.ev.expr(valueNode, rootCtx()));
      const hits = this.cat.events.filter((e) => e.key === key && e.value === value
        && !(e.gated && !this.importsAny(mod, e.entry.packages)));
      if (hits.length) {
        hits.sort((a, b) => Number(this.importsAny(mod, b.entry.packages)) - Number(this.importsAny(mod, a.entry.packages)) || a.index - b.index);
        this.addSite(hits[0].entry, node, mod, (ctx) => ({ kind: 'dict', node, av: this.ev.expr(node, ctx), ctx }), null);
        return;
      }
    }
  }

  /** An HTTP client call (catalog http table) to a catalog host. */
  matchHttp(node, mod, fnNode, names, receiverIsName) {
    const args = parseArgs(node.childForFieldName('arguments'));
    let client = null;
    let callee = null;
    for (const hc of this.cat.httpClients) {
      if (hc.callee) {
        if (callee === null) callee = this.ev.expr(fnNode, rootCtx());
        if (callee.k !== 'ext' || !(callee.qual === hc.callee || callee.qual.endsWith('.' + hc.callee))) continue;
        if (hc.packages && hc.packages.length && !hc.packages.some((p) => qualInPackage(callee.qual, p))) continue;
        client = hc;
        break;
      }
      if (Array.isArray(hc.methodChain)) {
        const L = hc.methodChain.length;
        if (names.length < L || (names.length === L && receiverIsName)) continue;
        if (!hc.methodChain.every((p, i) => names[names.length - L + i] === p)) continue;
        if (hc.receiverFrom && !this.receiverMatches(this.receiverOrigins(this.receiverNode(fnNode, L)), hc.receiverFrom, hc.packages || [])) continue;
        client = hc;
        break;
      }
    }
    if (!client) {
      if (HTTP_VERBS.has(names[names.length - 1])) this.unreadRequest(node, mod, args, fnNode);
      return;
    }
    const root0 = { kind: 'call', node, args, ctx: rootCtx() };
    let urlV = null;
    for (const u of Array.isArray(client.url) ? client.url : [client.url]) {
      const [v] = this.reader.slotValues(root0, u);
      if (v && v.av) { urlV = v; break; }
    }
    if (!urlV) return;
    let url = urlV.av.k === 'str' ? urlV.av.val.map((a) => (a.t === 'text' ? a.text : '\u{FFFC}')).join('') : '';
    const recv = fnNode.type === 'attribute' ? fnNode.childForFieldName('object') : null;
    url = (recv ? this.baseUrlOf(recv) : '') + url;
    let best = null;
    for (const h of this.cat.http) {
      for (const host of h.hosts) {
        if (url.includes(host) && (!best || host.length > best.host.length)) best = { entry: h.entry, host };
      }
    }
    if (!best) return;
    if (isManagementRequest(best.entry.provider, url)) return;
    this.addSite(best.entry, node, mod, (ctx) => ({ kind: 'http', node, args, ctx, body: this.httpBody(client, args, ctx, node) }), null);
  }

  /** A request-like call to an AI host through a client the catalog does not list: never skip it silently. */
  unreadRequest(node, mod, args, fnNode) {
    const candidates = [args.keywords.get('url'), args.positional[0], args.positional[1]].filter((n) => n && !n.splat);
    for (const n of candidates) {
      const v = this.ev.expr(n, rootCtx());
      if (v.k !== 'str') continue;
      const text = V.valText(v.val);
      const host = [...this.cat.hosts].find((h) => text.includes(h));
      if (host) {
        this.issue(mod.rel, mod.offsets.line(node.startIndex), 'possible-call',
          'This sends a request to ' + host + ' with ' + fnNode.text + '(), a client Iris does not read yet.');
        return;
      }
    }
  }

  baseUrlOf(recv) {
    const v = this.ev.tracing(() => this.ev.expr(recv, rootCtx()));
    if (v.k !== 'call' || !v.args) return '';
    const b = v.args.keywords.get('base_url');
    if (!b) return '';
    const bv = this.ev.expr(b, v.ctx);
    if (bv.k !== 'str') return '';
    return bv.val.map((a) => (a.t === 'text' ? a.text : '\u{FFFC}')).join('');
  }

  /** The JSON body of an HTTP call: the first body argument the client table names. */
  httpBody(client, args, ctx, node) {
    const root = { kind: 'call', node, args, ctx };
    for (const b of client.body || []) {
      const [v] = this.reader.slotValues(root, b.arg);
      if (!v || v.absent) continue;
      if (v.unknown) return { unknown: v.unknown, node: v.node };
      if (b.encoding !== 'json-string') return { av: v.av, node: v.node };
      const inner = this.jsonDumpsArg(v.node, ctx);
      if (inner) return { av: this.ev.expr(inner, ctx), node: inner };
      return { unknown: 'the request body is built at runtime', node: v.node };
    }
    if (args.kwSplats.length) return { unknown: 'the request body may be passed through **' + args.kwSplats[0].text, node: args.kwSplats[0] };
    return { unknown: 'the request has no JSON body Iris can read', node };
  }

  /**
   * X for json.dumps(X) or json.dumps(X).encode(...), also through a local name assigned once
   * before the call (`body = json.dumps(X).encode()`, then `data=body`).
   */
  jsonDumpsArg(node, ctx) {
    let n = node;
    for (let step = 0; step < 4 && n; step++) {
      if (n.type === 'identifier') { n = this.ev.assignedNode(n); continue; }
      if (n.type === 'parenthesized_expression' && n.namedChildCount === 1) { n = n.namedChildren[0]; continue; }
      if (n.type === 'call') {
        const fn = n.childForFieldName('function');
        if (fn && fn.type === 'attribute' && fn.childForFieldName('attribute').text === 'encode') { n = fn.childForFieldName('object'); continue; }
      }
      break;
    }
    if (!n || n.type !== 'call') return null;
    const callee = this.ev.expr(n.childForFieldName('function'), ctx);
    if (callee.k !== 'ext' || callee.qual !== 'json.dumps') return null;
    const a = parseArgs(n.childForFieldName('arguments'));
    return a.positional[0] && !a.positional[0].splat ? a.positional[0] : null;
  }

  /** Calls that fetch a prompt from a registry at runtime (catalog remoteSources). */
  remoteReason(fnNode, callNode) {
    if (!this.cat.remote.length) return null;
    const { names } = this.chainOf(fnNode);
    if (!names.length) return null;
    const last = names[names.length - 1];
    const mod = this.ev.mod(callNode);
    for (const r of this.cat.remote) {
      const pk = r.packages || [];
      if (r.callee) {
        if (r.callee.split('.').pop() !== last) continue;
        const callee = this.ev.expr(fnNode, rootCtx());
        if (callee.k === 'ext' && (callee.qual === r.callee || callee.qual.endsWith('.' + r.callee)) && (!pk.length || pk.some((p) => qualInPackage(callee.qual, p)))) return r.reason;
      } else if (Array.isArray(r.methodChain)) {
        const L = r.methodChain.length;
        if (names.length <= L || !r.methodChain.every((p, i) => names[names.length - L + i] === p)) continue;
        if (pk.length && !(mod && this.importsAny(mod, pk))) continue;
        return r.reason;
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------------------------
  // Call sites

  /**
   * Evaluates and keeps one call site. `unconfirmed` is the possible-call message to report
   * instead when the match is not confirmed (no import, or a client from another package) and
   * the call has none of the API's prompt arguments.
   */
  addSite(entry, node, mod, makeRoot, origin, unconfirmed = null) {
    const key = mod.rel + ':' + node.startIndex + ':' + node.endIndex;
    if (this.siteKeys.has(key)) return;
    this.siteKeys.add(key);
    const site = this.evaluateSite(entry, node, mod, makeRoot, rootCtx());
    if (entry.requiresSlot && !site.slotPresent) return;
    if (unconfirmed && !site.slotPresent) {
      this.issue(mod.rel, mod.offsets.line(node.startIndex), 'possible-call', unconfirmed);
      return;
    }
    site.origin = origin || null;
    this.sites.push(site);
  }

  evaluateSite(entry, node, mod, makeRoot, ctx0) {
    // lists and dicts are read as they are when this call runs
    const ctx = withWindow(ctx0, this.ev.scope(node), node);
    const root = makeRoot(ctx);
    const parts = [];
    let slotPresent = false;
    for (const slot of entry.slots || []) {
      if (!slot || slot.arg === undefined || slot.arg === null) continue;
      try {
        const got = this.reader.readSlot(slot, root);
        if (got.length) slotPresent = true;
        parts.push(...got);
      } catch (err) {
        slotPresent = true;
        parts.push({ slot: String(slot.arg), role: slot.role || '*', val: this.reader.dynVal(node, 'Iris could not read this part (' + (err && err.message ? err.message : 'error') + ')') });
      }
    }
    parts.push(...this.decoratedPrompts(entry, node));
    const model = this.reader.modelValue(root, entry.modelArg);
    return { entry, node, mod, makeRoot, parts: oneUnknownPart(parts), model, via: [], slotPresent };
  }

  /** dynamicDecorators (Pydantic AI): @<agent>.<name> functions add a dynamic part to that agent. */
  decoratedPrompts(entry, node) {
    const names = Array.isArray(entry.dynamicDecorators) ? entry.dynamicDecorators : [];
    if (!names.length) return [];
    let target = null;
    const p = node.parent;
    if (p && p.type === 'assignment' && p.childForFieldName('right') && p.childForFieldName('right').id === node.id) {
      const left = p.childForFieldName('left');
      if (left && left.type === 'identifier') target = left.text;
    }
    if (!target) return [];
    const mod = this.ev.mod(node);
    const parts = [];
    for (const s of mod.scopes.values()) {
      if (s.kind !== 'function') continue;
      for (const d of s.decorators) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(decoratorName(d));
        if (!m || m[1] !== target || !names.includes(m[2])) continue;
        const slot = (entry.slots || []).find((sl) => sl.arg === m[2]);
        const nameNode = s.node.childForFieldName('name');
        parts.push({
          slot: m[2],
          role: slot && slot.role && slot.role !== '*' ? slot.role : m[2],
          val: [V.dynAtom({ expr: s.name, reason: 'built by the function ' + s.name + '() when the agent runs', src: { mod, start: (nameNode || s.node).startIndex, end: (nameNode || s.node).endIndex } })],
        });
      }
    }
    parts.sort((a, b) => a.val[0].src.start - b.val[0].src.start);
    return parts;
  }

  // -------------------------------------------------------------------------------------------
  // Wrappers (SPEC 5): a prompt slot that depends on a parameter of the enclosing function makes
  // every call of that function its own call site, up to four levels.

  /**
   * The functions whose parameters the prompt depends on: placeholders that name a parameter, and
   * dynamic pieces computed from one (a dedent or template over a parameter), whose callers'
   * arguments may make them readable.
   */
  paramFunctions(parts) {
    const fns = new Set();
    for (const p of parts) for (const q of V.paramsIn(p.val)) fns.add(q.fn);
    return fns;
  }

  expandWrappers(sites) {
    const out = [];
    for (const site of sites) {
      const fns = this.paramFunctions(site.parts);
      if (fns.size !== 1) { out.push(site); continue; }
      const F = [...fns][0];
      if (F !== this.enclosingFunction(site.node)) { out.push(site); continue; }
      const r = this.expandSite(site, F, [], 1);
      out.push(...r.sites);
      if (r.keepOwn) out.push(site);
    }
    return out;
  }

  expandSite(site, F, chain, level) {
    const callers = this.findCallers(F);
    this.reportUntraced(F, callers, site);
    if (!callers.calls.length) return { sites: [], keepOwn: true };
    const sites = [];
    let keepOwn = callers.unseen;
    for (const c of callers.calls) {
      if (chain.some((step) => step.call.node.id === c.node.id && step.call.mod === c.mod)) { keepOwn = true; continue; }
      const newChain = chain.concat([{ fn: F, call: c }]);
      const ctx = this.chainCtx(newChain);
      if (!ctx) { keepOwn = true; continue; }
      const evald = this.evaluateSite(site.entry, site.node, site.mod, site.makeRoot, ctx);
      const wrapped = { ...evald, origin: site.origin, position: c, via: this.viaOf(newChain, site) };
      const next = this.paramFunctions(wrapped.parts);
      if (next.size === 1 && level < MAX_WRAPPER_LEVELS) {
        const G = [...next][0];
        if (G !== F && this.enclosingFunction(c.node) === G) {
          const deeper = this.expandSite(site, G, newChain, level + 1);
          sites.push(...deeper.sites);
          if (deeper.keepOwn) sites.push(wrapped);
          continue;
        }
      }
      sites.push(wrapped);
    }
    return { sites, keepOwn };
  }

  /**
   * One possible-call issue for each call that may be a call of method F on a receiver the
   * scanner cannot trace (`self.interpreter.pick_app(command)`): F's own call site is kept with
   * its parameters as placeholders, and this says where else its prompt may come from.
   * @param {object} F
   * @param {{untraced: Array<{node: object, mod: object, receiver: object}>}} callers
   * @param {object} site
   */
  reportUntraced(F, callers, site) {
    if (!this.untracedSeen) this.untracedSeen = new Set();
    const fMod = this.ev.mod(F.node);
    const where = fMod.rel + ':' + fMod.offsets.line(F.node.startIndex);
    const listed = site.mod.rel + ':' + site.mod.offsets.line(site.node.startIndex);
    for (const u of callers.untraced) {
      const line = u.mod.offsets.line(u.node.startIndex);
      const key = u.mod.rel + ':' + line + ':' + where;
      if (this.untracedSeen.has(key)) continue;
      this.untracedSeen.add(key);
      const recv = u.receiver ? shortText(u.receiver.text) : 'the receiver';
      this.issue(u.mod.rel, line, 'possible-call', `This may call ${F.qualname || F.name} (${where}), which sends an AI prompt made from what is passed here, `
        + `but Iris can't tell what \`${recv}\` is. The prompt is listed at ${listed} with these values as placeholders.`);
    }
  }

  enclosingFunction(node) {
    let s = this.ev.scope(node);
    while (s && s.kind === 'comprehension') s = s.parent;
    return s && (s.kind === 'function' || s.kind === 'lambda') ? s : null;
  }

  /** Evaluation context for the innermost function of a wrapper chain (innermost first). */
  chainCtx(chain) {
    let callerCtx = rootCtx();
    for (let j = chain.length - 1; j >= 0; j--) {
      const { fn, call } = chain[j];
      // the caller's lists are read as they are when it calls the wrapper
      const argCtx = withWindow(callerCtx, this.ev.scope(call.node), call.node);
      const env = this.ev.bindArgs(fn, call.args, argCtx, call.bound || null, rootCtx());
      if (!env) return null;
      callerCtx = withEnv(rootCtx(), fn, env);
    }
    return callerCtx;
  }

  viaOf(chain, site) {
    const via = [];
    for (let j = chain.length - 1; j >= 0; j--) {
      const fn = chain[j].fn;
      const inner = j === 0 ? { node: site.node, mod: site.mod } : { node: chain[j - 1].call.node, mod: chain[j - 1].call.mod };
      via.push({ file: inner.mod.rel, line: inner.mod.offsets.line(inner.node.startIndex), function: fn.qualname || fn.name });
    }
    return via;
  }

  /** Every call of function F in the project, and whether F is also used in ways we cannot see. */
  findCallers(F) {
    if (this.callerCache.has(F)) return this.callerCache.get(F);
    const result = { calls: [], unseen: false, untraced: [] };
    this.callerCache.set(F, result);
    // a lambda bound to a name (`ask = lambda q: client.messages.create(...)`) is called by that name
    const lambdaName = F.kind === 'lambda' ? boundLambdaName(F.node) : null;
    if (F.kind !== 'function' && !lambdaName) { result.unseen = true; return result; }
    // a decorator that is not known to hand calls through unchanged replaces F: a call of the name
    // runs whatever the decorator returned (which may change the arguments), not F itself
    if ((F.decorators || []).some((d) => !SAFE_DECORATORS.has(decoratorName(d)))) { result.unseen = true; return result; }
    const name = lambdaName ? lambdaName.text : F.name;
    const isMethod = Boolean(F.parent && F.parent.kind === 'class');
    const re = new RegExp('\\b' + escapeRegExp(name) + '\\b');
    const files = this.pp.grep(re).filter((f) => f.endsWith('.py'));
    const defName = lambdaName || F.node.childForFieldName('name');
    const fMod = this.ev.mod(F.node);
    for (const rel of files) {
      const mod = this.pp.module(rel);
      if (!mod || mod.error) continue;
      const stack = [mod.root];
      while (stack.length) {
        const n = stack.pop();
        if (n.type === 'import_statement' || n.type === 'import_from_statement') continue;
        if (n.type === 'identifier' && n.text === name) this.classifyMention(n, mod, F, fMod, defName, isMethod, result);
        for (const c of n.namedChildren) stack.push(c);
      }
    }
    result.calls.sort((a, b) => (a.mod.rel < b.mod.rel ? -1 : a.mod.rel > b.mod.rel ? 1 : a.node.startIndex - b.node.startIndex));
    return result;
  }

  classifyMention(n, mod, F, fMod, defName, isMethod, result) {
    if (mod === fMod && defName && n.id === defName.id) return;
    const p = n.parent;
    if (!p) return;
    if (p.type === 'keyword_argument' && p.childForFieldName('name') && p.childForFieldName('name').id === n.id) return;
    if (['function_definition', 'class_definition', 'parameters', 'default_parameter', 'typed_parameter', 'typed_default_parameter', 'lambda_parameters'].includes(p.type)) return;
    const inside = (node) => mod === fMod && F.node.startIndex <= node.startIndex && node.endIndex <= F.node.endIndex;
    let calleeNode = null;
    let callNode = null;
    if (p.type === 'call' && p.childForFieldName('function').id === n.id) { calleeNode = n; callNode = p; }
    else if (p.type === 'attribute' && p.childForFieldName('attribute').id === n.id) {
      const g = p.parent;
      if (g && g.type === 'call' && g.childForFieldName('function').id === p.id) { calleeNode = p; callNode = g; }
      else {
        const v = this.ev.expr(p, rootCtx());
        if (v.k === 'func' && v.scope === F) result.unseen = true;
        return;
      }
    }
    const v = this.ev.expr(calleeNode || n, rootCtx());
    const isF = v.k === 'func' && v.scope === F;
    if (!callNode) {
      if (isF) result.unseen = true;
      return;
    }
    if (!isF) {
      if (isMethod && calleeNode.type === 'attribute' && v.k !== 'func') {
        result.unseen = true;
        // a receiver the scanner cannot trace (a parameter, an attribute set at runtime): say so
        const receiver = calleeNode.childForFieldName('object');
        const rv = receiver ? this.ev.expr(receiver, rootCtx()) : null;
        if ((v.k === 'dyn' || v.k === 'param') && rv && (rv.k === 'dyn' || rv.k === 'param')) result.untraced.push({ node: callNode, mod, receiver });
      }
      return;
    }
    if (inside(callNode)) return; // recursion inside F
    const args = parseArgs(callNode.childForFieldName('arguments'));
    if (args.generator) { result.unseen = true; return; }
    result.calls.push({ node: callNode, mod, args, bound: v.bound || null });
  }

  // -------------------------------------------------------------------------------------------
  // Output

  enclosingOf(node, mod) {
    let s = this.ev.scope(node);
    while (s && (s.kind === 'lambda' || s.kind === 'comprehension')) s = s.parent;
    if (!s || s.kind === 'module') {
      const base = mod.rel.replace(/\.py$/, '').split('/');
      let name = base[base.length - 1];
      if (name === '__init__' && base.length > 1) name = base[base.length - 2];
      return { kind: 'module', name, qualname: '<module>' };
    }
    if (s.kind === 'class') return { kind: 'class', name: s.name, qualname: s.qualname };
    return { kind: s.parent && s.parent.kind === 'class' ? 'method' : 'function', name: s.name, qualname: s.qualname };
  }

  providerOf(site) {
    const entry = site.entry;
    const map = entry.providerByPackage;
    if (map && site.origin) {
      for (const [pkg, provider] of Object.entries(map)) if (qualInPackage(site.origin, pkg)) return provider;
    }
    return entry.provider;
  }

  output(site) {
    const pos = site.position ? site.position : { node: site.node, mod: site.mod };
    const mod = pos.mod;
    const start = mod.offsets.lineCol(pos.node.startIndex);
    const parts = site.parts.map((p) => ({ slot: p.slot, role: p.role, segments: valToSegments(p.val) }));
    const entry = site.entry;
    const call = {
      file: mod.rel,
      line: start.line,
      column: start.column,
      endLine: mod.offsets.line(pos.node.endIndex),
      language: 'python',
      api: {
        id: entry.id,
        provider: this.providerOf(site),
        kind: site.via && site.via.length ? 'wrapper' : entry.kind || 'sdk',
        label: entry.label,
      },
      model: site.model || { value: null },
      enclosing: this.enclosingOf(pos.node, mod),
      prompt: { parts, status: promptStatus(parts) },
    };
    if (site.via && site.via.length) call.via = site.via;
    // `writer = Agent(...)` at module level: named after the variable, not the file
    const assigned = call.enclosing.kind === 'module' ? assignedName(pos.node) : null;
    if (assigned) call.name = humanizeName(assigned);
    return call;
  }

}

/**
 * The name a call's result is assigned to (`writer = Agent(...)`, `TASK: Task = Task(...)`), or null.
 * @param {object} callNode
 * @returns {string|null}
 */
function assignedName(callNode) {
  const p = callNode.parent;
  if (!p || p.type !== 'assignment') return null;
  const right = p.childForFieldName('right');
  const left = p.childForFieldName('left');
  if (!right || right.startIndex !== callNode.startIndex || right.endIndex !== callNode.endIndex) return null;
  return left && left.type === 'identifier' ? left.text : null;
}

/**
 * The name node a lambda is assigned to (`ask = lambda q: ...`), or null for a lambda used any
 * other way (stored in a dict, passed as an argument...).
 * @param {object} lambdaNode  tree-sitter lambda node
 * @returns {object|null}
 */
function boundLambdaName(lambdaNode) {
  const p = lambdaNode.parent;
  if (!p || p.type !== 'assignment') return null;
  const right = p.childForFieldName('right');
  const left = p.childForFieldName('left');
  if (!right || right.id !== lambdaNode.id || !left || left.type !== 'identifier') return null;
  return left;
}

/**
 * True when two tree-sitter nodes are the same node (same file, same range).
 * @param {object} ev
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
function sameSyntaxNode(ev, a, b) {
  return a.startIndex === b.startIndex && a.endIndex === b.endIndex && ev.mod(a) === ev.mod(b);
}

/**
 * The call a node is an argument of (positional or keyword), or null.
 * @param {object} n
 * @returns {object|null}
 */
function enclosingArgumentCall(n) {
  let cur = n;
  if (cur.parent && cur.parent.type === 'keyword_argument') cur = cur.parent;
  const list = cur.parent;
  if (!list || list.type !== 'argument_list') return null;
  const call = list.parent;
  return call && call.type === 'call' ? call : null;
}

/**
 * Source text shortened for a message.
 * @param {string} t
 * @returns {string}
 */
function shortText(t) {
  const one = t.replace(/\s+/g, ' ');
  return one.length > 40 ? one.slice(0, 37) + '...' : one;
}

function articleLabel(entry) {
  const label = entry.label || entry.id || 'an AI call';
  return /^[aeiou]/i.test(label) ? 'an ' + label : 'a ' + label;
}

function abortError(signal) {
  if (signal.reason instanceof Error) return signal.reason;
  const err = new Error('The scan was cancelled');
  err.name = 'AbortError';
  return err;
}

/**
 * Finds and reads every AI call in the project's Python files.
 * @param {object} project  SPEC 4 project: { root, files, read(rel), list(), language(rel), isCandidate(rel), grep(regex) }
 * @param {object} catalog  the catalog (core/catalog.js): python entries plus its http / remoteSources / roleAliases / blockTypes tables
 * @param {{ onProgress?: Function, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ calls: object[], issues: object[], filesAnalyzed: number, functions: object[] }>}  functions: see core/flows.js
 */
async function analyzePython(project, catalog, opts = {}) {
  await loadPython();
  const analyzer = new PythonAnalyzer(project, catalog, opts);
  try {
    return analyzer.run();
  } finally {
    analyzer.pp.release();
  }
}

/**
 * When every part of a call comes from one value the scanner can't read (a request body built at
 * runtime gives body.system, body.messages, body.prompt...), shows it once, as the shared slot,
 * instead of once per slot the API could take from it.
 * @param {object[]} parts
 * @returns {object[]}
 */
function oneUnknownPart(parts) {
  const strip = (p) => { const { unknownAt, unknownWhy, ...rest } = p; return rest; };
  if (parts.length < 2 || !parts.every((p) => p.unknownAt)) return parts.map(strip);
  const first = parts[0];
  const same = parts.every((p) => p.unknownAt.startIndex === first.unknownAt.startIndex && p.unknownAt.endIndex === first.unknownAt.endIndex
    && p.unknownWhy === first.unknownWhy);
  if (!same) return parts.map(strip);
  const labels = parts.map((p) => String(p.slot).split('.'));
  const common = [];
  for (let i = 0; labels.every((l) => i < l.length - 1 && l[i] === labels[0][i]); i++) common.push(labels[0][i]);
  if (!common.length) return parts.map(strip);
  return [{ ...strip(first), slot: common.join('.'), role: '*' }];
}

module.exports = {
  analyzePython,
  // for core/edit.js (see notes/python.md, "Helpers for core/edit.js")
  loadPython,
  parsePython,
  parsePythonSync,
  countPythonErrors,
  firstErrorNode,
  findLiteralAt,
  literalValue,
  decodeLiteral,
  encodeContent,
  compileCatalog,
};
