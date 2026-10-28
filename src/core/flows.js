'use strict';

// The product's AI workflows, worked out from the code (the home screen's map). Each language
// analyzer lists the project's functions and the calls inside them; this file finds the functions
// that run two or more prompts in a known order. Nothing is guessed: when the order of the steps
// can't be read from the code, the prompts stay out of the workflow and are listed as standalone.
//
// Input, per function (from src/core/python and src/core/js):
//   { id, file, name, qualname, line, endLine,
//     calls: [{ calleeId|null, calleeName, line, column, branch? }],
//     promptRefs?: [{ file, line, column, refLine, refColumn, branch? }],   // prompt objects it uses by name
//     frameworkOrder?: [{ kind: 'langgraph'|'crewai', builder?, steps: [{ calleeId|null, name, line, callAt? }] }] }
// `branch` lists the if / try / match arms around a call ("<statement>:<arm>"); two calls in
// different arms of the same statement are alternatives, so no order runs both. After an `if`
// whose arms 0 and 2 end in return or raise, a call carries "<statement>:after:0.2": it is an
// alternative to the calls in those arms.

const { humanizeName } = require('./model');

const TEST_DIRS = new Set(['tests', 'test', '__tests__', 'spec']);

/**
 * True for a file the project's tests live in: under tests/, test/, __tests__/ or spec/, or named
 * *.test.*, *.spec.*, test_*.py or *_test.py.
 * @param {string} file  project-relative path
 * @returns {boolean}
 */
function isTestFile(file) {
  const parts = String(file || '').split(/[\\/]/);
  const base = parts[parts.length - 1];
  if (parts.slice(0, -1).some((p) => TEST_DIRS.has(p))) return true;
  return /\.(test|spec)\.[^.]+$/.test(base) || /^test_.*\.py$/.test(base) || /_test\.py$/.test(base);
}

/**
 * Works out the workflows of an inventory.
 * @param {{calls: object[]}} inventory  needs calls with id, file, line, column, name, api, via
 * @param {object[]|undefined} functions  every analyzer's functions (missing for a language: no workflows there)
 * @returns {{
 *   flows: Array<{ id: string, name: string, entry: { file: string, function: string, line: number },
 *                  source: 'calls'|'langgraph'|'crewai',
 *                  steps: Array<{ name: string, function: string, file: string, line: number, callIds: string[] }> }>,
 *   standalone: string[],
 *   testCalls: string[],
 * }}
 */
function buildFlows(inventory, functions) {
  const calls = (inventory && Array.isArray(inventory.calls) ? inventory.calls : []).filter((c) => c && typeof c.id === 'string');
  const testCalls = calls.filter((c) => isTestFile(c.file)).map((c) => c.id);
  // ComfyUI object construction order is not execution order. Its explicit node
  // links are traced separately; positive and negative encoders may run in parallel.
  const graph = new FlowGraph(calls.filter((c) => !isTestFile(c.file) && !c.api.id.startsWith('comfy.')
    && !(c.analysis && c.analysis.discovery && (c.api.id === 'discovery.prompt' && c.analysis.discovery.declarative
      || c.analysis.discovery.confidence === 'possible'))), Array.isArray(functions) ? functions : []);
  const flows = graph.run();
  const inFlow = new Set();
  for (const f of flows) for (const s of f.steps) for (const id of s.callIds) inFlow.add(id);
  const standalone = calls.filter((c) => !isTestFile(c.file) && !inFlow.has(c.id)).map((c) => c.id);
  return { flows, standalone, testCalls };
}

class FlowGraph {
  constructor(calls, functions) {
    this.callById = new Map(calls.map((c) => [c.id, c]));
    this.callsAt = new Map();
    for (const c of calls) {
      const key = c.file + ':' + c.line + ':' + c.column;
      if (!this.callsAt.has(key)) this.callsAt.set(key, []);
      this.callsAt.get(key).push(c);
    }
    this.fns = new Map();
    for (const f of functions) {
      if (!validFunction(f) || isTestFile(f.file) || this.fns.has(f.id)) continue;
      this.fns.set(f.id, { f, items: [], own: null, workflow: false });
    }
    this.claimed = new Set();
    this.placeItems(calls);
  }

  /** Each function's AI calls and project calls, in source order. */
  placeItems(calls) {
    const placed = new Set();
    for (const node of this.fns.values()) {
      const { f } = node;
      for (const e of f.calls || []) {
        if (!e || typeof e.line !== 'number') continue;
        const sites = (this.callsAt.get(f.file + ':' + e.line + ':' + e.column) || []).filter((c) => c.file === f.file);
        const callee = e.calleeId && this.fns.has(e.calleeId) ? e.calleeId : null;
        if (sites.length) {
          for (const c of sites) placed.add(c.id);
          node.items.push({ line: e.line, column: e.column, ids: sites.map((c) => c.id), callee, branch: e.branch || [] });
        } else if (callee) {
          node.items.push({ line: e.line, column: e.column, ids: null, callee, branch: e.branch || [] });
        }
      }
      for (const r of f.promptRefs || []) {
        const sites = this.callsAt.get(r.file + ':' + r.line + ':' + r.column) || [];
        if (sites.length) node.items.push({ line: r.refLine, column: r.refColumn, ids: sites.map((c) => c.id), callee: null, ref: true, branch: r.branch || [] });
      }
    }
    // an AI call that is not a call expression of a listed function (an event dict...) belongs to
    // the innermost function around its line
    for (const c of calls) {
      if (placed.has(c.id)) continue;
      let best = null;
      for (const node of this.fns.values()) {
        const { f } = node;
        if (f.file !== c.file || c.line < f.line || c.line > (f.endLine || f.line)) continue;
        if (!best || (f.endLine - f.line) < (best.f.endLine - best.f.line) || ((f.endLine - f.line) === (best.f.endLine - best.f.line) && f.line > best.f.line)) best = node;
      }
      if (!best) continue;
      const same = best.items.find((it) => it.ids && !it.ref && it.line === c.line && it.column === c.column);
      if (same) same.ids.push(c.id);
      else best.items.push({ line: c.line, column: c.column, ids: [c.id], callee: null, branch: [] });
    }
    for (const node of this.fns.values()) node.items.sort((a, b) => a.line - b.line || a.column - b.column);
  }

  /** The AI calls a function makes itself (its own calls, and the prompt objects it uses), in order. */
  own(id, seen = new Set()) {
    const node = this.fns.get(id);
    if (!node || seen.has(id)) return [];
    if (node.own && !seen.size) return node.own;
    seen.add(id);
    const out = [];
    for (const it of node.items) {
      if (!it.ids) continue;
      for (const c of it.ids) if (!out.includes(c)) out.push(c);
      if (it.callee) for (const c of this.own(it.callee, seen)) if (!out.includes(c)) out.push(c);
    }
    if (seen.size === 1) node.own = out;
    return out;
  }

  /**
   * The step functions reached from a function: itself when it makes AI calls, otherwise the
   * ones it calls, through at most `hops` functions that make none.
   */
  reach(id, hops, seen = new Set()) {
    const node = this.fns.get(id);
    if (!node || seen.has(id) || node.workflow) return [];
    seen.add(id);
    const own = this.own(id);
    if (own.length) return [{ fn: id, ids: own }];
    if (hops <= 0) return [];
    const out = [];
    for (const it of node.items) {
      if (!it.callee) continue;
      for (const r of this.reach(it.callee, hops - 1, seen)) if (!out.some((o) => o.fn === r.fn)) out.push(r);
    }
    return out;
  }

  /** Functions in callee-first order, so the lowest workflow is found first. */
  order() {
    const out = [];
    const state = new Map();
    const ids = [...this.fns.keys()].sort();
    for (const start of ids) {
      if (state.has(start)) continue;
      const stack = [[start, 0]];
      state.set(start, 1);
      while (stack.length) {
        const top = stack[stack.length - 1];
        const kids = this.calleesOf(top[0]);
        if (top[1] < kids.length) {
          const k = kids[top[1]++];
          if (!state.has(k)) { state.set(k, 1); stack.push([k, 0]); }
        } else {
          stack.pop();
          out.push(top[0]);
        }
      }
    }
    return out;
  }

  calleesOf(id) {
    const node = this.fns.get(id);
    const out = [];
    for (const it of node.items) if (it.callee && !out.includes(it.callee)) out.push(it.callee);
    for (const o of node.f.frameworkOrder || []) for (const s of o.steps || []) if (s.calleeId && this.fns.has(s.calleeId) && !out.includes(s.calleeId)) out.push(s.calleeId);
    return out.sort();
  }

  run() {
    const flows = [];
    for (const id of this.order()) {
      const node = this.fns.get(id);
      const orders = (node.f.frameworkOrder || []).filter((o) => o && Array.isArray(o.steps) && (o.kind === 'langgraph' || o.kind === 'crewai'));
      const flow = orders.length ? this.frameworkFlow(node, orders[0]) : this.callsFlow(node);
      if (!flow) continue;
      node.workflow = true;
      for (const s of flow.steps) for (const c of s.callIds) this.claimed.add(c);
      flows.push(flow);
    }
    for (const flow of flows) this.liftEntry(flow);
    flows.sort((a, b) => (a.entry.file < b.entry.file ? -1 : a.entry.file > b.entry.file ? 1 : a.entry.line - b.entry.line));
    return flows.map((f) => {
      delete f.builder;
      delete f.fnId;
      return f;
    });
  }

  /** A workflow from the calls in a function's body: two or more step functions, in source order. */
  callsFlow(node) {
    const steps = [];
    for (const it of node.items) {
      if (it.ids) {
        // crew members run in the order the crew gives them, not the order they are made in
        const ids = it.ids.filter((c) => !/^crewai\./.test(this.apiId(c)));
        if (!ids.length) continue;
        if (it.callee && !this.fns.get(it.callee).workflow) {
          // a wrapper call site is a step of its own, even when W calls the same wrapper again
          steps.push({ fn: it.callee, ids: ids.concat(this.own(it.callee).filter((c) => !ids.includes(c))), branch: it.branch, site: true });
        } else {
          steps.push({ fn: null, ids, branch: it.branch, holder: node.f.id });
        }
      } else if (it.callee) {
        const reached = this.reach(it.callee, 1);
        // a helper that leads to several step functions picks between them (or is a workflow of its own)
        if (reached.length === 1) steps.push({ fn: reached[0].fn, ids: reached[0].ids, branch: it.branch });
      }
    }
    return this.finish(node, this.unclaimed(steps), 'calls');
  }

  /** A workflow whose order a LangGraph graph or a CrewAI crew defines. */
  frameworkFlow(node, order) {
    const steps = [];
    for (const s of order.steps) {
      if (!s) continue;
      const ids = [];
      for (const at of s.callAt || []) for (const c of this.callsAt.get(at.file + ':' + at.line + ':' + at.column) || []) if (!ids.includes(c.id)) ids.push(c.id);
      let fn = null;
      if (s.calleeId && this.fns.has(s.calleeId) && !this.fns.get(s.calleeId).workflow) {
        fn = s.calleeId;
        for (const r of this.reach(s.calleeId, 2)) for (const c of r.ids) if (!ids.includes(c)) ids.push(c);
      }
      if (!ids.length) continue;
      steps.push({ fn, ids, branch: [], holder: node.f.id, label: s.name });
    }
    const flow = this.finish(node, this.unclaimed(steps), order.kind);
    if (flow && order.builder) flow.builder = true;
    return flow;
  }

  unclaimed(steps) {
    const out = [];
    const seenFns = new Set();
    for (const s of steps) {
      const ids = s.ids.filter((c) => !this.claimed.has(c) && !out.some((o) => o.ids.includes(c)));
      if (!ids.length) continue;
      if (s.fn && !s.site) {
        if (seenFns.has(s.fn)) continue;
        seenFns.add(s.fn);
      }
      out.push({ ...s, ids });
    }
    return out;
  }

  finish(node, steps, source) {
    if (steps.length < 2) return null;
    for (let i = 0; i < steps.length; i++) {
      for (let j = i + 1; j < steps.length; j++) if (alternatives(steps[i].branch, steps[j].branch)) return null;
    }
    const f = node.f;
    const out = steps.map((s) => this.stepOut(s));
    // the same wrapper run several times: "Run step", "Run step (2)", ... in the order they run
    const count = new Map();
    for (const s of out) {
      const n = (count.get(s.name) || 0) + 1;
      count.set(s.name, n);
      if (n > 1) s.name += ` (${n})`;
    }
    return {
      id: f.id,
      name: humanizeName(f.name),
      entry: { file: f.file, function: f.qualname || f.name, line: f.line },
      source,
      steps: out,
      fnId: f.id,
    };
  }

  stepOut(s) {
    const first = this.callById.get(s.ids[0]);
    let name;
    let fn;
    if (s.fn) {
      const g = this.fns.get(s.fn).f;
      name = humanizeName(g.name);
      fn = g.qualname || g.name;
    } else {
      const holder = this.fns.get(s.holder).f;
      const via = first.via && first.via[0];
      if (s.label) name = humanizeName(s.label);
      else if (via && via.function) name = humanizeName(String(via.function).split('.').pop());
      else name = first.name || humanizeName(holder.name);
      fn = via && via.function && !s.label ? via.function : holder.qualname || holder.name;
    }
    return { name, function: fn, file: first.file, line: first.line, callIds: s.ids.slice() };
  }

  /**
   * A crew or graph built by a function that only builds it is run by its caller: when exactly one
   * function (outside the tests) calls the builder, and that caller makes no AI call itself and is
   * no workflow, the workflow starts there.
   */
  liftEntry(flow) {
    if (!flow.builder) return;
    const callers = [];
    for (const [id, node] of this.fns) {
      if (id !== flow.fnId && node.items.some((it) => it.callee === flow.fnId)) callers.push(node);
    }
    if (callers.length !== 1) return;
    const r = callers[0];
    if (r.workflow || this.own(r.f.id).length) return;
    flow.name = humanizeName(r.f.name);
    flow.entry = { file: r.f.file, function: r.f.qualname || r.f.name, line: r.f.line };
  }

  apiId(callId) {
    const c = this.callById.get(callId);
    return c && c.api && typeof c.api.id === 'string' ? c.api.id : '';
  }
}

/** True when two branch paths sit in different arms of the same if / try / match. */
function alternatives(a, b) {
  for (const x of a || []) {
    for (const y of b || []) if (exclusive(String(x).split(':'), String(y).split(':'))) return true;
  }
  return false;
}

function exclusive(x, y) {
  if (x[0] !== y[0]) return false;
  const xAfter = x[1] === 'after';
  const yAfter = y[1] === 'after';
  if (xAfter && yAfter) return false;
  if (xAfter) return String(x[2] || '').split('.').includes(y[1]);
  if (yAfter) return String(y[2] || '').split('.').includes(x[1]);
  return x[1] !== y[1];
}

function validFunction(f) {
  return f && typeof f.id === 'string' && typeof f.file === 'string' && typeof f.line === 'number' && Array.isArray(f.calls);
}

module.exports = { buildFlows, isTestFile };
