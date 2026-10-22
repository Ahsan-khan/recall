'use strict';

// The project's Python functions and the calls inside them, for core/flows.js (the workflow map):
// every def and every lambda bound to a name, the calls in its body in source order (each resolved
// to a project function when the code says which one), the module-level prompt objects it uses,
// and the step order a LangGraph graph or a CrewAI crew defines. Nothing is guessed: a callee the
// evaluator cannot pin down has calleeId null, and an order that cannot be read from the code is
// left out.

const { parseArgs, rootCtx, decoratorName } = require('./resolve');
const { scopeOfNode } = require('./scopes');

const MAX_REF_DEPTH = 8;
const NESTED_DEFS = new Set(['function_definition', 'class_definition']);
const GRAPH_METHODS = new Set(['add_node', 'add_edge', 'add_conditional_edges', 'add_sequence', 'set_entry_point', 'set_finish_point', 'compile']);

/**
 * Lists the project's Python functions for the workflow map.
 * @param {object} pp  the analyzer's PyProject (parsed-module cache)
 * @param {object} ev  the analyzer's Evaluator
 * @param {object[]} calls  the analyzer's output calls (file, line, column, api.kind)
 * @returns {object[]} functions: { id, file, name, qualname, line, endLine, calls, promptRefs?, frameworkOrder? }
 */
function listFunctions(pp, ev, calls) {
  const lister = new FunctionLister(pp, ev, calls);
  return lister.run();
}

class FunctionLister {
  constructor(pp, ev, calls) {
    this.pp = pp;
    this.ev = ev;
    // module- or class-level prompt objects (templates, agents, tasks) that functions can use by name
    this.promptObjects = new Set();
    this.aiLocs = new Set();
    for (const c of calls) {
      const key = c.file + ':' + c.line + ':' + c.column;
      this.aiLocs.add(key);
      if (c.api && c.api.kind === 'framework' && c.enclosing && c.enclosing.kind !== 'function' && c.enclosing.kind !== 'method') this.promptObjects.add(key);
    }
    this.idOfScope = new Map();
    this.functions = [];
    this.byScope = new Map();
    // ordering objects bound at module level: binding -> ordering (attached to the functions using it)
    this.orderingByBinding = new Map();
  }

  run() {
    const mods = [];
    for (const rel of this.pp.pythonFiles()) {
      let mod;
      try { mod = this.pp.module(rel); } catch { continue; }
      if (!mod || mod.error) continue;
      mods.push(mod);
      this.registerFunctions(mod);
    }
    for (const mod of mods) {
      try { this.findOrderings(mod); } catch { /* an ordering that cannot be read is left out */ }
    }
    for (const fn of this.functions) {
      try { this.fillBody(fn); } catch { fn.out.calls = fn.out.calls || []; }
    }
    return this.functions.map((f) => f.out);
  }

  /** Records every def and named lambda of a module, with its id. */
  registerFunctions(mod) {
    const scopes = [...mod.scopes.values()].filter((s) => s.kind === 'function' || (s.kind === 'lambda' && lambdaName(s.node)));
    scopes.sort((a, b) => a.node.startIndex - b.node.startIndex);
    const used = new Set();
    for (const s of scopes) {
      let qualname = s.qualname;
      let name = s.name;
      if (s.kind === 'lambda') {
        name = lambdaName(s.node);
        qualname = s.qualname ? s.qualname + '.' + name : name;
      }
      const start = mod.offsets.lineCol(s.node.startIndex);
      let id = mod.rel + '#' + qualname;
      if (used.has(id)) id += '@' + start.line;
      used.add(id);
      const out = { id, file: mod.rel, name, qualname, line: start.line, endLine: mod.offsets.line(s.node.endIndex), calls: [] };
      const fn = { scope: s, mod, out, refs: new Map(), orders: [] };
      this.idOfScope.set(s, id);
      this.byScope.set(s, fn);
      this.functions.push(fn);
    }
  }

  /** The calls, prompt references and framework orders of one function body. */
  fillBody(fn) {
    const { mod, scope } = fn;
    const body = scope.node.childForFieldName('body');
    const calls = [];
    const refs = [];
    const seenRefs = new Set();
    if (body) {
      const stack = [body];
      while (stack.length) {
        const n = stack.pop();
        if (n.id !== body.id && (NESTED_DEFS.has(n.type) || (n.type === 'lambda' && lambdaName(n)))) continue;
        if (n.type === 'call') calls.push(this.callEntry(n, mod, scope.node));
        else if (n.type === 'identifier' && isLoad(n)) {
          for (const r of this.refsOf(n, mod)) {
            if (r.kind === 'prompt' && !seenRefs.has(r.key)) {
              seenRefs.add(r.key);
              const at = mod.offsets.lineCol(n.startIndex);
              const ref = { file: r.file, line: r.line, column: r.column, refLine: at.line, refColumn: at.column };
              const branch = branchOf(n, scope.node);
              if (branch.length) ref.branch = branch;
              refs.push(ref);
            } else if (r.kind === 'order' && !fn.orders.includes(r.order)) {
              fn.orders.push(r.order);
            }
          }
        }
        const kids = n.namedChildren;
        for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
      }
    }
    calls.sort((a, b) => a.line - b.line || a.column - b.column);
    fn.out.calls = calls;
    if (refs.length) fn.out.promptRefs = refs;
    if (fn.orders.length) fn.out.frameworkOrder = fn.orders.map((o) => (o.builder ? { kind: o.kind, builder: true, steps: o.steps } : { kind: o.kind, steps: o.steps }));
  }

  callEntry(n, mod, fnNode) {
    const fnExpr = n.childForFieldName('function');
    const at = mod.offsets.lineCol(n.startIndex);
    const entry = { calleeId: fnExpr ? this.calleeOf(fnExpr) : null, calleeName: fnExpr ? shortName(fnExpr.text) : '', line: at.line, column: at.column };
    const branch = branchOf(n, fnNode);
    if (branch.length) entry.branch = branch;
    return entry;
  }

  // -------------------------------------------------------------------------------------------
  // Callees

  /** The id of the project function a callee expression names, or null. */
  calleeOf(fnExpr) {
    try {
      const v = this.calleeValue(fnExpr);
      return v ? this.funcId(v) : null;
    } catch {
      return null;
    }
  }

  calleeValue(fnExpr) {
    if (fnExpr.type === 'identifier') return this.ev.expr(fnExpr, rootCtx());
    if (fnExpr.type !== 'attribute') return null;
    const obj = fnExpr.childForFieldName('object');
    const attr = fnExpr.childForFieldName('attribute');
    if (!obj || !attr) return null;
    let recv = null;
    if (obj.type === 'identifier' || obj.type === 'attribute') recv = this.ev.expr(obj, rootCtx());
    else if (obj.type === 'call') {
      // `Crew().run()`: an object made from a project class
      const inner = obj.childForFieldName('function');
      const cls = inner && (inner.type === 'identifier' || inner.type === 'attribute') ? this.ev.expr(inner, rootCtx()) : null;
      if (cls && cls.k === 'class') recv = { k: 'instance', cls: cls.scope, ctor: null };
    }
    if (!recv || !['module', 'class', 'self', 'instance'].includes(recv.k)) return null;
    return this.ev.getAttr(recv, attr.text, fnExpr, rootCtx());
  }

  funcId(v) {
    if (v.k === 'func') return this.idOfScope.get(v.scope) || null;
    if (v.k === 'class') {
      // calling a class runs its __init__
      const init = v.scope.children.find((c) => c.kind === 'function' && c.name === '__init__');
      return init ? this.idOfScope.get(init) || null : null;
    }
    return null;
  }

  // -------------------------------------------------------------------------------------------
  // Names that lead to prompt objects or framework orders

  /**
   * What a free name in a function body refers to: module-level prompt objects (directly, or
   * through `PROMPT | model` chains and imports) and module-level graphs or crews.
   * @returns {Array<{kind: 'prompt', key: string, file: string, line: number, column: number} | {kind: 'order', order: object}>}
   */
  refsOf(idNode, mod) {
    const scope = scopeOfNode(idNode, mod.scopes) || mod.moduleScope;
    if (scope.get(idNode.text).length) return []; // a local name: its own value is visited in place
    const found = this.freeBinding(idNode.text, scope);
    if (!found) return [];
    return this.refsOfBinding(found.binding, found.mod, 0, new Set());
  }

  /** The single binding a free name has in an enclosing scope (classes skipped), or null. */
  freeBinding(name, scope) {
    for (let s = scope.parent; s; s = s.parent) {
      if (s.kind === 'class') continue;
      const bs = s.get(name);
      if (!bs.length) continue;
      if (bs.length !== 1) return null;
      return { binding: bs[0], mod: this.ev.modOfScope(s) };
    }
    return null;
  }

  refsOfBinding(b, mod, depth, seen) {
    if (depth > MAX_REF_DEPTH || seen.has(b)) return [];
    seen.add(b);
    const order = this.orderingByBinding.get(b);
    if (order) return [{ kind: 'order', order }];
    if (b.kind === 'importfrom') {
      const target = this.importedBinding(b, mod);
      return target ? this.refsOfBinding(target.binding, target.mod, depth + 1, seen) : [];
    }
    if (b.kind !== 'assign' || !b.value || b.unpack) return [];
    return this.refsOfValue(b.value, mod, depth + 1, seen);
  }

  importedBinding(b, mod) {
    if (!b.imp || !b.imp.name || b.imp.name === '*') return null;
    const r = this.pp.resolveModule(mod, b.imp.module || '', b.imp.level || 0);
    if (!r || r.kind !== 'project') return null;
    const target = this.pp.module(r.rel);
    if (!target || target.error) return null;
    const bs = target.moduleScope.get(b.imp.name);
    return bs.length === 1 ? { binding: bs[0], mod: target } : null;
  }

  refsOfValue(node, mod, depth, seen) {
    if (!node || depth > MAX_REF_DEPTH) return [];
    switch (node.type) {
      case 'call': {
        const at = mod.offsets.lineCol(node.startIndex);
        const key = mod.rel + ':' + at.line + ':' + at.column;
        if (this.promptObjects.has(key)) return [{ kind: 'prompt', key, file: mod.rel, line: at.line, column: at.column }];
        // `PROMPT.partial(...)`, `chain.with_config(...)`: still built from the same object
        const fnExpr = node.childForFieldName('function');
        if (fnExpr && fnExpr.type === 'attribute') return this.refsOfValue(fnExpr.childForFieldName('object'), mod, depth + 1, seen);
        return [];
      }
      case 'binary_operator': {
        const op = node.childForFieldName('operator');
        if (!op || op.type !== '|') return [];
        return [...this.refsOfValue(node.childForFieldName('left'), mod, depth + 1, seen), ...this.refsOfValue(node.childForFieldName('right'), mod, depth + 1, seen)];
      }
      case 'parenthesized_expression':
        return this.refsOfValue(node.namedChildren[0], mod, depth + 1, seen);
      case 'identifier': {
        const scope = scopeOfNode(node, mod.scopes) || mod.moduleScope;
        const bs = scope.get(node.text);
        if (bs.length === 1) return this.refsOfBinding(bs[0], mod, depth + 1, seen);
        if (bs.length) return [];
        const found = this.freeBinding(node.text, scope);
        return found ? this.refsOfBinding(found.binding, found.mod, depth + 1, seen) : [];
      }
      default:
        return [];
    }
  }

  // -------------------------------------------------------------------------------------------
  // Framework orders

  findOrderings(mod) {
    const graphs = new Map();
    const stack = [mod.root];
    while (stack.length) {
      const n = stack.pop();
      if (n.type === 'call') {
        const fnExpr = n.childForFieldName('function');
        if (fnExpr && fnExpr.type === 'attribute') {
          const obj = fnExpr.childForFieldName('object');
          const method = fnExpr.childForFieldName('attribute').text;
          if (obj && obj.type === 'identifier' && GRAPH_METHODS.has(method)) {
            const scope = scopeOfNode(n, mod.scopes) || mod.moduleScope;
            const bs = scope.get(obj.text);
            if (bs.length === 1 && bs[0].kind === 'assign' && this.isStateGraph(bs[0].value)) {
              const b = bs[0];
              if (!graphs.has(b)) graphs.set(b, { scope, binding: b, calls: [] });
              graphs.get(b).calls.push({ node: n, method });
            }
          }
        }
        if (fnExpr && /(^|\.)Crew$/.test(fnExpr.text) && this.isExt(fnExpr, /^crewai(\.crew)?\.Crew$/)) this.crewOrdering(n, mod);
      }
      const kids = n.namedChildren;
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    for (const g of graphs.values()) this.graphOrdering(g, mod);
  }

  isExt(node, re) {
    try {
      const v = this.ev.expr(node, rootCtx());
      return Boolean(v && v.k === 'ext' && re.test(v.qual));
    } catch {
      return false;
    }
  }

  isStateGraph(value) {
    if (!value || value.type !== 'call') return false;
    const fnExpr = value.childForFieldName('function');
    return Boolean(fnExpr && /Graph$/.test(fnExpr.text) && this.isExt(fnExpr, /^langgraph\..*\.(StateGraph|MessageGraph)$/));
  }

  /** Attaches an ordering to the function that builds it, or (at module level) to the functions using it. */
  attach(order, scope, bindings) {
    let s = scope;
    while (s && s.kind === 'comprehension') s = s.parent;
    if (s && (s.kind === 'function' || s.kind === 'lambda')) {
      const fn = this.byScope.get(s);
      if (fn && !fn.orders.includes(order)) fn.orders.push(order);
      return;
    }
    if (s && s.kind === 'module') for (const b of bindings) if (b) this.orderingByBinding.set(b, order);
  }

  graphOrdering(g, mod) {
    const { binding, scope } = g;
    const block = blockOf(binding.target);
    // every use of the builder must be one of its own straight-line method calls (or compile)
    const uses = namesIn(scope, binding.target.text, mod);
    const callObjects = new Set(g.calls.map((c) => c.node.childForFieldName('function').childForFieldName('object').id));
    for (const u of uses) {
      if (u.id === binding.target.id) continue;
      if (!callObjects.has(u.id)) return;
    }
    for (const c of g.calls) {
      const stmt = c.node.parent;
      const inline = stmt && stmt.type === 'expression_statement' && sameNode(blockOf(c.node), block);
      const compiled = c.method === 'compile' && stmt && stmt.type === 'assignment' && stmt.parent && stmt.parent.type === 'expression_statement' && sameNode(blockOf(stmt), block);
      const returned = c.method === 'compile' && stmt && stmt.type === 'return_statement' && sameNode(blockOf(c.node), block);
      if (!inline && !compiled && !returned) return;
    }
    const nodes = new Map();
    const edges = new Map();
    const unknown = new Set();
    let compiledBinding = null;
    let builder = false;
    const addEdge = (a, b) => {
      if (!edges.has(a)) edges.set(a, []);
      edges.get(a).push(b);
    };
    const nodeName = (n) => this.graphNodeName(n);
    for (const c of g.calls.sort((a, b) => a.node.startIndex - b.node.startIndex)) {
      const args = parseArgs(c.node.childForFieldName('arguments'));
      if (args.starArgs.length || args.kwSplats.length) return;
      const pos = args.positional;
      const line = mod.offsets.line(c.node.startIndex);
      if (c.method === 'add_node') {
        let nameNode = args.keywords.get('node') || pos[0];
        let fnNode = args.keywords.get('action') || (args.keywords.has('node') ? pos[0] : pos[1]);
        if (!nameNode) return;
        let name = nodeName(nameNode);
        if (name == null && !fnNode) { fnNode = nameNode; name = this.funcName(fnNode); }
        if (name == null) return;
        nodes.set(name, { name, fnNode, line });
      } else if (c.method === 'add_edge') {
        const a = pos[0] || args.keywords.get('start_key');
        const b = pos[1] || args.keywords.get('end_key');
        const to = b && nodeName(b);
        if (to == null) return;
        const froms = a && a.type === 'list' ? a.namedChildren.map(nodeName) : [a && nodeName(a)];
        if (froms.some((f) => f == null)) return;
        for (const f of froms) addEdge(f, to);
      } else if (c.method === 'set_entry_point') {
        const to = pos[0] && nodeName(pos[0]);
        if (to == null) return;
        addEdge('__start__', to);
      } else if (c.method === 'add_conditional_edges') {
        const from = pos[0] && nodeName(pos[0]);
        if (from == null) return;
        const map = pos[2] || args.keywords.get('path_map');
        if (!map) { unknown.add(from); continue; }
        let targets;
        if (map.type === 'dictionary') targets = map.namedChildren.filter((p) => p.type === 'pair').map((p) => nodeName(p.childForFieldName('value')));
        else if (map.type === 'list') targets = map.namedChildren.map(nodeName);
        else return;
        if (targets.some((t) => t == null)) { unknown.add(from); continue; }
        for (const t of targets) addEdge(from, t);
      } else if (c.method === 'add_sequence') {
        const list = pos[0];
        if (!list || (list.type !== 'list' && list.type !== 'tuple')) return;
        let prev = null;
        for (const item of list.namedChildren) {
          let name;
          let fnNode;
          if (item.type === 'tuple' && item.namedChildren.length === 2) {
            name = nodeName(item.namedChildren[0]);
            fnNode = item.namedChildren[1];
          } else {
            fnNode = item;
            name = this.funcName(item);
          }
          if (name == null) return;
          nodes.set(name, { name, fnNode, line });
          if (prev) addEdge(prev, name);
          prev = name;
        }
      } else if (c.method === 'compile') {
        const stmt = c.node.parent;
        if (stmt.type === 'return_statement') { builder = true; continue; }
        const left = stmt.childForFieldName('left');
        if (left && left.type === 'identifier') {
          const bs = scope.get(left.text);
          if (bs.length === 1) compiledBinding = bs[0];
        }
      }
    }
    // the order a run reaches the nodes: breadth first from START, edges in the order written;
    // past a branch whose targets the code doesn't list, the order is unknown, so it stops there
    const steps = [];
    const seen = new Set(['__start__']);
    const queue = [...(edges.get('__start__') || [])];
    let stopped = unknown.has('__start__');
    while (queue.length && !stopped) {
      const name = queue.shift();
      if (seen.has(name) || name === '__end__') continue;
      seen.add(name);
      const node = nodes.get(name);
      if (!node) break;
      steps.push({ calleeId: node.fnNode ? this.calleeOf(node.fnNode) : null, name, line: node.line });
      if (unknown.has(name)) { stopped = true; break; }
      for (const t of edges.get(name) || []) if (!seen.has(t)) queue.push(t);
    }
    if (!steps.length) return;
    const order = { kind: 'langgraph', steps };
    // a function that returns the compiled graph only builds it: its caller runs it
    if (scope.kind !== 'module' && (builder || (compiledBinding && returnsName(scope, compiledBinding.name)))) order.builder = true;
    this.attach(order, scope, [binding, compiledBinding]);
  }

  /** A graph node's name: a plain string, a constant holding one, or START / END. */
  graphNodeName(n) {
    if (!n) return null;
    try {
      const v = this.ev.expr(n, rootCtx());
      if (v && v.k === 'ext' && /^langgraph\..*\.START$/.test(v.qual)) return '__start__';
      if (v && v.k === 'ext' && /^langgraph\..*\.END$/.test(v.qual)) return '__end__';
      const text = this.ev.plainText(v);
      return text == null ? null : text;
    } catch {
      return null;
    }
  }

  /** The name LangGraph gives a node added as a bare function (its __name__). */
  funcName(n) {
    try {
      const v = this.ev.expr(n, rootCtx());
      return v && v.k === 'func' && v.scope.kind === 'function' ? v.scope.name : null;
    } catch {
      return null;
    }
  }

  crewOrdering(callNode, mod) {
    const args = parseArgs(callNode.childForFieldName('arguments'));
    const process = args.keywords.get('process');
    // a hierarchical crew lets its manager pick the order at runtime
    if (process && !/(^|\.)sequential$/.test(process.text)) return;
    const tasks = args.keywords.get('tasks');
    if (!tasks) return;
    const scope = scopeOfNode(callNode, mod.scopes) || mod.moduleScope;
    let steps = null;
    if (tasks.type === 'list') {
      steps = tasks.namedChildren.filter((c) => c.type !== 'comment').map((item) => this.crewTask(item, mod, scope));
    } else if (tasks.type === 'attribute' && tasks.text === 'self.tasks') {
      steps = this.crewBaseTasks(scope, mod);
    }
    if (!steps || !steps.length) return;
    const order = { kind: 'crewai', steps };
    const p = callNode.parent;
    const bindings = [];
    if (p && p.type === 'assignment') {
      const left = p.childForFieldName('left');
      if (left && left.type === 'identifier' && scope.get(left.text).length === 1) bindings.push(scope.get(left.text)[0]);
    }
    // a function that returns the crew only builds it: its caller runs it
    if (scope.kind !== 'module' && ((p && p.type === 'return_statement') || (bindings[0] && returnsName(scope, bindings[0].name)))) order.builder = true;
    this.attach(order, scope, bindings);
  }

  /** One task of `Crew(tasks=[...])`: a local Task(...) (with its agent), or a call of a project function. */
  crewTask(item, mod, scope) {
    const line = mod.offsets.line(item.startIndex);
    const loc = (node) => {
      const at = mod.offsets.lineCol(node.startIndex);
      const key = mod.rel + ':' + at.line + ':' + at.column;
      return this.aiLocs.has(key) ? { file: mod.rel, line: at.line, column: at.column } : null;
    };
    const valueOf = (nameNode) => {
      if (!nameNode || nameNode.type !== 'identifier') return null;
      const bs = scope.get(nameNode.text);
      return bs.length === 1 && bs[0].kind === 'assign' && !bs[0].unpack ? bs[0].value : null;
    };
    let taskCall = item.type === 'call' && loc(item) ? item : null;
    let name = 'task';
    if (item.type === 'identifier') {
      name = item.text;
      const v = valueOf(item);
      if (v && v.type === 'call' && loc(v)) taskCall = v;
    }
    if (taskCall) {
      const at = [loc(taskCall)];
      const agent = parseArgs(taskCall.childForFieldName('arguments')).keywords.get('agent');
      const agentValue = agent && (agent.type === 'call' ? agent : valueOf(agent));
      const agentLoc = agentValue && agentValue.type === 'call' ? loc(agentValue) : null;
      if (agentLoc) at.push(agentLoc);
      return { calleeId: null, name, line: at[0].line, callAt: at };
    }
    if (item.type === 'call') {
      const fnExpr = item.childForFieldName('function');
      const calleeId = fnExpr ? this.calleeOf(fnExpr) : null;
      return { calleeId, name: fnExpr ? shortName(fnExpr.text).replace(/^self\./, '') : 'task', line };
    }
    return { calleeId: null, name: shortName(item.text), line };
  }

  /** `Crew(tasks=self.tasks)` in a @CrewBase class: its @task methods, in the order they are defined. */
  crewBaseTasks(scope, mod) {
    let cls = scope;
    while (cls && cls.kind !== 'class') cls = cls.parent;
    if (!cls || !(cls.decorators || []).some((d) => /(^|\.)CrewBase$/.test(decoratorName(d)))) return null;
    const methods = cls.children
      .filter((c) => c.kind === 'function' && (c.decorators || []).some((d) => decoratorName(d) === 'task'))
      .sort((a, b) => a.node.startIndex - b.node.startIndex);
    return methods.map((m) => ({ calleeId: this.idOfScope.get(m) || null, name: m.name, line: mod.offsets.line(m.node.startIndex) }));
  }
}

// ---------------------------------------------------------------------------------------------
// Syntax helpers

/** The name a lambda is assigned to (`ask = lambda q: ...`), or null. */
function lambdaName(node) {
  const p = node.parent;
  if (!p || p.type !== 'assignment') return null;
  const right = p.childForFieldName('right');
  const left = p.childForFieldName('left');
  return right && right.id === node.id && left && left.type === 'identifier' ? left.text : null;
}

/** True for an identifier that reads a name (not an attribute name, keyword name or assignment target). */
function isLoad(n) {
  const p = n.parent;
  if (!p) return false;
  if (p.type === 'attribute' && p.childForFieldName('attribute') && p.childForFieldName('attribute').id === n.id) return false;
  if (p.type === 'keyword_argument' && p.childForFieldName('name') && p.childForFieldName('name').id === n.id) return false;
  if ((p.type === 'assignment' || p.type === 'augmented_assignment') && p.childForFieldName('left') && p.childForFieldName('left').id === n.id) return p.type === 'augmented_assignment';
  if (p.type === 'parameters' || p.type === 'default_parameter' || p.type === 'typed_parameter' || p.type === 'typed_default_parameter') return false;
  return true;
}

/**
 * Where a node sits among the branches of its function: one "<statement start>:<arm>" entry for
 * each if / try / match / conditional expression around it, outermost first. Two calls are
 * alternatives when they share a statement with different arms. Code after an `if` whose arm
 * ends in return or raise runs only when that arm did not: "<if start>:after:<arms that exit>".
 */
function branchOf(node, fnNode) {
  const out = [];
  let child = node;
  for (let n = node.parent; n && n.id !== fnNode.id; child = n, n = n.parent) {
    let arm = null;
    if (n.type === 'block') {
      for (const sib of n.namedChildren) {
        if (sib.startIndex >= child.startIndex) break;
        if (sib.type !== 'if_statement') continue;
        const exits = exitingArms(sib);
        if (exits.length) out.push(sib.startIndex + ':after:' + exits.join('.'));
      }
      if (n.parent && n.parent.type === 'match_statement' && child.type === 'case_clause') {
        out.push(n.startIndex + ':' + n.namedChildren.filter((c) => c.type === 'case_clause').findIndex((c) => c.id === child.id));
      }
      continue;
    }
    if (n.type === 'if_statement') {
      const cond = n.childForFieldName('condition');
      if (cond && cond.id === child.id) continue;
      const cons = n.childForFieldName('consequence');
      if (cons && cons.id === child.id) arm = 0;
      else arm = 1 + n.namedChildren.filter((c) => c.type === 'elif_clause' || c.type === 'else_clause').findIndex((c) => c.id === child.id);
    } else if (n.type === 'conditional_expression') {
      const kids = n.namedChildren;
      if (kids[1] && kids[1].id === child.id) continue;
      arm = kids[0] && kids[0].id === child.id ? 0 : 1;
    } else if (n.type === 'try_statement') {
      if (child.type === 'finally_clause') continue;
      if (child.type === 'except_clause' || child.type === 'except_group_clause') {
        arm = 1 + n.namedChildren.filter((c) => c.type === 'except_clause' || c.type === 'except_group_clause').findIndex((c) => c.id === child.id);
      } else {
        arm = 0; // the body, and the else block that runs after it
      }
    } else if (n.type === 'match_statement') {
      if (child.type !== 'case_clause') continue;
      arm = n.namedChildren.filter((c) => c.type === 'case_clause').findIndex((c) => c.id === child.id);
    }
    if (arm != null && arm >= 0) out.push(n.startIndex + ':' + arm);
  }
  return out.reverse();
}

/** The arms of an if statement (0 = its body, then each elif / else) whose block ends in return or raise. */
function exitingArms(ifNode) {
  const arms = [ifNode.childForFieldName('consequence')];
  for (const c of ifNode.namedChildren) {
    if (c.type === 'elif_clause') arms.push(c.childForFieldName('consequence'));
    else if (c.type === 'else_clause') arms.push(c.childForFieldName('body'));
  }
  const out = [];
  arms.forEach((block, i) => {
    const stmts = block ? block.namedChildren.filter((c) => c.type !== 'comment') : [];
    const last = stmts[stmts.length - 1];
    if (last && (last.type === 'return_statement' || last.type === 'raise_statement')) out.push(i);
  });
  return out;
}

/** The block (or module) a node's statement sits in. */
function blockOf(node) {
  for (let n = node.parent; n; n = n.parent) if (n.type === 'block' || n.type === 'module') return n;
  return null;
}

/** True when two nodes are the same syntax node (web-tree-sitter makes a new object per lookup). */
function sameNode(a, b) {
  return Boolean(a && b && a.id === b.id);
}

/** True when a function body has `return <name>` (nested functions not counted). */
function returnsName(scope, name) {
  const stack = [scope.node.childForFieldName('body')];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    if (n.type === 'return_statement' && n.namedChildren[0] && n.namedChildren[0].type === 'identifier' && n.namedChildren[0].text === name) return true;
    for (const c of n.namedChildren) if (!NESTED_DEFS.has(c.type) && c.type !== 'lambda') stack.push(c);
  }
  return false;
}

/** Every identifier with this name in a scope's own code (nested functions and classes included). */
function namesIn(scope, name, mod) {
  const out = [];
  const stack = [scope.kind === 'module' ? mod.root : scope.node];
  while (stack.length) {
    const n = stack.pop();
    if (n.type === 'identifier' && n.text === name) out.push(n);
    for (const c of n.namedChildren) stack.push(c);
  }
  return out;
}

function shortName(text) {
  const t = String(text).replace(/\s+/g, ' ');
  return t.length > 80 ? t.slice(0, 77) + '...' : t;
}

module.exports = { listFunctions, branchOf };
