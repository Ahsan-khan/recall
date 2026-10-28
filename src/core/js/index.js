'use strict';

/**
 * analyzeJs(project, catalog, opts): the JavaScript / TypeScript analyzer (SPEC sections 3-5).
 * Reads every AI-candidate .js .jsx .mjs .cjs .ts .tsx .mts .cts file with the TypeScript
 * compiler API, finds the catalog's AI calls, reads each prompt slot into exact segments, and
 * follows wrapper functions. Read-only: it never writes, and never runs the project's code.
 *
 * Also exports the literal helpers core/edit.js uses (decodeLiteral, encodeContent, parseJs,
 * findLiteralAt, literalValue, countJsErrors).
 */

const model = require('../model');
const { parseJs, countJsErrors, isJsFile, languageOf } = require('./parse');
const strings = require('./strings');
const { Workspace } = require('./workspace');
const { Evaluator, depsOf } = require('./resolve');
const { Shapes, dynamicSeg } = require('./shapes');
const { Matcher, stepInto, lineOf } = require('./calls');
const { Wrappers } = require('./wrappers');
const { enclosingOf, functionName } = require('./naming');
const { collectFunctions } = require('./functions');
const R = require('./reasons');
const { findTemplates } = require('./templates');
const { ts } = require('./parse');
const { readInputVariants } = require('./input-variants');
const { ComfyGraph } = require('./comfy-graph');
const { inputTitle } = require('../comfy');
const { traceModelOutputs } = require('./dataflow');

/**
 * Yields to the event loop (progress events and abort checks get a chance to run).
 * @returns {Promise<void>}
 */
function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

class JsAnalyzer {
  /**
   * @param {object} project  SPEC 4.4 project object
   * @param {object} catalog
   */
  constructor(project, catalog) {
    this.project = project;
    this.catalog = catalog || { javascript: [] };
    this.ws = new Workspace(project);
    this.an = { ws: this.ws, catalog: this.catalog, versionCache: new Map() };
    this.ev = new Evaluator(this.an);
    this.shapes = new Shapes(this.ev, this.catalog);
    this.matcher = new Matcher(this.catalog, this.ev);
    this.an.remoteReason = (v) => this.matcher.remoteReason(v);
    this.an.isReader = (v, callee) => this.matcher.isReader(v, callee);
    this.wrappers = new Wrappers(this.an, this.ev);
    this.issues = [];
    this.hostsSeen = new Set();
  }

  /**
   * Every listed JS/TS file.
   * @returns {string[]}
   */
  allFiles() {
    const list = typeof this.project.list === 'function' ? this.project.list() : (this.project.files || []).map((f) => f.path);
    return list.map((r) => (typeof r === 'string' ? r : r.path)).filter((rel) => isJsFile(rel)).sort();
  }

  /**
   * The JS/TS files to read: listed, JS/TS, and AI candidates.
   * @returns {string[]}
   */
  files() {
    const list = typeof this.project.list === 'function' ? this.project.list() : (this.project.files || []).map((f) => f.path);
    return list.filter((rel) => isJsFile(rel) && this.ws.isCandidate(rel)).sort();
  }

  /**
   * Runs the whole analysis.
   * @param {{onProgress?: Function, signal?: AbortSignal}} opts
   * @returns {Promise<{calls: object[], issues: object[], filesAnalyzed: number, functions: object[]}>}
   */
  async run(opts = {}) {
    const { signal } = opts;
    const progress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const files = this.files();
    const matched = [];
    const analyzed = [];
    for (let i = 0; i < files.length; i++) {
      if (signal) signal.throwIfAborted();
      const rel = files[i];
      try {
        progress({ phase: 'analyzing', done: i, total: files.length, file: rel });
      } catch { /* a progress listener must not stop the scan */ }
      const fi = this.ws.file(rel);
      if (!fi) {
        this.issues.push({ file: rel, line: 1, kind: 'read-error', message: 'The file could not be read, so its AI calls were not checked.' });
        continue;
      }
      analyzed.push(fi);
      if (fi.errors.length) {
        const e = fi.errors[0];
        this.issues.push({ file: rel, line: fi.map.position(e.start).line, kind: 'parse-error',
          message: `Syntax error: ${e.message} The rest of the file was read as far as possible; its text cannot be edited.` });
      }
      try {
        const { sites, issues } = this.matcher.findSites(fi, this.ev.ctxFor(fi), this.hostsSeen);
        this.issues.push(...issues);
        matched.push(...sites);
      } catch (err) {
        this.issues.push({ file: rel, line: 1, kind: 'read-error', message: `Iris could not finish reading this file (${firstLine(err)}).` });
      }
      if (i % 8 === 7) await tick();
    }
    if (signal) signal.throwIfAborted();
    for (const fi of analyzed) {
      try {
        this.matcher.hostIssues(fi, this.hostsSeen, this.issues);
      } catch (err) {
        this.issues.push({ file: fi.rel, line: 1, kind: 'read-error', message: `Iris could not finish checking this file (${firstLine(err)}).` });
      }
    }
    this.comfyGraph = new ComfyGraph(this.ev, analyzed);
    this.issues.push(...this.comfyGraph.issues);
    const calls = await this.callSites(matched, signal);
    // every JS/TS file, not only AI candidates: a workflow's entry often calls the AI steps from a
    // file with no AI code of its own. With no AI call there is no workflow to find, and on a big
    // project the call graph is the slowest part of the scan, so it is skipped.
    const functions = calls.length || !opts.skipIdleFunctions ? collectFunctions(this.ev, this.ws, this.allFiles(), { signal }) : [];
    try { progress({ phase: 'analyzing', done: files.length, total: files.length }); } catch { /* ignore */ }
    const templates = findTemplates(this, calls);
    return { calls, templates, issues: this.issues, filesAnalyzed: analyzed.length, functions };
  }

  /**
   * Reads every matched site (non-nestable first, so nested message classes are known), expands
   * wrappers, and builds the CallSites.
   * @param {object[]} matched
   * @param {AbortSignal} [signal]
   * @returns {Promise<object[]>}
   */
  async callSites(matched, signal) {
    const out = [];
    const traces = [];
    const ordered = [...matched.filter((s) => !s.entry.nestable), ...matched.filter((s) => s.entry.nestable)];
    const insideOther = (site) => matched.some((o) => o !== site && !o.entry.nestable && o.fi === site.fi
      && (o.node.arguments || []).some((a) => a.pos <= site.node.pos && site.node.end <= a.end));
    let n = 0;
    for (const site of ordered) {
      if (signal && n++ % 16 === 15) { signal.throwIfAborted(); await tick(); }
      if (site.entry.nestable && (this.shapes.consumed.has(site.node) || insideOther(site))) continue;
      let expanded;
      try {
        expanded = this.wrappers.expand(site, (s, ctx) => this.readSite(s, ctx), [], this.issues);
      } catch (err) {
        this.issues.push({ file: site.fi.rel, line: lineOf(site.fi, site.node), kind: 'read-error',
          message: `Iris could not read this call's prompt (${firstLine(err)}).` });
        continue;
      }
      for (const e of expanded) {
        if (e.result.skip) continue;
        if ((e.result.variants || []).some((v) => v.branchLimit)) {
          const anchor = e.hops.length ? e.hops[e.hops.length - 1].call : e.site.node;
          const fi = e.hops.length ? e.hops[e.hops.length - 1].fi : e.site.fi;
          this.issues.push({ file: fi.rel, line: lineOf(fi, anchor), kind: 'unresolved-call',
            message: 'This model input has more than 16 possible prompt branches. Remaining alternatives are shown as runtime values; the scan is incomplete here.' });
        }
        for (const result of e.result.variants || [e.result]) {
          const call = this.callSite(e.site, e.hops, result);
          out.push(call);
          traces.push({ ...e, result, call, anchor: e.hops.length ? e.hops[e.hops.length - 1].call : e.site.node });
        }
      }
    }
    traceModelOutputs(this, traces);
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Reading a site

  /**
   * Reads every slot of a matched site in a context.
   * @param {object} site
   * @param {object} ctx
   * @returns {{parts: object[], deps: object[], model: object, skip?: boolean}}
   */
  readSite(site, ctx) {
    if (site.entry.modelInputs) {
      const variants = readInputVariants((inner) => this.readSiteOnce(site, inner), ctx);
      return { ...variants[0], variants, deps: variants.flatMap((v) => v.deps) };
    }
    return this.readSiteOnce(site, ctx);
  }

  readSiteOnce(site, ctx) {
    const entry = site.entry;
    const parts = [];
    let present = false;
    if (site.kind === 'http') {
      const body = this.httpBody(site, ctx);
      if (body.unknown) {
        return { parts: [{ slot: 'body', role: '*', segs: [dynamicSeg(body.node, body.ctx, body.unknown, body.deps || [])] }],
          deps: body.deps || [], model: { value: null } };
      }
      site._body = body;
    }
    // slots whose container cannot be read (an options object from a parameter or a function
    // call...) stop at the same node: they make one part, labelled with the container
    const stops = new Map();
    for (const slot of entry.slots || []) {
      for (const loc of this.locateSlot(site, slot, ctx)) {
        present = true;
        if (loc.unknown || loc.opaque) {
          const key = `${loc.ctx.fi.rel}\0${loc.node.pos}\0${loc.node.end}`;
          const seen = stops.get(key);
          if (seen) { seen.role = '*'; continue; }
          // a parameter holding the whole container (the request object, a config object) is not
          // text: its prompt parts are unknown here. It stays tied to the parameter, so each
          // caller's call site reads the object it passes, part by part.
          const segs = loc.opaque ? [dynamicSeg(loc.node, loc.ctx, R.passedWhole, depsOf(loc.v))] : [dynamicSeg(loc.node, loc.ctx, loc.unknown, loc.deps || [])];
          const part = { slot: loc.prefix || loc.label, role: loc.opaque ? '*' : (slot.role || '*'), segs };
          stops.set(key, part);
          parts.push(part);
          continue;
        }
        const opts = { templateFormat: this.templateFormat(site, slot, ctx), roleFromArg: this.roleFromArg(site, slot, ctx) };
        parts.push(...this.shapes.parts(loc.at, slot, loc.label, opts));
      }
    }
    if (entry.requiresSlot && !present) return { parts: [], deps: [], model: { value: null }, skip: true };
    const deps = parts.flatMap((p) => p.segs.flatMap((s) => s.deps || []));
    return { parts, deps, model: this.modelOf(site, ctx) };
  }

  /**
   * The JSON body of an HTTP site (with the HTTP client it was matched with), read in the given
   * context. A request with no body Iris can find is one dynamic piece.
   * @param {object} site
   * @param {object} ctx
   * @returns {object}
   */
  httpBody(site, ctx) {
    const body = this.matcher.httpBody(site.node, site.client, ctx);
    if (!body.absent) return body;
    return { unknown: R.json, node: site.node, ctx, deps: [] };
  }

  /**
   * The argument a site's named slots read (catalog objectArg, on the matcher or the entry).
   * @param {object} site
   * @returns {number}
   */
  objectArgOf(site) {
    if (site.matcher && Number.isInteger(site.matcher.objectArg)) return site.matcher.objectArg;
    return Number.isInteger(site.entry.objectArg) ? site.entry.objectArg : 0;
  }

  /**
   * Locates one slot: a list of { at: {v, node, ctx}, label } or { unknown, node, ctx, label }.
   * An empty list means the slot is absent.
   * @param {object} site
   * @param {object} slot
   * @param {object} ctx
   * @returns {object[]}
   */
  locateSlot(site, slot, ctx) {
    const arg = slot.arg;
    const label = typeof arg === 'number' ? `arg${arg}` : String(arg);
    let path = typeof arg === 'number' ? [String(arg)] : String(arg).split('.');
    let root;
    let rootLabel = '';
    if (site.kind === 'event') {
      root = { v: this.ev.evaluate(site.node, ctx), node: site.node, ctx };
    } else if (site.kind === 'http') {
      if (path[0] !== 'body') return [];
      const body = site._body || this.httpBody(site, ctx);
      if (body.absent) return [];
      if (body.unknown) return [{ unknown: body.unknown, node: body.node, ctx: body.ctx, deps: body.deps, label, prefix: 'body' }];
      root = body;
      rootLabel = 'body';
      path = path.slice(1);
    } else {
      const named = !/^\d+$/.test(path[0]);
      const index = named ? this.objectArgOf(site) : Number(path[0]);
      if (!named) path = path.slice(1);
      rootLabel = `arg${index}`;
      const args = site.node.arguments || [];
      for (let i = 0; i <= index && i < args.length; i++) {
        if (ts.isSpreadElement(args[i])) return [{ unknown: R.spreadArgs, node: args[i], ctx, deps: [], label, prefix: rootLabel }];
      }
      const argNode = args[index];
      if (!argNode) return [];
      const v = this.ev.evaluate(argNode, this.ev.deeper(ctx));
      if (this.isMixed(site.entry)) {
        // catalog: a numeric slot applies only when the argument is not an object literal, a named one only when it is
        if (typeof arg === 'number' && v.k === 'obj') return [];
        if (named && v.k !== 'obj') return [];
      }
      root = { v, node: argNode, ctx };
    }
    return this.walk(root, path, label, 0, rootLabel);
  }

  /**
   * True when an entry has both positional and named slots.
   * @param {object} entry
   * @returns {boolean}
   */
  isMixed(entry) {
    if (entry._mixed !== undefined) return entry._mixed;
    const slots = entry.slots || [];
    const numeric = slots.some((s) => typeof s.arg === 'number');
    const named = slots.some((s) => typeof s.arg !== 'number' && !/^\d+(\.|$)/.test(String(s.arg)));
    Object.defineProperty(entry, '_mixed', { value: numeric && named, enumerable: false });
    return entry._mixed;
  }

  /**
   * Walks the rest of a slot path; '[*]' steps into every item of a list (one part each).
   * Stops at a container that cannot be read: { unknown } for a value only known at runtime,
   * { opaque, v } for an unbound parameter (the caller fills in the whole container); `prefix` is
   * the container's label.
   * @param {{v: object, node: object, ctx: object}} cur
   * @param {string[]} steps
   * @param {string} label
   * @param {number} from
   * @param {string} rootLabel  the label of the walk's root (arg0, body), for a stop at the root
   * @returns {object[]}
   */
  walk(cur, steps, label, from, rootLabel = '') {
    let at = cur;
    const parts = label.split('.');
    const prefixAt = (i) => {
      const j = i + parts.length - steps.length;
      return (j > 0 ? parts.slice(0, j).join('.') : rootLabel) || label;
    };
    for (let i = from; i < steps.length; i++) {
      let step = steps[i];
      const star = step.endsWith('[*]');
      if (star) step = step.slice(0, -3);
      if (step) {
        if (at.v.k === 'param') return [{ opaque: true, v: at.v, node: at.node, ctx: at.ctx, label: label.replace('[*]', ''), prefix: prefixAt(i) }];
        at = stepInto(this.ev, at, step);
        if (at.absent) return [];
        if (at.unknown) return [{ unknown: at.unknown, node: at.node, ctx: at.ctx, deps: at.deps, label: label.replace('[*]', ''), prefix: prefixAt(i) }];
      }
      if (star) {
        if (at.v.k !== 'arr') return [{ unknown: at.v.reason || R.added, node: at.node, ctx: at.ctx, deps: depsOf(at.v), label: label.replace(/\[\*\].*$/, '') }];
        const items = this.ev.arrayItems(at.v, at.ctx);
        if (items.dynamic) return [{ unknown: items.dynamic, node: at.node, ctx: at.ctx, deps: [], label: label.replace(/\[\*\].*$/, '') }];
        const out = [];
        items.list.forEach((item, k) => {
          const sub = label.replace('[*]', `[${k}]`);
          if (item.dyn) { out.push({ unknown: item.dyn, node: item.node, ctx: item.ctx || at.ctx, deps: [], label: sub }); return; }
          const v = item.value || this.ev.evaluate(item.node, this.ev.deeper(item.ctx));
          out.push(...this.walk({ v, node: item.node, ctx: item.ctx || at.ctx }, steps, sub, i + 1));
        });
        return out;
      }
    }
    return [{ at, label }];
  }

  /**
   * A slot path's value as plain text: { text } , { absent }, or { unknown }.
   * @param {object} site
   * @param {string|number} arg
   * @param {object} ctx
   * @returns {{text?: string|null, absent?: boolean, unknown?: boolean, at?: object}}
   */
  textAt(site, arg, ctx) {
    const locs = this.locateSlot(site, { arg }, ctx);
    if (!locs.length) return { absent: true };
    const loc = locs[0];
    if (loc.unknown || loc.opaque) return { unknown: true };
    const v = loc.at.v;
    if (v.k === 'undef' || v.k === 'missing') return { absent: true };
    const t = require('./resolve').textOf(v);
    return t === null ? { unknown: true, at: loc.at } : { text: t, at: loc.at };
  }

  /**
   * The template format a LangChain call asks for (slot.templateFormatArg): a string, undefined
   * when not given, or null when it is computed at runtime.
   * @param {object} site
   * @param {object} slot
   * @param {object} ctx
   * @returns {string|null|undefined}
   */
  templateFormat(site, slot, ctx) {
    if (!slot.templateFormatArg) return undefined;
    const r = this.textAt(site, slot.templateFormatArg, ctx);
    if (r.absent) return undefined;
    if (r.unknown) return null;
    return r.text;
  }

  /**
   * The role a single-message call names (slot.roleArg), as the model receives it.
   * @param {object} site
   * @param {object} slot
   * @param {object} ctx
   * @returns {string|null}
   */
  roleFromArg(site, slot, ctx) {
    if (!slot.roleArg) return null;
    const r = this.textAt(site, slot.roleArg, ctx);
    if (r.absent) return null;
    if (r.unknown) return 'unknown';
    return this.shapes.role(r.text);
  }

  /**
   * The model name (catalog modelArg): plain text only, with its source when it is one literal.
   * @param {object} site
   * @param {object} ctx
   * @returns {{value: string|null, source?: object}}
   */
  modelOf(site, ctx) {
    const spec = site.entry.modelArg;
    if (spec === undefined || spec === null) return { value: null };
    for (const arg of Array.isArray(spec) ? spec : [spec]) {
      const r = this.textAt(site, arg, ctx);
      if (r.absent) continue;
      if (r.unknown || r.text === null) return { value: null };
      const out = { value: r.text };
      const segs = r.at.v.segs || [];
      if (segs.length === 1 && segs[0].fi) out.source = this.sourceRef(segs[0]);
      return out;
    }
    return { value: null };
  }

  // -------------------------------------------------------------------------------------------
  // Output

  /**
   * Builds one SPEC CallSite.
   * @param {object} site
   * @param {object[]} hops
   * @param {{parts: object[], model: object}} result
   * @returns {object}
   */
  callSite(site, hops, result) {
    const anchor = hops.length ? hops[hops.length - 1].call : site.node;
    const fi = hops.length ? hops[hops.length - 1].fi : site.fi;
    const a = fi.map.position(anchor.getStart(fi.sf));
    const z = fi.map.position(anchor.getEnd());
    const entry = site.entry;
    const call = {
      file: fi.rel,
      line: a.line,
      column: a.column,
      endLine: z.line,
      language: languageOf(fi.rel),
      api: { id: entry.id, provider: this.providerOf(site), kind: hops.length ? 'wrapper' : entry.kind, label: entry.label },
      model: result.model || { value: null },
      enclosing: enclosingOf(anchor, fi),
      name: '',
      prompt: { parts: result.parts.map((p) => this.part(p)), status: 'unresolved' },
      verification: { state: 'unchecked' },
    };
    if (hops.length) {
      const via = [];
      for (let i = hops.length - 1; i >= 0; i--) {
        const inner = i === 0 ? { node: site.node, fi: site.fi } : { node: hops[i - 1].call, fi: hops[i - 1].fi };
        via.push({ file: inner.fi.rel, line: inner.fi.map.position(inner.node.getStart(inner.fi.sf)).line, function: functionName(hops[i].fn) || '<anonymous>' });
      }
      call.via = via;
    }
    call.prompt.status = model.promptStatus(call.prompt);
    if (entry.modelInputs) {
      call.analysis = { ...(this.comfyGraph.describe(site.node) || { kind: 'model-input', nodeClass: entry.match.eventObject.value, downstream: [] }),
        conditions: result.conditions || [], branchLimit: Boolean(result.branchLimit) };
      if (call.analysis.polarity === 'negative') for (const part of call.prompt.parts) part.role = 'negative_prompt';
      call.name = inputTitle(call.prompt, call.analysis.polarity === 'negative');
    }
    // `const triageAgent = new Agent({...})` at module level: named after the variable, not the file
    if (!entry.modelInputs && call.enclosing.kind === 'module') {
      let top = anchor;
      while (top.parent && (ts.isAwaitExpression(top.parent) || ts.isParenthesizedExpression(top.parent) || ts.isAsExpression(top.parent))) top = top.parent;
      const p = top.parent;
      if (p && ts.isVariableDeclaration(p) && p.initializer === top && ts.isIdentifier(p.name)) call.name = model.humanizeName(p.name.text);
    }
    return call;
  }

  /**
   * The provider: the catalog's, or providerByPackage for an OpenAI-compatible client package.
   * @param {object} site
   * @returns {string}
   */
  providerOf(site) {
    const map = site.entry.providerByPackage;
    if (map) {
      const { importedSpecs } = require('./calls');
      for (const spec of importedSpecs(site.fi)) {
        for (const [pkg, provider] of Object.entries(map)) {
          if (spec === pkg || spec.startsWith(pkg + '/')) return provider;
        }
      }
    }
    return site.entry.provider;
  }

  /**
   * One SPEC PromptPart.
   * @param {{slot: string, role: string, segs: object[]}} p
   * @returns {object}
   */
  part(p) {
    return { slot: p.slot, role: p.role, segments: p.segs.map((s) => this.segment(s)) };
  }

  /**
   * One SPEC Segment from an internal one.
   * @param {object} s
   * @returns {object}
   */
  segment(s) {
    if (s.type === 'text') {
      const source = this.sourceRef(s);
      const editable = Boolean(s.editable && source.literal);
      const out = { type: 'text', value: s.value, source, editable };
      if (!editable) out.readonlyReason = s.readonlyReason || 'not a string literal';
      return out;
    }
    if (s.type === 'placeholder') {
      const source = s.sub && s.fi ? this.span(s.fi, s.sub.cs, s.sub.ce) : this.sourceRef(s);
      return { type: 'placeholder', expr: s.expr, label: s.label || model.labelForExpr(s.expr), origin: s.origin || 'template', source };
    }
    return { type: 'dynamic', expr: s.expr, reason: s.reason, source: this.sourceRef(s) };
  }

  /**
   * A SourceRef: bytes and positions of [start, end) (UTF-16) in a file, with literal info.
   * @param {object} s  an internal segment
   * @returns {object}
   */
  sourceRef(s) {
    if (s.file && !s.fi) return this.fileSource(s);
    const ref = this.span(s.fi, s.start, s.end);
    if (s.type === 'text' && s.lit && !s.lit.readonly && s.lit.kind !== 'file') {
      const lit = s.lit;
      ref.literal = {
        lang: 'js', kind: lit.kind, prefix: '', quote: lit.quote,
        contentStart: s.fi.map.byteOffset(lit.cs), contentEnd: s.fi.map.byteOffset(lit.ce),
        transforms: lit.transforms.slice(), newline: s.fi.newline,
        js: { base: lit.js.base, chunk: lit.js.chunk, ...(lit.js.sub ? { sub: true } : {}), steps: lit.js.steps, ...(lit.js.source !== undefined ? { source: lit.js.source } : {}) },
      };
    }
    return ref;
  }

  /**
   * The SourceRef of a whole text file the code reads.
   * @param {object} s
   * @returns {object}
   */
  fileSource(s) {
    const f = s.fileInfo;
    const map = model.createOffsetMap(f.text, { bom: f.bom });
    const end = map.position(f.text.length);
    const ref = { file: f.rel, start: 0, end: f.size, line: 1, column: 1, endLine: end.line, endColumn: end.column };
    if (s.lit) {
      ref.literal = { lang: 'js', kind: 'file', prefix: '', quote: '', contentStart: f.bom ? 3 : 0, contentEnd: f.size,
        transforms: [], newline: f.newline, js: { base: 'file' } };
    }
    return ref;
  }

  /**
   * Bytes and positions of [start, end) in a file.
   * @param {object} fi
   * @param {number} start
   * @param {number} end
   * @returns {object}
   */
  span(fi, start, end) {
    return { file: fi.rel, ...fi.map.span(start, end) };
  }
}

/**
 * The first line of an error message.
 * @param {unknown} err
 * @returns {string}
 */
function firstLine(err) {
  return String(err && err.message ? err.message : err).split('\n')[0].slice(0, 200);
}

/**
 * The JavaScript / TypeScript analyzer of SPEC section 5.
 * @param {object} project  { root, files, read, list, language, isCandidate, grep }
 * @param {object} catalog  core/catalog.js data
 * @param {{onProgress?: Function, signal?: AbortSignal}} [opts]
 * @returns {Promise<{calls: object[], issues: object[], filesAnalyzed: number, functions: object[]}>}
 */
async function analyzeJs(project, catalog, opts = {}) {
  const analyzer = new JsAnalyzer(project, catalog);
  return analyzer.run(opts);
}

module.exports = {
  analyzeJs,
  JsAnalyzer,
  parseJs,
  countJsErrors,
  decodeLiteral: strings.decodeLiteral,
  encodeContent: strings.encodeContent,
  findLiteralAt: strings.findLiteralAt,
  literalValue: strings.literalValue,
  decodeStringContent: strings.decodeStringContent,
  decodeTemplateCooked: strings.decodeTemplateCooked,
  decodeTemplateRaw: strings.decodeTemplateRaw,
  tokenContentRange: strings.tokenContentRange,
};
