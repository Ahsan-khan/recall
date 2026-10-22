'use strict';

/**
 * The project's functions and the calls between them, for working out the AI workflows
 * (core/flows.js). Each named function, method, constructor, accessor and named arrow / function
 * expression is listed with the calls in its body, in source order. A callee is resolved to a
 * project function through the same evaluator that reads prompts: imports, re-exports, tsconfig
 * paths, workspace packages, CommonJS exports, `this.method()` and module aliases. A callee the
 * code does not pin down (a parameter, a value built at runtime) is left unresolved (null).
 *
 * LangGraph JS graphs (`addNode` / `addEdge` / `addSequence`) are reported on the function that
 * builds them as a frameworkOrder: the nodes in the order they run from START, as far as that
 * order is fixed by the code (it stops before a node whose next step depends on a condition).
 */

const { ts } = require('./parse');
const scope = require('./scope');
const { unwrap } = require('./resolve');
const { importedSpecs } = require('./calls');
const { enclosingOf, functionName } = require('./naming');

const LANGGRAPH = /^@langchain\/langgraph(\/|$)/;

/**
 * The callee as a short label: `steps.run`, `this.client.messages.create`, `getClient().send`.
 * @param {import('typescript').Expression} e
 * @param {object} fi
 * @returns {string}
 */
function calleeLabel(e, fi) {
  const n = unwrap(e);
  if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) return n.text;
  if (n.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (n.kind === ts.SyntaxKind.SuperKeyword) return 'super';
  if (ts.isPropertyAccessExpression(n)) return `${calleeLabel(n.expression, fi)}.${n.name.text}`;
  if (ts.isElementAccessExpression(n)) {
    const k = unwrap(n.argumentExpression);
    return `${calleeLabel(n.expression, fi)}[${ts.isStringLiteralLike(k) || ts.isNumericLiteral(k) ? k.getText(fi.sf) : '…'}]`;
  }
  if (ts.isCallExpression(n)) return `${calleeLabel(n.expression, fi)}()`;
  if (ts.isNewExpression(n)) return `new ${calleeLabel(n.expression, fi)}()`;
  return '(…)';
}

/**
 * True for a function node that is listed: it has a name the code knows it by.
 * @param {import('typescript').Node} n
 * @returns {boolean}
 */
function isListed(n) {
  return scope.isFunctionLike(n) && Boolean(n.body) && listedName(n) !== null;
}

/**
 * The name of a listed function, or null for an anonymous callback. A nameless
 * `export default function () {}` is 'default'.
 * @param {import('typescript').Node} fn
 * @returns {string|null}
 */
function listedName(fn) {
  const name = functionName(fn);
  if (name) return name;
  if (ts.isFunctionDeclaration(fn) && (ts.getModifiers(fn) || []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return 'default';
  return null;
}

/**
 * The qualname of a listed function, as CallSite.enclosing.qualname spells it for code inside it.
 * @param {import('typescript').Node} fn
 * @param {object} fi
 * @returns {string}
 */
function qualnameOf(fn, fi) {
  const q = enclosingOf(fn.body, fi).qualname;
  // enclosingOf names a nameless default export '<anonymous>'
  if (listedName(fn) === 'default' && !functionName(fn)) return q.replace(/<anonymous>$/, 'default');
  return q;
}

class FunctionIndex {
  /**
   * @param {object} ev  the Evaluator (resolve.js)
   * @param {object} ws  the Workspace
   */
  constructor(ev, ws) {
    this.ev = ev;
    this.ws = ws;
    this.ids = new Map();   // fn node → id
  }

  /**
   * The id of a listed function node ("<file>#<qualname>"), or null.
   * @param {import('typescript').Node} fn
   * @returns {string|null}
   */
  idOf(fn) {
    if (this.ids.has(fn)) return this.ids.get(fn);
    let id = null;
    if (isListed(fn)) {
      const fi = this.ev.fileOf(fn);
      if (fi) id = `${fi.rel}#${qualnameOf(fn, fi)}`;
    }
    this.ids.set(fn, id);
    return id;
  }

  /**
   * The project function a call runs, or null when the code does not pin it down.
   * @param {import('typescript').CallExpression} call
   * @param {object} fi
   * @returns {string|null}
   */
  calleeOf(call, fi) {
    let callee = unwrap(call.expression);
    if (callee.kind === ts.SyntaxKind.SuperKeyword || callee.kind === ts.SyntaxKind.ImportKeyword) return null;
    const ctx = this.ev.ctxFor(fi);
    // f.call(this, x) and f.apply(this, args) run f
    if (ts.isPropertyAccessExpression(callee) && (callee.name.text === 'call' || callee.name.text === 'apply')) {
      const target = this.fnValue(callee.expression, ctx);
      if (target) return this.idOf(target);
    }
    const fn = this.fnValue(callee, ctx);
    return fn ? this.idOf(fn) : null;
  }

  /**
   * The function node an expression evaluates to, or null.
   * @param {import('typescript').Expression} e
   * @param {object} ctx
   * @returns {import('typescript').Node|null}
   */
  fnValue(e, ctx) {
    let v;
    try {
      v = this.ev.evaluate(e, ctx);
    } catch {
      return null;
    }
    return v && v.k === 'fn' && v.node && scope.isFunctionLike(v.node) ? v.node : null;
  }

  /**
   * Every listed function of a file, with its calls.
   * @param {object} fi
   * @returns {object[]}
   */
  functionsOf(fi) {
    const out = [];
    const langgraph = importedSpecs(fi).some((s) => LANGGRAPH.test(s));
    const visit = (n) => {
      if (isListed(n)) out.push(this.describe(n, fi, langgraph));
      ts.forEachChild(n, visit);
    };
    visit(fi.sf);
    return out;
  }

  /**
   * One function: id, place, and the calls in its body (nested anonymous callbacks included,
   * nested listed functions not: they have their own entry).
   * @param {import('typescript').Node} fn
   * @param {object} fi
   * @param {boolean} langgraph  the file imports LangGraph
   * @returns {object}
   */
  describe(fn, fi, langgraph) {
    const qualname = qualnameOf(fn, fi);
    const a = fi.map.position(fn.getStart(fi.sf));
    const z = fi.map.position(fn.getEnd());
    const callNodes = [];
    const refs = [];
    const seenRefs = new Set();
    const visit = (n) => {
      if (n !== fn && isListed(n)) return;
      if (ts.isCallExpression(n)) callNodes.push(n);
      else if (ts.isIdentifier(n) && !scope.isPropertyNamePosition(n)) {
        const ref = this.promptRef(n, fi);
        if (ref && !seenRefs.has(ref.key)) {
          seenRefs.add(ref.key);
          const at = fi.map.position(n.getStart(fi.sf));
          const out = { file: ref.file, line: ref.line, column: ref.column, refLine: at.line, refColumn: at.column };
          const branch = branchOf(n, fn);
          if (branch.length) out.branch = branch;
          refs.push(out);
        }
      }
      ts.forEachChild(n, visit);
    };
    ts.forEachChild(fn, visit);
    // source order: by where each call starts (an outer call before the calls in its arguments)
    callNodes.sort((x, y) => x.getStart(fi.sf) - y.getStart(fi.sf));
    const calls = callNodes.map((c) => {
      const p = fi.map.position(c.getStart(fi.sf));
      const out = { calleeId: this.calleeOf(c, fi), calleeName: calleeLabel(c.expression, fi), line: p.line, column: p.column };
      const branch = branchOf(c, fn);
      if (branch.length) out.branch = branch;
      return out;
    });
    const entry = { id: `${fi.rel}#${qualname}`, file: fi.rel, name: listedName(fn), qualname, line: a.line, endLine: z.line, calls };
    if (refs.length) entry.promptRefs = refs;
    if (langgraph) {
      const order = this.langgraphOrder(callNodes, fi);
      if (order) entry.frameworkOrder = [order];
    }
    return entry;
  }

  /**
   * A name that stands for a prompt object made outside any function (a module-level
   * `const prompt = ChatPromptTemplate.fromMessages(...)`, here or imported): where that object
   * is made, so core/flows.js can tie the prompt to the function that uses it. Null for other names.
   * @param {import('typescript').Identifier} id
   * @param {object} fi
   * @returns {{key: string, file: string, line: number, column: number}|null}
   */
  promptRef(id, fi) {
    const d = scope.lookup(id, id.text);
    if (!d || d.nameNode === id || !(d.kind === 'const' || d.kind === 'let' || d.kind === 'var' || d.kind === 'import')) return null;
    if (d.kind !== 'import' && !atModuleLevel(d.decl)) return null;
    let init;
    try {
      init = this.ev.constInitializer(id, this.ev.ctxFor(fi));
    } catch {
      return null;
    }
    if (!init) return null;
    let made = unwrap(init.node);
    if (ts.isAwaitExpression(made)) made = unwrap(made.expression);
    if (!ts.isCallExpression(made) && !ts.isNewExpression(made)) return null;
    if (!atModuleLevel(made)) return null;
    const mfi = this.ev.fileOf(made);
    if (!mfi) return null;
    const p = mfi.map.position(made.getStart(mfi.sf));
    return { key: `${mfi.rel}:${p.line}:${p.column}`, file: mfi.rel, line: p.line, column: p.column };
  }

  // -------------------------------------------------------------------------------------------
  // LangGraph JS

  /**
   * The order of a LangGraph graph built by these calls: from START, each node's single fixed
   * next node, up to END, a node with no next node, or a node whose next step depends on a
   * condition (addConditionalEdges, or more than one edge out). Null when there is no graph, or
   * the first node is not fixed.
   * @param {import('typescript').CallExpression[]} callNodes
   * @param {object} fi
   * @returns {{kind: 'langgraph', steps: object[]}|null}
   */
  langgraphOrder(callNodes, fi) {
    const ctx = this.ev.ctxFor(fi);
    const nodes = new Map();      // name → { fn, line }
    const edges = new Map();      // from → Set(to)
    const branches = new Set();   // nodes with conditional edges
    let unknownEdge = false;
    const nameOf = (arg) => {
      if (!arg) return null;
      const u = unwrap(arg);
      if (ts.isIdentifier(u) && (u.text === 'START' || u.text === 'END')) {
        const d = scope.lookup(u, u.text);
        if (d && d.kind === 'import') return u.text === 'START' ? '__start__' : '__end__';
      }
      const v = this.ev.evaluate(u, ctx);
      if (v.k === 'str' && v.segs.every((s) => s.type === 'text')) return v.segs.map((s) => s.value).join('');
      return null;
    };
    const addEdge = (from, to) => {
      if (!edges.has(from)) edges.set(from, new Set());
      edges.get(from).add(to);
    };
    const nodeFrom = (fnArg) => {
      const fnNode = fnArg ? this.fnValue(unwrap(fnArg), ctx) : null;
      return fnNode;
    };
    for (const c of callNodes) {
      const callee = unwrap(c.expression);
      if (!ts.isPropertyAccessExpression(callee)) continue;
      const method = callee.name.text;
      const args = c.arguments;
      // the method name's line: in a chain (new StateGraph(S).addNode(...).addEdge(...)) every
      // call starts where the chain does
      const line = fi.map.position(callee.name.getStart(fi.sf)).line;
      if (method === 'addNode') {
        const name = nameOf(args[0]);
        if (name === null) { unknownEdge = true; continue; }
        nodes.set(name, { fn: nodeFrom(args[1]), line });
      } else if (method === 'addEdge') {
        const to = nameOf(args[1]);
        const fromArg = args[0] && unwrap(args[0]);
        // addEdge([a, b], c): c waits for both; the order between a and b is not fixed
        if (fromArg && ts.isArrayLiteralExpression(fromArg)) { for (const el of fromArg.elements) { const f = nameOf(el); if (f !== null) branches.add(f); } continue; }
        const from = nameOf(args[0]);
        if (from === null || to === null) { unknownEdge = true; continue; }
        addEdge(from, to);
      } else if (method === 'addConditionalEdges') {
        const from = nameOf(args[0]);
        if (from === null) { unknownEdge = true; continue; }
        branches.add(from);
      } else if (method === 'addSequence') {
        const list = args[0] && unwrap(args[0]);
        if (!list || !ts.isArrayLiteralExpression(list)) { unknownEdge = true; continue; }
        let prev = null;
        for (const el of list.elements) {
          const u = unwrap(el);
          let name = null;
          let fnNode = null;
          if (ts.isArrayLiteralExpression(u)) { name = nameOf(u.elements[0]); fnNode = nodeFrom(u.elements[1]); } else { fnNode = nodeFrom(u); name = fnNode ? listedName(fnNode) : null; }
          if (name === null) { unknownEdge = true; prev = null; continue; }
          nodes.set(name, { fn: fnNode, line: fi.map.position(el.getStart(fi.sf)).line });
          if (prev !== null) addEdge(prev, name);
          prev = name;
        }
      }
    }
    if (!nodes.size || unknownEdge) return null;
    const steps = [];
    const seen = new Set();
    let cur = '__start__';
    for (;;) {
      const next = edges.get(cur);
      if (!next || next.size !== 1) break;
      const to = [...next][0];
      if (to === '__end__' || seen.has(to) || !nodes.has(to)) break;
      seen.add(to);
      const node = nodes.get(to);
      steps.push({ calleeId: node.fn ? this.idOf(node.fn) : null, name: to, line: node.line });
      if (branches.has(to)) break;
      cur = to;
    }
    return steps.length ? { kind: 'langgraph', steps } : null;
  }
}

/**
 * True when a node sits outside every function (module-level code).
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function atModuleLevel(node) {
  for (let n = node && node.parent; n; n = n.parent) if (scope.isFunctionLike(n)) return false;
  return Boolean(node);
}

/**
 * Where a node sits among the branches of its function: one "<statement start>:<arm>" entry for
 * each if / try / switch / conditional expression around it, outermost first (the same form as
 * the Python analyzer). Two calls are alternatives when they share a statement with different arms.
 * A finally block runs either way, so it is no arm.
 * @param {import('typescript').Node} node
 * @param {import('typescript').Node} fn
 * @returns {string[]}
 */
function branchOf(node, fn) {
  const out = [];
  let child = node;
  for (let n = node.parent; n && n !== fn; child = n, n = n.parent) {
    let arm = null;
    if (ts.isIfStatement(n)) {
      if (child === n.thenStatement) arm = 0;
      else if (child === n.elseStatement) arm = 1;
    } else if (ts.isConditionalExpression(n)) {
      if (child === n.whenTrue) arm = 0;
      else if (child === n.whenFalse) arm = 1;
    } else if (ts.isTryStatement(n)) {
      if (child === n.tryBlock) arm = 0;
      else if (child === n.catchClause) arm = 1;
    } else if (ts.isCaseBlock(n)) {
      arm = n.clauses.indexOf(child);
      if (arm >= 0) { out.push(`${n.parent.getStart()}:${arm}`); continue; }
      arm = null;
    }
    if (arm !== null) out.push(`${n.getStart()}:${arm}`);
  }
  return out.reverse();
}

/**
 * Every listed function of the project's JS/TS files, with its calls (the workflow contract).
 * @param {object} ev  the Evaluator
 * @param {object} ws  the Workspace
 * @param {string[]} rels  the files to read
 * @param {{signal?: AbortSignal}} [opts]
 * @returns {object[]}
 */
function collectFunctions(ev, ws, rels, opts = {}) {
  const index = new FunctionIndex(ev, ws);
  const out = [];
  for (const rel of rels) {
    if (opts.signal) opts.signal.throwIfAborted();
    const fi = ws.file(rel);
    if (!fi) continue;
    try {
      out.push(...index.functionsOf(fi));
    } catch {
      // one file that cannot be walked must not stop the scan; its functions are left out
    }
  }
  return out;
}

module.exports = { collectFunctions, FunctionIndex, calleeLabel, branchOf };
