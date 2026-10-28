'use strict';

/**
 * Finds the AI calls of a file with the catalog (SPEC section 3, catalog.js header):
 *   methodChain  a property-chain suffix on a receiver (client.chat.completions.create)
 *   callee       a function or Class.method, resolved through imports from the entry's packages
 *   construct    new X(...), resolved the same way
 *   eventObject  an object literal with { key: value }
 *   httpHosts    an HTTP client call (catalog.http) whose URL contains one of the hosts
 * and locates each slot's value in a matched call.
 */

const { ts } = require('./parse');
const { unwrap, textOf, depsOf } = require('./resolve');
const { isManagementRequest } = require('../http-purpose');
const modules = require('./modules');
const scope = require('./scope');
const R = require('./reasons');

const GENERIC_NAMES = new Set(['invoke', 'stream', 'run', 'create', 'complete', 'chat', 'generate', 'parse', 'update', 'send',
  'post', 'call', 'batch', 'query', 'get', 'request', 'sendMessage', 'sendMessageStream', 'generateContent', 'generateContentStream',
  'startChat', 'getGenerativeModel', 'asChatEngine', 'chatStream', 'generateLegacy', 'streamLegacy', 'generateVNext', 'streamVNext']);

// Packages whose clients take an AI host as configuration (new OpenAI({ baseURL }), createOpenAI({ baseURL })),
// besides the catalog's own packages. A host literal used there is not a raw request (possible-call warning).
const CLIENT_CONFIG_PACKAGES = ['@ai-sdk/*'];
// WebSocket constructors: a realtime connection's prompts travel in event objects (eventObject entries).
const SOCKET_PACKAGES = new Set(['ws', 'isomorphic-ws', 'reconnecting-websocket', 'partysocket']);
// a || b, a ?? b, a && b: an option set this way may take either value
const LOGICAL_OPS = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken]);

/**
 * True when an import specifier names a catalog package (exact, a subpath, or a '@scope/*').
 * @param {object} catalog
 * @param {string} pkg
 * @param {string} spec
 * @returns {boolean}
 */
function importMatches(catalog, pkg, spec) {
  if (catalog && typeof catalog.importMatches === 'function') return catalog.importMatches(pkg, spec, 'javascript');
  if (pkg.endsWith('/*')) return spec.startsWith(pkg.slice(0, -1)) && spec.length > pkg.length - 1;
  return spec === pkg || spec.startsWith(pkg + '/');
}

/**
 * Every module specifier a file imports (import, import =, export from, require, import()).
 * @param {object} fi
 * @returns {string[]}
 */
function importedSpecs(fi) {
  if (fi._specs) return fi._specs;
  const specs = new Set();
  const visit = (n) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) specs.add(n.moduleSpecifier.text);
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteral(n.moduleReference.expression)) specs.add(n.moduleReference.expression.text);
    if (ts.isCallExpression(n) && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0])
      && ((ts.isIdentifier(n.expression) && n.expression.text === 'require') || n.expression.kind === ts.SyntaxKind.ImportKeyword)) {
      specs.add(n.arguments[0].text);
    }
    ts.forEachChild(n, visit);
  };
  visit(fi.sf);
  fi._specs = [...specs];
  return fi._specs;
}

/**
 * The tokens of a matcher (for the precedence rule).
 * @param {object} m
 * @returns {number}
 */
function specificity(m) {
  if (m.methodChain) return m.methodChain.length;
  if (m.callee) return m.callee.split('.').length;
  if (m.construct) return m.construct.split('.').length;
  return 1;
}

class Matcher {
  /**
   * @param {object} catalog  the catalog (javascript entries, http, remoteSources)
   * @param {object} ev       an Evaluator
   */
  constructor(catalog, ev) {
    this.catalog = catalog;
    this.ev = ev;
    this.chains = new Map();
    this.callees = new Map();
    this.constructs = new Map();
    this.events = [];
    this.hosts = [];
    this.allPackages = new Set();
    (catalog.javascript || []).forEach((entry, order) => {
      for (const p of entry.packages || []) this.allPackages.add(p);
      const matchers = [entry.match, ...(entry.alsoMatch || [])].filter(Boolean);
      for (const m of matchers) {
        const base = { entry, order, matcher: m, tokens: specificity(m), receiverFrom: m.receiverFrom || entry.receiverFrom || null };
        if (m.methodChain) push(this.chains, m.methodChain[m.methodChain.length - 1], { ...base, chain: m.methodChain });
        if (m.callee) push(this.callees, m.callee.split('.').pop(), { ...base, name: m.callee });
        if (m.construct) push(this.constructs, m.construct.split('.').pop(), { ...base, name: m.construct });
        if (m.eventObject) this.events.push({ ...base, key: m.eventObject.key, value: m.eventObject.value });
        if (m.httpHosts) this.hosts.push({ ...base, hosts: m.httpHosts });
      }
    });
    this.httpClients = ((catalog.http || {}).javascript) || [];
    this.remote = ((catalog.remoteSources || {}).javascript) || [];
  }

  /**
   * True when the file imports one of the packages.
   * @param {object} fi
   * @param {string[]} packages
   * @returns {boolean}
   */
  importsAny(fi, packages) {
    const specs = importedSpecs(fi);
    return (packages || []).some((p) => specs.some((s) => importMatches(this.catalog, p, s)));
  }

  /**
   * True when a resolved package value comes from one of the packages.
   * @param {object} v  { pkg, spec }
   * @param {string[]} packages
   * @returns {boolean}
   */
  fromPackages(v, packages) {
    const spec = v.spec || v.pkg;
    return (packages || []).some((p) => importMatches(this.catalog, p, spec) || importMatches(this.catalog, p, v.pkg));
  }

  /**
   * The name a package value resolves to: its path, without 'default' (default and namespace
   * imports add no name).
   * @param {object} v
   * @returns {string}
   */
  static nameOf(v) {
    return (v.path || []).filter((p) => p !== 'default').join('.');
  }

  /**
   * Every AI call site in a file, plus issues: [{ entry, matcher, kind, node, fi }], [{ issue }].
   * `hostsSeen` collects the string literals that spell an AI host and are accounted for (the URL
   * of a request that was read, an SDK client's configuration, a realtime socket whose events were
   * read), as "<file>\0<token start>" keys, for hostIssues().
   * @param {object} fi
   * @param {object} ctx
   * @param {Set<string>} [hostsSeen]
   * @returns {{sites: object[], issues: object[]}}
   */
  findSites(fi, ctx, hostsSeen = new Set()) {
    const sites = [];
    const issues = [];
    const sockets = new Set();
    const urlArgs = [];
    const visit = (n) => {
      if (ts.isCallExpression(n)) this.matchCall(n, fi, ctx, sites, issues, hostsSeen);
      else if (ts.isNewExpression(n)) this.matchNew(n, fi, ctx, sites, hostsSeen, sockets);
      else if (ts.isObjectLiteralExpression(n)) this.matchEvent(n, fi, ctx, sites);
      if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && n.arguments && n.arguments[0]) {
        const a0 = unwrap(n.arguments[0]);
        if (ts.isTemplateExpression(a0) || (ts.isBinaryExpression(a0) && a0.operatorToken.kind === ts.SyntaxKind.PlusToken)) urlArgs.push(a0);
      }
      ts.forEachChild(n, visit);
    };
    visit(fi.sf);
    if (sites.some((s) => s.kind === 'event')) {
      for (const key of sockets) hostsSeen.add(key);
      // a socket opened through a helper (this.openSocket(`${config.realtime.url}?model=...`)):
      // a ws:// or wss:// address built in this file is the realtime connection whose events were read
      if (sockets.opened) for (const a of urlArgs) this.noteSocketUrl(a, fi, hostsSeen);
    }
    return { sites, issues };
  }

  /**
   * The value of a callee when it can name a package export: an identifier or a property chain
   * whose root is an import or a variable (an alias such as `import { generateText as gen }` or
   * `const { Agent } = require('...')`). Null for anything else.
   * @param {import('typescript').Expression} callee  unwrapped
   * @param {object} fi
   * @returns {object|null}
   */
  calleeValue(callee, fi) {
    let root = callee;
    while (ts.isPropertyAccessExpression(root)) root = unwrap(root.expression);
    if (isRequireCall(root)) return this.ev.evaluate(callee, this.ev.ctxFor(fi));
    if (!ts.isIdentifier(root)) return null;
    const d = scope.lookup(root, root.text);
    if (!d || !['import', 'const', 'let', 'var'].includes(d.kind)) return null;
    return this.ev.evaluate(callee, this.ev.ctxFor(fi));
  }

  /**
   * Callee or construct candidates for a package value: looked up by the local name and by the
   * name the import resolves to (aliases), each kept once.
   * @param {Map<string, object[]>} table  this.callees or this.constructs
   * @param {string} local  the name written at the call
   * @param {string} resolved  Matcher.nameOf(value)
   * @returns {object[]}
   */
  candidatesFor(table, local, resolved) {
    const out = [];
    for (const key of new Set([local, resolved.split('.').pop()])) {
      for (const c of table.get(key) || []) if (!out.includes(c)) out.push(c);
    }
    return out;
  }

  /**
   * A call expression: callee entries first, then method chains, then HTTP clients.
   * @param {import('typescript').CallExpression} n
   * @param {object} fi
   * @param {object} ctx
   * @param {object[]} sites
   * @param {object[]} issues
   * @param {Set<string>} hostsSeen
   */
  matchCall(n, fi, ctx, sites, issues, hostsSeen) {
    const callee = unwrap(n.expression);
    const last = memberNameOf(callee);
    if (!last) return;
    const hits = [];
    const cv = this.calleeValue(callee, fi);
    if (cv && cv.k === 'pkg') {
      const name = Matcher.nameOf(cv);
      for (const c of this.candidatesFor(this.callees, last, name)) {
        if (!(name === c.name || name.endsWith('.' + c.name))) continue;
        if ((c.entry.packages || []).length && !this.fromPackages(cv, c.entry.packages)) continue;
        hits.push({ ...c, how: 'callee', score: 1000 + c.tokens * 10 + (this.importsAny(fi, c.entry.packages) ? 1 : 0) });
      }
      this.noteClientConfig(n, cv, fi, hostsSeen);
    }
    if (!hits.length && isNamedMember(callee)) {
      const chainCands = this.chains.get(last);
      if (chainCands) this.matchChains(n, callee, chainCands, fi, ctx, hits);
    }
    if (hits.length) {
      hits.sort((a, b) => b.score - a.score || a.order - b.order);
      const best = hits[0];
      if (best.how === 'possible') {
        issues.push({ file: fi.rel, line: lineOf(fi, n), kind: 'possible-call',
          message: `This looks like ${article(best.entry.label)} (.${best.chain.join('.')}), but Iris could not confirm `
            + `the client comes from ${(best.entry.packages || []).join(' or ')}.` });
        return;
      }
      sites.push({ entry: best.entry, matcher: best.matcher, kind: 'call', node: n, fi });
      return;
    }
    this.matchHttp(n, callee, last, fi, ctx, sites, issues, hostsSeen);
  }

  /**
   * True when a package value comes from an AI package (the catalog's, or a provider factory
   * scope such as @ai-sdk/*).
   * @param {object} v  { pkg, spec }
   * @returns {boolean}
   */
  isAiPackage(v) {
    return this.fromPackages(v, [...this.allPackages, ...CLIENT_CONFIG_PACKAGES]);
  }

  /**
   * True when calling this value only reads its arguments: an AI SDK function or method (the
   * catalog's packages), or an HTTP client of the catalog's http table (fetch, axios.post...).
   * @param {object} v  the callee's value
   * @param {import('typescript').Expression} [callee]
   * @returns {boolean}
   */
  isReader(v, callee) {
    if (!v) return false;
    if ((v.k === 'pkg' || v.k === 'pkgCall' || v.k === 'pkgInst') && this.isAiPackage(v)) return true;
    const c = callee ? unwrap(callee) : null;
    if (c && ts.isPropertyAccessExpression(c) && this.endsWithAiChain(c)) return true;
    return this.httpClients.some((hc) => hc.callee && this.httpClientMatches(hc, v, c || { kind: -1 }));
  }

  /**
   * True when a property chain ends with one of the catalog's method chains of two or more names
   * (x.chat.completions.create, this.client.responses.stream): an AI SDK method, whatever the
   * receiver. Single names (invoke, generate...) are too common to count.
   * @param {import('typescript').PropertyAccessExpression} callee
   * @returns {boolean}
   */
  endsWithAiChain(callee) {
    const names = [];
    for (let e = callee; isNamedMember(e); e = unwrap(e.expression)) names.unshift(memberNameOf(e));
    const cands = this.chains.get(names[names.length - 1]) || [];
    return cands.some((c) => c.chain.length >= 2 && c.chain.length <= names.length
      && c.chain.every((name, i) => names[names.length - c.chain.length + i] === name));
  }

  /**
   * Marks the AI hosts an AI package's call or constructor receives as configuration (new
   * OpenAI({ baseURL }), createOpenAI({ baseURL })): the SDK makes those requests, and its own
   * calls are matched by the catalog, so they are not unread raw requests.
   * @param {import('typescript').CallExpression|import('typescript').NewExpression} n
   * @param {object} cv  the callee's value
   * @param {object} fi
   * @param {Set<string>} hostsSeen
   */
  noteClientConfig(n, cv, fi, hostsSeen) {
    if (!this.hosts.length || !cv || cv.k !== 'pkg' || !this.isAiPackage(cv)) return;
    for (const arg of n.arguments || []) this.noteHostsIn(arg, this.ev.ctxFor(fi), hostsSeen, 0);
  }

  /**
   * noteHosts for an expression, through the values it can take: each branch of `a || b`,
   * `a ?? b`, `a && b` and `c ? a : b` (new OpenAI({ baseURL: baseURL || OPENAI_URL })).
   * @param {import('typescript').Expression} expr
   * @param {object} ctx
   * @param {Set<string>} into
   * @param {number} depth
   */
  noteHostsIn(expr, ctx, into, depth) {
    if (!expr || depth > 4) return;
    const e = unwrap(expr);
    if (ts.isConditionalExpression(e)) {
      this.noteHostsIn(e.whenTrue, ctx, into, depth + 1);
      this.noteHostsIn(e.whenFalse, ctx, into, depth + 1);
      return;
    }
    if (ts.isBinaryExpression(e) && LOGICAL_OPS.has(e.operatorToken.kind)) {
      this.noteHostsIn(e.left, ctx, into, depth + 1);
      this.noteHostsIn(e.right, ctx, into, depth + 1);
      return;
    }
    this.noteHosts(this.ev.evaluate(e, this.ev.deeper(ctx)), into, depth);
  }

  /**
   * Adds the literals of a value (a string, or the string members of object literals, a few
   * levels deep) that spell an AI host to `into`.
   * @param {object} v
   * @param {Set<string>} into
   * @param {number} depth
   */
  noteHosts(v, into, depth) {
    if (!v || depth > 4) return;
    if (v.k === 'str') {
      for (const s of v.segs) {
        if (s.type === 'text' && s.fi && this.hosts.some((h) => h.hosts.some((host) => s.value.includes(host)))) into.add(`${s.fi.rel}\0${s.start}`);
      }
      return;
    }
    if (v.k !== 'obj') return;
    for (const prop of v.node.properties) {
      const init = ts.isPropertyAssignment(prop) ? prop.initializer : ts.isShorthandPropertyAssignment(prop) ? prop.name : null;
      if (init) this.noteHostsIn(init, v.ctx, into, depth + 1);
    }
  }

  /**
   * Method-chain matching with receiver checks (receiverFrom, requiresPackage, foreign packages).
   * @param {import('typescript').CallExpression} n
   * @param {import('typescript').PropertyAccessExpression} callee
   * @param {object[]} cands
   * @param {object} fi
   * @param {object} ctx
   * @param {object[]} hits
   */
  matchChains(n, callee, cands, fi, ctx, hits) {
    const chain = this.chainOf(callee, fi);
    for (const c of cands) {
      const L = c.chain.length;
      if (chain.names.length < L) continue;
      let ok = true;
      for (let i = 0; i < L; i++) if (chain.names[chain.names.length - L + i] !== c.chain[i]) { ok = false; break; }
      if (!ok) continue;
      if (chain.names.length === L && chain.rootIsName) continue;   // needs a receiver
      const receiver = chain.receiverAt(chain.names.length - L);
      const verdict = this.chainVerdict(c, receiver, fi);
      if (verdict === 'reject') continue;
      if (verdict === 'possible') { hits.push({ ...c, how: 'possible', score: -1 }); continue; }
      hits.push({ ...c, how: 'chain', score: 100 + c.tokens * 10 + (verdict === 'confident' ? 5 : 0) + (this.importsAny(fi, c.entry.packages) ? 1 : 0) });
    }
  }

  /**
   * The names of a property chain, from its root (aliases of member chains followed), and a way
   * to get the receiver expression's value for a chain suffix.
   * @param {import('typescript').PropertyAccessExpression} callee
   * @param {object} fi
   * @returns {{names: string[], rootIsName: boolean, receiverAt: (k: number) => object}}
   */
  chainOf(callee, fi) {
    const links = [];
    let e = callee;
    while (ts.isPropertyAccessExpression(e) || (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression))
      || ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e)) {
      if (ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e)) { e = e.expression; continue; }
      links.unshift({ name: ts.isPropertyAccessExpression(e) ? e.name.text : e.argumentExpression.text, node: e });
      e = e.expression;
    }
    let root = e;
    let rootCtx = this.ev.ctxFor(fi);
    const prefix = [];
    // follow `const chat = openai.chat` so chat.completions.create(...) is openai.chat.completions.create
    for (let hops = 0; hops < 4 && ts.isIdentifier(root); hops++) {
      const init = this.ev.constInitializer(root, rootCtx);
      if (!init) break;
      const target = unwrap(init.node);
      if (!ts.isPropertyAccessExpression(target)) break;
      const sub = [];
      let t = target;
      while (ts.isPropertyAccessExpression(t)) { sub.unshift(t.name.text); t = unwrap(t.expression); }
      prefix.unshift(...sub);
      root = t;
      rootCtx = init.ctx;
    }
    const rootIsName = ts.isIdentifier(root) || root.kind === ts.SyntaxKind.ThisKeyword;
    const rootName = ts.isIdentifier(root) ? root.text : root.kind === ts.SyntaxKind.ThisKeyword ? 'this' : null;
    const names = [...(rootName ? [rootName] : []), ...prefix, ...links.map((l) => l.name)];
    const ev = this.ev;
    return {
      names,
      rootIsName,
      // the value of the receiver: the root followed by the first k names after it
      receiverAt: (k) => {
        let v = ev.evaluate(root, ev.deeper(rootCtx));
        // getClient().messages.create(...): the client a project function makes or keeps
        if (v.k === 'unknown' && ts.isCallExpression(unwrap(root))) v = this.factoryOrigin(unwrap(root), rootCtx) || v;
        const steps = names.slice(rootName ? 1 : 0, k);
        for (const s of steps) v = ev.getMember(v, s, callee, rootCtx);
        return v;
      },
    };
  }

  /**
   * The package value a project function returns when every value it can return is made by one
   * package: `return twilio(...)`, or a module variable it fills in once
   * (`client ??= new Anthropic(); return client;`). Null otherwise.
   * @param {import('typescript').CallExpression} call
   * @param {object} ctx
   * @returns {object|null}
   */
  factoryOrigin(call, ctx) {
    const ev = this.ev;
    const fnv = ev.evaluate(unwrap(call.expression), ev.deeper(ctx));
    if (!fnv || fnv.k !== 'fn' || !fnv.node.body) return null;
    const fn = fnv.node;
    const fctx = ev.ctxFor(fnv.ctx.fi);
    const exprs = [];
    if (!ts.isBlock(fn.body)) exprs.push(fn.body);
    else {
      const visit = (n) => {
        if (n !== fn.body && scope.isFunctionLike(n)) return;
        if (ts.isReturnStatement(n)) exprs.push(n.expression || null);
        ts.forEachChild(n, visit);
      };
      visit(fn.body);
    }
    if (!exprs.length) return null;
    const values = [];
    for (const e of exprs) {
      if (!e) return null;
      const u = unwrap(e);
      const d = ts.isIdentifier(u) ? scope.lookup(u, u.text) : null;
      if (d && (d.kind === 'let' || d.kind === 'var') && !(d.path && d.path.length)) {
        const sources = [d.init || null];
        for (const w of scope.writesTo(d)) {
          if (!['=', '??=', '||='].includes(w.op)) return null;
          sources.push(w.node.right);
        }
        for (const src of sources) values.push(src ? ev.evaluate(src, ev.deeper(fctx)) : { k: 'undef' });
      } else {
        values.push(ev.evaluate(e, ev.deeper(fctx)));
      }
    }
    const made = values.filter((v) => !(v.k === 'undef' || v.k === 'null' || v.k === 'missing'));
    if (!made.length || !made.every((v) => v.k === 'pkgCall' || v.k === 'pkgInst')) return null;
    if (!made.every((v) => (v.spec || v.pkg) === (made[0].spec || made[0].pkg))) return null;
    return made[0];
  }

  /**
   * True when a value another package made may wrap an AI client: one of the arguments of the
   * call that made it is a value from a catalog package (`observe(new OpenAI())`).
   * @param {object} origin  a pkgCall / pkgInst value
   * @returns {boolean}
   */
  mayWrapAiClient(origin) {
    const n = origin.node && unwrap(origin.node);
    let made = n;
    while (made && (ts.isPropertyAccessExpression(made) || ts.isElementAccessExpression(made))) made = unwrap(made.expression);
    if (!made || !(ts.isCallExpression(made) || ts.isNewExpression(made)) || !origin.ctx) return true;
    const all = [...this.allPackages, ...CLIENT_CONFIG_PACKAGES];
    return (made.arguments || []).some((a) => {
      if (ts.isSpreadElement(a)) return true;
      const v = this.ev.evaluate(a, this.ev.deeper(origin.ctx));
      return (v.k === 'pkgInst' || v.k === 'pkgCall' || v.k === 'pkg') && this.fromPackages(v, all);
    });
  }

  /**
   * Whether a method-chain match stands, per the receiver:
   * 'confident' (the receiver is made by the entry's package), 'match', 'possible' (a generic
   * chain in a file without the package), or 'reject'.
   * @param {object} c
   * @param {object} receiver  the receiver's value
   * @param {object} fi
   * @returns {'confident'|'match'|'possible'|'reject'}
   */
  chainVerdict(c, receiver, fi) {
    const pk = c.entry.packages || [];
    const origin = receiver && (receiver.k === 'pkgInst' || receiver.k === 'pkgCall' || receiver.k === 'pkg') ? receiver : null;
    if (c.receiverFrom) {
      if (!origin) return 'reject';
      const made = Matcher.nameOf(origin);
      const ok = c.receiverFrom.some((r) => made === r || made.endsWith('.' + r));
      if (!ok) return 'reject';
      if (pk.length && !this.fromPackages(origin, pk)) return 'reject';
      return 'confident';
    }
    if (origin) {
      if (!pk.length || this.fromPackages(origin, pk)) return 'confident';
      if ([...this.allPackages].some((p) => importMatches(this.catalog, p, origin.spec || origin.pkg))) return 'reject';
      // made by another package from no AI client (twilio(sid, token).messages.create): not this API
      if (!this.importsAny(fi, pk) && !this.mayWrapAiClient(origin)) return 'reject';
      if (!this.importsAny(fi, pk)) return 'possible';
    }
    if (c.entry.requiresPackage && pk.length && !this.importsAny(fi, pk)) {
      return c.chain.length === 1 && GENERIC_NAMES.has(c.chain[0]) ? 'reject' : 'possible';
    }
    if (receiver && receiver.k === 'obj') return 'reject';   // a plain object literal is not a client
    return 'match';
  }

  /**
   * new X(...) for construct entries (aliases resolved), plus the bookkeeping for AI hosts:
   * an AI SDK client's configuration, or a WebSocket to an AI host.
   * @param {import('typescript').NewExpression} n
   * @param {object} fi
   * @param {object} ctx
   * @param {object[]} sites
   * @param {Set<string>} hostsSeen
   * @param {Set<string>} sockets  host literals of WebSockets (accounted for when the file has event sites)
   */
  matchNew(n, fi, ctx, sites, hostsSeen = new Set(), sockets = new Set()) {
    const callee = unwrap(n.expression);
    const last = memberNameOf(callee);
    if (!last) return;
    if (ts.isIdentifier(callee) && callee.text === 'WebSocket' && !scope.lookup(callee, 'WebSocket')) {
      this.noteSocket(n, fi, sockets);
      return;
    }
    const cv = this.calleeValue(callee, fi);
    if (!cv || cv.k !== 'pkg') return;
    if (SOCKET_PACKAGES.has(cv.pkg)) { this.noteSocket(n, fi, sockets); return; }
    this.noteClientConfig(n, cv, fi, hostsSeen);
    const name = Matcher.nameOf(cv);
    const hits = [];
    for (const c of this.candidatesFor(this.constructs, last, name)) {
      if (!(name === c.name || name.endsWith('.' + c.name))) continue;
      if ((c.entry.packages || []).length && !this.fromPackages(cv, c.entry.packages)) continue;
      hits.push({ ...c, score: c.tokens * 10 + (this.importsAny(fi, c.entry.packages) ? 1 : 0) });
    }
    if (!hits.length) return;
    hits.sort((a, b) => b.score - a.score || a.order - b.order);
    sites.push({ entry: hits[0].entry, matcher: hits[0].matcher, kind: 'call', node: n, fi });
  }

  /**
   * Remembers the AI-host literals of a WebSocket's URL argument.
   * @param {import('typescript').NewExpression} n
   * @param {object} fi
   * @param {Set<string>} sockets
   */
  noteSocket(n, fi, sockets) {
    sockets.opened = true;
    const url = (n.arguments || [])[0];
    if (url) this.noteHosts(this.ev.evaluate(url, this.ev.ctxFor(fi)), sockets, 0);
  }

  /**
   * Notes the AI-host literals of an address built in a template or with +, when its text (or the
   * value of its first piece) starts with ws:// or wss://.
   * @param {import('typescript').Expression} expr
   * @param {object} fi
   * @param {Set<string>} into
   */
  noteSocketUrl(expr, fi, into) {
    const ctx = this.ev.ctxFor(fi);
    const pieces = ts.isTemplateExpression(expr) ? [expr, ...expr.templateSpans.map((sp) => sp.expression)] : [expr];
    for (const p of pieces) {
      const v = this.ev.evaluate(p, ctx);
      if (v.k !== 'str') continue;
      const first = v.segs.find((sg) => sg.type !== 'text' || sg.value !== '');
      if (first && first.type === 'text' && /^wss?:\/\//i.test(first.value)) this.noteHosts(v, into, 0);
    }
  }

  /**
   * An object literal with an eventObject key/value.
   * @param {import('typescript').ObjectLiteralExpression} n
   * @param {object} fi
   * @param {object} ctx
   * @param {object[]} sites
   */
  matchEvent(n, fi, ctx, sites) {
    if (!this.events.length) return;
    for (const prop of n.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const key = modules.propName(prop.name);
      if (key === null) continue;
      const cands = this.events.filter((e) => e.key === key);
      if (!cands.length) continue;
      const value = textOf(this.ev.evaluate(prop.initializer, this.ev.ctxFor(fi)));
      const hit = cands.find((e) => e.value === value);
      if (!hit) continue;
      if (hit.entry.requiresPackage && !this.importsAny(fi, hit.entry.packages)) continue;
      sites.push({ entry: hit.entry, matcher: hit.matcher, kind: 'event', node: n, fi });
      return;
    }
  }

  /**
   * An HTTP client call (catalog.http.javascript) to an AI host.
   * @param {import('typescript').CallExpression} n
   * @param {import('typescript').Expression} callee
   * @param {string} last
   * @param {object} fi
   * @param {object} ctx
   * @param {object[]} sites
   * @param {object[]} issues
   * @param {Set<string>} hostsSeen
   */
  matchHttp(n, callee, last, fi, ctx, sites, issues, hostsSeen) {
    if (!this.hosts.length || !this.httpClients.length) return;
    if (!this.httpNames) {
      this.httpNames = new Set(this.httpClients.flatMap((hc) => (hc.callee ? [hc.callee.split('.').pop()] : hc.methodChain ? [hc.methodChain[hc.methodChain.length - 1]] : [])));
      this.httpPackages = [...new Set(this.httpClients.flatMap((hc) => hc.packages || []))];
    }
    const root = rootName(callee);
    const rootDecl = root ? require('./scope').lookup(root, root.text) : null;
    const importedClient = rootDecl && rootDecl.kind === 'import' && rootDecl.module
      && this.httpPackages.some((p) => importMatches(this.catalog, p, rootDecl.module));
    if (!this.httpNames.has(last) && !importedClient) return;
    const fctx = this.ev.ctxFor(fi);
    let client = null;
    let cv = null;
    let madeBy = null;
    for (const hc of this.httpClients) {
      if (hc.callee) {
        cv = cv || this.ev.evaluate(callee, fctx);
        if (this.httpClientMatches(hc, cv, callee)) { client = hc; break; }
      } else if (hc.methodChain && isNamedMember(callee) && hc.methodChain[hc.methodChain.length - 1] === last) {
        const chain = this.chainOf(callee, fi);
        const receiver = chain.receiverAt(chain.names.length - hc.methodChain.length);
        const origin = receiver && (receiver.k === 'pkgCall' || receiver.k === 'pkgInst') ? receiver : null;
        const made = origin ? Matcher.nameOf(origin) : '';
        if (origin && (hc.receiverFrom || []).some((r) => made === r || made.endsWith('.' + r)) && this.fromPackages(origin, hc.packages)) {
          client = hc;
          madeBy = origin;
          break;
        }
      }
    }
    if (!client) return;
    const spelled = new Set();
    let url = this.requestUrl(n, client, madeBy, fctx, spelled);
    let hit = url === null ? null : this.hosts.find((h) => h.hosts.some((host) => url.includes(host)));
    if (!hit) {
      // A configured URL/port can have a known AI default. Read all source alternatives;
      // never read process.env or claim that the running app selected the default.
      const at = this.locateHttpPart(n, client.url, fctx);
      const alternatives = at ? this.urlAlternatives(at.node, at.ctx, spelled, 0) : [];
      hit = this.hosts.find((h) => h.hosts.some((host) => alternatives.some((u) => u.includes(host))));
      if (hit) url = alternatives.find((u) => hit.hosts.some((host) => u.includes(host)));
    }
    if (!hit) return;
    // the literals that spell the URL are accounted for: this request is read
    for (const k of spelled) hostsSeen.add(k);
    if (isManagementRequest(hit.entry.provider, url)) return;
    sites.push({ entry: hit.entry, matcher: hit.matcher, kind: 'http', node: n, fi, client });
  }

  /**
   * The URL of an HTTP request as far as the code spells it, with NUL for each part known only at
   * runtime, or null when nothing of it is known. A relative URL is joined to the base URL of
   * the client that makes the request when the catalog names one (axios.create({ baseURL })).
   * @param {import('typescript').CallExpression} n
   * @param {object} client  the catalog's HttpClient entry
   * @param {object|null} madeBy  the receiver's value, for a client made by a call
   * @param {object} ctx
   * @param {Set<string>} spelled  receives the host literals the URL is spelled with
   * @returns {string|null}
   */
  requestUrl(n, client, madeBy, ctx, spelled) {
    const urlAt = this.locateHttpPart(n, client.url, ctx);
    let url = urlAt ? this.urlTextOf(urlAt.node, urlAt.ctx, spelled, 0) : null;
    if (url !== null && client.baseUrl && madeBy && madeBy.node && ts.isCallExpression(madeBy.node) && !ABSOLUTE_URL.test(url)) {
      const baseAt = locatePath(this.ev, madeBy.node.arguments, String(client.baseUrl).split('.'), madeBy.ctx || ctx, madeBy.node);
      if (baseAt && !baseAt.absent && !baseAt.unknown) {
        const base = this.urlTextOf(baseAt.node, baseAt.ctx, spelled, 0);
        // axios's combineURLs; a URL that starts with a value known only at runtime may be absolute
        if (!url.startsWith(GAP)) url = url ? `${base.replace(/\/?\/$/, '')}/${url.replace(/^\/+/, '')}` : base;
      }
    }
    if (url === null || url.split(GAP).join('') === '') return null;
    return url;
  }

  /** Source URL alternatives, bounded to avoid expanding a large expression tree. */
  urlAlternatives(node, ctx, spelled, depth) {
    if (!node || depth > 12) return [GAP];
    const e = unwrap(node);
    const read = (n, c = ctx) => this.urlAlternatives(n, c, spelled, depth + 1);
    const join = (left, right) => [...new Set(left.flatMap((a) => right.map((b) => a + b)))].slice(0, 16);
    const truth = (v) => {
      if (v.k === 'bool') return v.b;
      if (['null', 'undef', 'missing'].includes(v.k)) return false;
      if (v.k === 'num') return Boolean(v.n);
      const text = textOf(v);
      return text === null ? null : Boolean(text);
    };
    if (ts.isNumericLiteral(e)) return [String(Number(e.text))];
    if (ts.isIdentifier(e)) {
      const init = this.ev.constInitializer(e, ctx);
      if (init) return read(init.node, init.ctx);
    }
    if (ts.isBinaryExpression(e)) {
      if (e.operatorToken.kind === ts.SyntaxKind.PlusToken) return join(read(e.left), read(e.right));
      if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
        const left = this.ev.evaluate(e.left, this.ev.deeper(ctx));
        if (e.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
          const t = truth(left);
          if (t !== null) return read(t ? e.left : e.right);
        } else if (['null', 'undef', 'missing'].includes(left.k)) return read(e.right);
        else if (['str', 'num', 'bool', 'obj', 'arr', 'fn'].includes(left.k)) return read(e.left);
        return [...new Set([...read(e.left), ...read(e.right)])].slice(0, 16);
      }
    }
    if (ts.isConditionalExpression(e)) {
      const t = truth(this.ev.evaluate(e.condition, this.ev.deeper(ctx)));
      if (t !== null) return read(t ? e.whenTrue : e.whenFalse);
      return [...new Set([...read(e.whenTrue), ...read(e.whenFalse)])].slice(0, 16);
    }
    if (ts.isTemplateExpression(e)) {
      let result = [e.head.text];
      for (const span of e.templateSpans) result = join(result, read(span.expression).map((v) => v + span.literal.text));
      return result;
    }
    if (ts.isCallExpression(e) && e.arguments.length === 1) {
      const fn = this.ev.evaluate(e.expression, this.ev.deeper(ctx));
      if (fn.k === 'global' && ['Number', 'String'].includes(fn.path.join('.'))) {
        return read(e.arguments[0]).map((v) => v.includes(GAP) ? GAP : fn.path[0] === 'Number' ? String(Number(v)) : v);
      }
    }
    return [this.urlTextOf(e, ctx, spelled, 0)];
  }

  /**
   * The text of a URL expression, following values exactly (unlike prompt text, where every ${}
   * is a placeholder): string literals, templates and + of known parts, constants, and
   * new URL(path, base) evaluated by the WHATWG URL rules (Node's URL). Each part known only at
   * runtime is a NUL.
   * @param {import('typescript').Expression} node
   * @param {object} ctx
   * @param {Set<string>} spelled
   * @param {number} depth
   * @returns {string}
   */
  urlTextOf(node, ctx, spelled, depth) {
    if (!node || depth > 8) return GAP;
    const e = unwrap(node);
    if (ts.isStringLiteralLike(e)) {
      this.noteHosts(this.ev.evaluate(e, this.ev.deeper(ctx)), spelled, 0);
      return e.text;
    }
    if (ts.isTemplateExpression(e)) {
      this.noteHosts(this.ev.evaluate(e, this.ev.deeper(ctx)), spelled, 0);
      let t = e.head.text;
      for (const span of e.templateSpans) t += this.urlTextOf(span.expression, ctx, spelled, depth + 1) + span.literal.text;
      return t;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return this.urlTextOf(e.left, ctx, spelled, depth + 1) + this.urlTextOf(e.right, ctx, spelled, depth + 1);
    }
    if (ts.isNewExpression(e) && e.arguments && e.arguments.length >= 1 && e.arguments.length <= 2) {
      const cv = this.ev.evaluate(e.expression, this.ev.deeper(ctx));
      if (cv.k !== 'global' || cv.path.join('.') !== 'URL') return GAP;
      const path = this.urlTextOf(e.arguments[0], ctx, spelled, depth + 1);
      const base = e.arguments[1] ? this.urlTextOf(e.arguments[1], ctx, spelled, depth + 1) : undefined;
      if (path.includes(GAP) || (base !== undefined && base.includes(GAP))) return GAP;
      try {
        return new URL(path, base).href;
      } catch {
        return GAP;
      }
    }
    if (ts.isIdentifier(e)) {
      const init = this.ev.constInitializer(e, ctx);
      if (init) return this.urlTextOf(init.node, init.ctx, spelled, depth + 1);
    }
    const v = this.ev.evaluate(e, this.ev.deeper(ctx));
    if (v.k !== 'str') return GAP;
    this.noteHosts(v, spelled, 0);
    return v.segs.map((seg) => (seg.type === 'text' ? seg.value : GAP)).join('');
  }

  /**
   * Whether an HTTP client entry's callee is this call: 'fetch' (global or imported), 'axios.post',
   * 'axios' (the default export itself), 'ky.post'...
   * @param {object} hc
   * @param {object} cv  the callee's value
   * @param {import('typescript').Expression} callee
   * @returns {boolean}
   */
  httpClientMatches(hc, cv, callee) {
    const want = hc.callee;
    if (cv.k === 'global') return Boolean(hc.global) && (cv.path.join('.') === want || cv.path.join('.') === `globalThis.${want}`);
    if (cv.k === 'unknown' && hc.global && ts.isIdentifier(callee) && callee.text === want) return false;
    if (cv.k !== 'pkg' || !this.fromPackages(cv, hc.packages || [])) return false;
    const name = Matcher.nameOf(cv);
    const pkgShort = cv.pkg.split('/').pop();
    if (name === want || `${pkgShort}.${name}` === want) return true;
    if (name === '' && (want === pkgShort || want === 'fetch')) return true;   // default import of the client function
    return false;
  }

  /**
   * Locates the URL or a body argument of an HTTP call: a position, an 'arg.path', or alternatives.
   * @param {import('typescript').CallExpression} n
   * @param {number|string|Array<number|string>} spec
   * @param {object} ctx
   * @returns {{v: object, node: object, ctx: object}|null}
   */
  locateHttpPart(n, spec, ctx) {
    const options = Array.isArray(spec) ? spec : [spec];
    for (const s of options) {
      const at = locatePath(this.ev, n.arguments, String(s).split('.'), ctx, n);
      if (at && !at.absent && !at.unknown) return at;
    }
    return null;
  }

  /**
   * The known text of a URL value (placeholders kept as gaps), or null when nothing is known.
   * @param {object} v
   * @returns {string|null}
   */
  urlText(v) {
    if (v.k !== 'str') return null;
    const t = v.segs.map((s) => (s.type === 'text' ? s.value : '\u0000')).join('');
    return t.replace(/\u0000/g, '') === '' ? null : t;
  }

  /**
   * The JSON body of an HTTP call, per the client's body list: { v, node, ctx } or { unknown }.
   * @param {import('typescript').CallExpression} n
   * @param {object} hc
   * @param {object} ctx
   * @returns {object}
   */
  httpBody(n, hc, ctx) {
    for (const b of hc.body || []) {
      const at = locatePath(this.ev, n.arguments, String(b.arg).split('.'), ctx, n);
      if (!at || at.absent) continue;
      if (at.unknown) return at;
      if (b.encoding === 'object') return at;
      const json = this.jsonStringifyArg(at, ctx);
      if (json) return json;
      return { unknown: R.json, node: at.node, ctx: at.ctx, deps: depsOf(at.v) };
    }
    return { absent: true };
  }

  /**
   * For a JSON.stringify(obj) body (written inline or held in a const), the object.
   * @param {{v: object, node: object, ctx: object}} at
   * @param {object} ctx
   * @returns {{v: object, node: object, ctx: object}|null}
   */
  jsonStringifyArg(at, ctx) {
    return jsonStringifyTarget(this.ev, at);
  }


  /**
   * One 'possible-call' issue per AI host a file spells in a string literal that nothing accounts
   * for (see findSites): a request to it that Iris could not read may be there.
   * @param {object} fi
   * @param {Set<string>} hostsSeen
   * @param {object[]} issues
   */
  hostIssues(fi, hostsSeen, issues) {
    const done = new Set();
    for (const h of this.hosts) {
      for (const host of h.hosts) {
        if (done.has(host)) continue;
        const tok = findInStringLiterals(fi, host, (start) => !hostsSeen.has(`${fi.rel}\0${start}`));
        if (!tok) continue;
        done.add(host);
        const socket = /wss?:\/\/$/i.test(tok.text.slice(0, tok.text.indexOf(host)));
        issues.push({ file: fi.rel, line: fi.map.position(tok.start).line, kind: 'possible-call',
          message: socket
            ? `Names a WebSocket address on ${host}, but Iris found no realtime event in this file that it can read.`
            : `Mentions ${host}, but Iris found no request to it with a JSON body it can read.` });
      }
    }
  }

  /**
   * The reason a value is a prompt fetched from a registry (catalog.remoteSources), or null.
   * @param {object} v
   * @returns {string|null}
   */
  remoteReason(v) {
    if (!v || v.k !== 'pkgCall') return null;
    const name = Matcher.nameOf(v);
    for (const r of this.remote) {
      if (!this.fromPackages(v, r.packages || [])) continue;
      if (r.callee && (name === r.callee || name.endsWith('.' + r.callee))) return r.reason;
      if (r.methodChain && name.endsWith(r.methodChain.join('.'))) return r.reason;
    }
    return null;
  }
}

/**
 * The first string literal or template chunk in a file whose text contains `needle` and that
 * `accept(tokenStart)` keeps.
 * @param {object} fi
 * @param {string} needle
 * @param {(start: number) => boolean} [accept]
 * @returns {{start: number, text: string}|null}  start is a UTF-16 index
 */
function findInStringLiterals(fi, needle, accept = () => true) {
  let found = null;
  const visit = (n) => {
    if (found) return;
    const isLiteral = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || n.kind === ts.SyntaxKind.TemplateHead
      || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail;
    if (isLiteral && String(n.text).includes(needle) && accept(n.getStart(fi.sf))) {
      found = { start: n.getStart(fi.sf), text: String(n.text) };
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(fi.sf);
  return found;
}

/**
 * True for `require('x')` with a string literal and no local `require`.
 * @param {import('typescript').Node} n
 * @returns {boolean}
 */
function isRequireCall(n) {
  return ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'require'
    && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0]) && !scope.lookup(n.expression, 'require');
}

/**
 * Walks a slot path from call arguments: the first step is a position or (with objectArg) a
 * property of the options object; then properties; '[*]' steps into every list item.
 * Returns one location, or { absent } / { unknown }.
 * @param {object} ev
 * @param {readonly object[]} args
 * @param {string[]} path
 * @param {object} ctx
 * @param {object} callNode
 * @returns {object}
 */
function locatePath(ev, args, path, ctx, callNode) {
  const first = path[0];
  const index = /^\d+$/.test(first) ? Number(first) : null;
  if (index === null) return { absent: true };
  for (let i = 0; i <= index && i < args.length; i++) {
    if (ts.isSpreadElement(args[i])) return { unknown: R.spreadArgs, node: args[i], ctx, deps: [] };
  }
  const arg = args[index];
  if (!arg) return { absent: true };
  let cur = { v: ev.evaluate(arg, ev.deeper(ctx)), node: arg, ctx };
  for (const step of path.slice(1)) {
    cur = stepInto(ev, cur, step);
    if (cur.absent || cur.unknown) return cur;
  }
  return cur;
}

/**
 * One property step of a slot path.
 * @param {object} ev
 * @param {{v: object, node: object, ctx: object}} cur
 * @param {string} key
 * @returns {object}
 */
/**
 * For a JSON.stringify(obj) value (written inline or held in a const), the object; else null.
 * @param {object} ev
 * @param {{v: object, node: object, ctx: object}} at
 * @returns {{v: object, node: object, ctx: object}|null}
 */
function jsonStringifyTarget(ev, at) {
  let node = unwrap(at.node);
  let nctx = at.ctx;
  for (let hops = 0; hops < 4 && ts.isIdentifier(node); hops++) {
    const init = ev.constInitializer(node, nctx);
    if (!init) return null;
    node = unwrap(init.node);
    nctx = init.ctx;
  }
  if (!ts.isCallExpression(node)) return null;
  const fn = ev.evaluate(node.expression, ev.deeper(nctx));
  if (!(fn.k === 'global' && fn.path.join('.') === 'JSON.stringify') || !node.arguments[0]) return null;
  if (node.arguments[1] && !['null', 'undefined'].includes(unwrap(node.arguments[1]).getText(nctx.fi.sf))) {
    const rep = ev.evaluate(node.arguments[1], ev.deeper(nctx));
    if (!(rep.k === 'null' || rep.k === 'undef')) return null;
  }
  const arg = node.arguments[0];
  return { v: ev.evaluate(arg, ev.deeper(nctx)), node: arg, ctx: nctx };
}

function stepInto(ev, cur, key) {
  // a member of a JSON string the code builds with JSON.stringify({...}) (Bedrock's body)
  if (cur.v && cur.v.k !== 'obj' && cur.v.k !== 'param' && cur.node && cur.ctx) {
    const json = jsonStringifyTarget(ev, cur);
    if (json && json.v.k === 'obj') cur = json;
  }
  const v = cur.v;
  if (v.k === 'param') return { v: { ...v, path: v.path.concat([{ key }]), node: v.node }, node: cur.node, ctx: cur.ctx, partOfParam: true };
  if (v.k === 'undef' || v.k === 'null' || v.k === 'missing') return { absent: true };
  // a member of a known string, number or boolean (`systemPrompt: 'text'` read as
  // systemPrompt.append): such a value has none, so that slot is not there
  if (v.k === 'str' || v.k === 'num' || v.k === 'bool') return { absent: true };
  if (v.k !== 'obj' && v.k !== 'module' && v.k !== 'ns' && v.k !== 'json') {
    return { unknown: v.k === 'unknown' ? v.reason : R.options, node: cur.node, ctx: cur.ctx, deps: depsOf(v), value: v };
  }
  const m = ev.getMember(v, key, cur.node, cur.ctx);
  if (m.k === 'missing') return { absent: true };
  const memberNode = v.k === 'obj' ? objectMemberNode(v, key) : null;
  return { v: m, node: memberNode || cur.node, ctx: memberNode ? v.ctx : cur.ctx };
}

/**
 * The initializer node of the last definition of `key` in an object literal (null after a spread).
 * @param {object} v
 * @param {string} key
 * @returns {object|null}
 */
function objectMemberNode(v, key) {
  let found = null;
  for (const prop of v.node.properties) {
    if (ts.isSpreadAssignment(prop)) { found = null; continue; }
    const name = prop.name ? modules.propName(prop.name) : null;
    if (name !== key) continue;
    if (ts.isPropertyAssignment(prop)) found = prop.initializer;
    else if (ts.isShorthandPropertyAssignment(prop)) found = prop.name;
    else found = null;
  }
  return found;
}

/** A part of a URL known only when the app runs. */
const GAP = '\u0000';

/** An absolute URL (a scheme) or a protocol-relative one, as axios's isAbsoluteURL tests it. */
const ABSOLUTE_URL = /^([a-z][a-z\d+\-.]*:)?\/\//i;

/**
 * The name a callee ends in: f, a.b.f, or a.b['f'] with a literal key (a string or a template
 * with no substitutions); null for anything else (a computed key, a call result).
 * @param {import('typescript').Expression} e
 * @returns {string|null}
 */
function memberNameOf(e) {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e)) {
    const key = unwrap(e.argumentExpression);
    if (ts.isStringLiteralLike(key)) return key.text;
  }
  return null;
}

/**
 * True for a.f, and for a['f'] with a literal key.
 * @param {import('typescript').Expression} e
 * @returns {boolean}
 */
function isNamedMember(e) {
  return ts.isPropertyAccessExpression(e) || (ts.isElementAccessExpression(e) && memberNameOf(e) !== null);
}

/**
 * The identifier at the root of a callee (a in a.b.c), or null.
 * @param {import('typescript').Expression} e
 * @returns {import('typescript').Identifier|null}
 */
function rootName(e) {
  let n = unwrap(e);
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = unwrap(n.expression);
  return ts.isIdentifier(n) ? n : null;
}

/**
 * @param {Map} map
 * @param {string} key
 * @param {object} value
 */
function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

/**
 * The 1-based line of a node.
 * @param {object} fi
 * @param {import('typescript').Node} node
 * @returns {number}
 */
function lineOf(fi, node) {
  return fi.map.position(node.getStart(fi.sf)).line;
}

/**
 * "an OpenAI chat completion" / "a Gemini content".
 * @param {string} label
 * @returns {string}
 */
function article(label) {
  return `${/^[aeiouAEIOU]/.test(label) ? 'an' : 'a'} ${label}`;
}

module.exports = { Matcher, locatePath, stepInto, importedSpecs, importMatches, GENERIC_NAMES, lineOf };
