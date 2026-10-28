'use strict';

// Claude proposes meaning and source expressions. This module obtains every byte
// of prompt text from the local parsers, never from Claude's prose. No API name is
// required: source linkage and literal editability are checked independently.
const path = require('node:path');
const catalog = require('./catalog');
const { promptStatus, sha256 } = require('./model');
const { ts, isJsFile, languageOf } = require('./js/parse');
const { JsAnalyzer } = require('./js');
const { enclosingOf } = require('./js/naming');

const SHAPES = new Set(['text', 'messages', 'text-or-blocks', 'text-or-parts', 'text-or-messages', 'text-or-list']);
const MAX_CANDIDATES = 2000;
const MAX_INPUTS = 100;

function sourceFiles(project) {
  const values = typeof project.list === 'function' ? project.list() : (project.files || []).map((f) => f.path);
  return new Set(values.map((v) => typeof v === 'string' ? v : v.path).filter((f) => typeof f === 'string'));
}

function listedFile(value, listed) {
  if (typeof value !== 'string' || !value || value.includes('\0') || value.includes('\\')) return null;
  if (path.posix.isAbsolute(value) || /^[A-Za-z]:/.test(value)) return null;
  const rel = path.posix.normalize(value);
  return rel === value && !rel.startsWith('../') && rel !== '..' && listed.has(rel) && (isJsFile(rel) || /\.pyi?$/.test(rel)) ? rel : null;
}

function safeLine(value) { return Number.isInteger(value) && value > 0 ? value : 1; }
function validLine(value) { return Number.isInteger(value) && value > 0; }
function short(value, max) { return typeof value === 'string' ? value.slice(0, max) : ''; }

function metadata(candidate, listed) {
  return {
    id: short(candidate.id, 180), file: candidate.file, line: safeLine(candidate.line),
    title: short(candidate.title, 180) || 'Possible AI prompt', summary: short(candidate.summary, 800),
    confidence: candidate.confidence === 'likely' ? 'likely' : 'possible',
    evidence: (Array.isArray(candidate.evidence) ? candidate.evidence : []).slice(0, 50)
      .filter((e) => e && listedFile(e.file, listed)).map((e) => ({ file: e.file, line: safeLine(e.line), reason: short(e.reason, 600) })),
    upstreamIds: (Array.isArray(candidate.upstreamIds) ? candidate.upstreamIds : []).filter((id) => typeof id === 'string').slice(0, 50).map((id) => id.slice(0, 180)),
  };
}

function jsChildren(node) { const out = []; ts.forEachChild(node, (child) => { out.push(child); }); return out; }
function children(node, lang) { return lang === 'python' ? node.namedChildren : jsChildren(node); }
function kind(node, lang) { return lang === 'python' ? node.type : node.kind; }

function nodePath(root, target, lang) {
  const visit = (node, indices) => {
    if (node === target || (lang === 'python' && node.id === target.id)) return indices;
    const subs = children(node, lang);
    for (let i = 0; i < subs.length; i++) {
      const sub = subs[i];
      const contains = lang === 'python' ? sub.startIndex <= target.startIndex && sub.endIndex >= target.endIndex : sub.pos <= target.pos && sub.end >= target.end;
      if (contains) { const found = visit(sub, indices.concat([i])); if (found) return found; }
    }
    return null;
  };
  return visit(root, []);
}

function atPath(root, entry, lang) {
  if (!entry || !Array.isArray(entry.path) || entry.path.length > 512 || !entry.path.every((i) => Number.isInteger(i) && i >= 0 && i < 1000000)) return null;
  let node = root;
  for (const index of entry.path) { node = children(node, lang)[index]; if (!node) return null; }
  return kind(node, lang) === entry.kind ? node : null;
}

function isJsExpression(node) {
  return [ts.isStringLiteralLike, ts.isTemplateExpression, ts.isIdentifier, ts.isPropertyAccessExpression,
    ts.isElementAccessExpression, ts.isCallExpression, ts.isNewExpression, ts.isBinaryExpression,
    ts.isConditionalExpression, ts.isArrayLiteralExpression, ts.isObjectLiteralExpression,
    ts.isParenthesizedExpression, ts.isTaggedTemplateExpression, ts.isAwaitExpression, ts.isNumericLiteral,
    ts.isPrefixUnaryExpression, ts.isAsExpression, ts.isSatisfiesExpression, ts.isNonNullExpression].some((test) => test(node));
}

function isPyExpression(node) {
  return ['string', 'concatenated_string', 'identifier', 'attribute', 'subscript', 'call', 'binary_operator',
    'conditional_expression', 'list', 'tuple', 'dictionary', 'parenthesized_expression', 'await', 'integer', 'float',
    'unary_operator', 'true', 'false', 'none'].includes(node.type);
}

function nodeText(node, file, lang) { return lang === 'python' ? node.text : node.getText(file.sf); }
function lineOf(node, file, lang) { return lang === 'python' ? file.offsets.line(node.startIndex) : file.map.position(node.getStart(file.sf)).line; }

function findExpression(file, lang, input) {
  if (typeof input.expression !== 'string' || input.expression.length === 0 || input.expression.length > 120000) return null;
  const found = [];
  const visit = (node) => {
    if ((lang === 'python' ? isPyExpression(node) : isJsExpression(node))
      && lineOf(node, file, lang) === safeLine(input.line) && nodeText(node, file, lang) === input.expression) found.push(node);
    for (const sub of children(node, lang)) visit(sub);
  };
  visit(lang === 'python' ? file.root : file.sf);
  return found.length === 1 ? found[0] : null;
}

function containsNode(parent, node, lang) {
  if (!parent || !node) return false;
  return lang === 'python' ? parent.startIndex <= node.startIndex && node.endIndex <= parent.endIndex : parent.pos <= node.pos && node.end <= parent.end;
}

// A saved descriptor may tolerate changes to recovered prompt literal contents,
// but never a changed model destination, role, variable or surrounding expression.
function anchorSignature(anchor, info, parts) {
  if (!anchor) return null;
  const { file, lang } = info;
  const from = lang === 'python' ? file.offsets.byteAt(anchor.startIndex) : file.map.byteOffset(anchor.getStart(file.sf));
  const to = lang === 'python' ? file.offsets.byteAt(anchor.endIndex) : file.map.byteOffset(anchor.getEnd());
  const ranges = parts.flatMap((p) => p.segments).filter((s) => s.type === 'text' && s.source && s.source.file === file.rel && s.source.literal)
    .map((s) => [s.source.literal.contentStart, s.source.literal.contentEnd])
    .filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a >= from && b >= a && b <= to).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range.slice());
  }
  const bytes = file.bytes || Buffer.concat([file.bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(file.text, 'utf8')]);
  let text = Buffer.from(bytes).subarray(from, to);
  for (const [a, b] of merged.reverse()) text = Buffer.concat([text.subarray(0, a - from), Buffer.from('<prompt-text>'), text.subarray(b - from)]);
  return sha256(text);
}

function isInputOf(anchor, node, lang) {
  if (!anchor || !node) return false;
  let current = node;
  while (current && current !== anchor && !(lang === 'python' && current.id === anchor.id)) {
    const parent = current.parent;
    if (!parent) return false;
    if (parent === anchor || (lang === 'python' && parent.id === anchor.id)) break;
    if (lang === 'python') {
      if (['argument_list', 'list', 'tuple', 'dictionary', 'parenthesized_expression'].includes(parent.type)) { current = parent; continue; }
      if (parent.type === 'pair' && parent.childForFieldName('value') && containsNode(parent.childForFieldName('value'), current, lang)) { current = parent; continue; }
      if (parent.type === 'keyword_argument' && parent.childForFieldName('value') && containsNode(parent.childForFieldName('value'), current, lang)) { current = parent; continue; }
      return false;
    }
    if (ts.isObjectLiteralExpression(parent) || ts.isArrayLiteralExpression(parent)
      || ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent) || ts.isNonNullExpression(parent)) { current = parent; continue; }
    if (ts.isPropertyAssignment(parent) && parent.initializer === current) { current = parent; continue; }
    if (ts.isShorthandPropertyAssignment(parent) && parent.name === current) { current = parent; continue; }
    // A concat, template field, nested helper or transform computes a larger value.
    // Reading its fragment would be source-exact but not the complete model input.
    return false;
  }
  if (lang === 'python') {
    if (anchor.type === 'call') {
      const args = anchor.childForFieldName('arguments');
      return Boolean(args && containsNode(args, node, lang));
    }
    if (anchor.type === 'dictionary') return anchor.namedChildren.some((p) => p.type === 'pair' && containsNode(p.childForFieldName('value'), node, lang));
    return false;
  }
  if (ts.isCallExpression(anchor) || ts.isNewExpression(anchor)) return (anchor.arguments || []).some((a) => containsNode(a, node, lang));
  if (ts.isObjectLiteralExpression(anchor)) return anchor.properties.some((p) => (ts.isPropertyAssignment(p) && containsNode(p.initializer, node, lang))
    || (ts.isShorthandPropertyAssignment(p) && containsNode(p.name, node, lang)));
  return false;
}

function findAnchor(file, lang, candidate, inputs) {
  const local = inputs.filter((i) => i.file === candidate.file && i.node);
  if (!local.length) return null;
  const found = [];
  const visit = (node) => {
    const allowed = lang === 'python' ? ['call', 'dictionary'].includes(node.type)
      : ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isObjectLiteralExpression(node);
    if (allowed && lineOf(node, file, lang) === candidate.line && local.every((input) => containsNode(node, input.node, lang))) found.push(node);
    for (const sub of children(node, lang)) visit(sub);
  };
  visit(lang === 'python' ? file.root : file.sf);
  // Prefer the outer model-input destination when its same-line nested options
  // object also contains the input. Ambiguous siblings can never both contain it.
  found.sort((a, b) => lang === 'python' ? (b.endIndex - b.startIndex) - (a.endIndex - a.startIndex) : (b.end - b.pos) - (a.end - a.pos));
  return found[0] || null;
}

function readonly(parts, reason) {
  return parts.map((p) => ({ ...p, segments: p.segments.map((s) => s.type === 'text' ? { ...s, editable: false, readonlyReason: reason } : s) }));
}

class SourceReader {
  constructor(project, listed) {
    this.project = project;
    this.listed = listed;
    this.js = new JsAnalyzer(project, catalog);
    this.py = null;
    this.fileCache = new Map();
  }

  async file(rel) {
    if (!listedFile(rel, this.listed)) return null;
    if (this.fileCache.has(rel)) return this.fileCache.get(rel);
    let result;
    if (isJsFile(rel)) {
      const file = this.js.ws.file(rel);
      result = file ? { file, lang: languageOf(rel) } : null;
    } else {
      if (!this.py) {
        await require('./python/parse').loadPython();
        const { PyProject } = require('./python/project');
        const { Evaluator } = require('./python/resolve');
        const { SlotReader } = require('./python/shapes');
        const pp = new PyProject(this.project);
        const ev = new Evaluator(pp);
        this.py = { pp, ev, reader: new SlotReader(ev, catalog) };
      }
      const file = this.py.pp.module(rel);
      result = file && !file.error ? { file, lang: 'python' } : null;
    }
    this.fileCache.set(rel, result);
    return result;
  }

  parts(input, info) {
    const { file, lang } = info;
    const slot = { arg: input.slot || 'prompt', role: input.role || 'prompt', shape: SHAPES.has(input.shape) ? input.shape : 'text' };
    if (lang === 'python') {
      const ctx = this.py.ev.rootCtx();
      const av = this.py.ev.expr(input.node, ctx);
      const parts = this.py.reader.byShape(slot, { av, node: input.node, label: slot.arg, ctx }, { ctx });
      const { valToSegments } = require('./python/segments');
      return parts.map((p) => ({ slot: p.slot, role: p.role, segments: valToSegments(p.val) }));
    }
    const ctx = this.js.ev.ctxFor(file);
    const v = this.js.ev.evaluate(input.node, ctx);
    return this.js.shapes.parts({ v, node: input.node, ctx }, slot, slot.arg, {}).map((p) => this.js.part(p));
  }

  fallback(info, line, reason) {
    const { file, lang } = info;
    const lines = file.text.split(/\r\n|\r|\n/);
    const actualLine = Math.min(Math.max(1, safeLine(line)), Math.max(1, lines.length));
    return { slot: 'prompt', role: 'prompt', segments: [{ type: 'dynamic', expr: (lines[actualLine - 1] || '').slice(0, 400), reason }] };
  }
}

function position(node, info, line) {
  if (!node) {
    const actual = Math.min(safeLine(line), Math.max(1, info.file.text.split(/\r\n|\r|\n/).length));
    return { line: actual, column: 1, endLine: actual };
  }
  const { file, lang } = info;
  if (lang === 'python') return { ...file.offsets.lineCol(node.startIndex), endLine: file.offsets.line(node.endIndex) };
  return { ...file.map.position(node.getStart(file.sf)), endLine: file.map.position(node.getEnd()).line };
}

function enclosing(node, info, reader) {
  if (!node) return { kind: 'module', name: '', qualname: '' };
  if (info.lang !== 'python') return enclosingOf(node, info.file);
  let s = reader.py.ev.scope(node);
  while (s && !['function', 'class', 'module'].includes(s.kind)) s = s.parent;
  if (!s || s.kind === 'module') return { kind: 'module', name: '', qualname: '' };
  return { kind: s.kind === 'function' ? s.parent && s.parent.kind === 'class' ? 'method' : 'function' : 'class', name: s.name || '', qualname: s.qualname || s.name || '' };
}

async function materialize(project, values, usePaths, opts) {
  const listed = sourceFiles(project);
  const reader = new SourceReader(project, listed);
  const calls = [];
  const descriptors = [];
  const issues = [];
  const guards = [];
  if (Array.isArray(values) && values.length > MAX_CANDIDATES) issues.push({ file: '', line: 1, kind: 'possible-call',
    message: `Claude returned more than ${MAX_CANDIDATES} prompt candidates. Some findings could not be source-checked; discovery is incomplete.` });
  for (const value of (Array.isArray(values) ? values : []).slice(0, MAX_CANDIDATES)) {
    if (opts.signal) opts.signal.throwIfAborted();
    if (!value || typeof value !== 'object') continue;
    try {
      const raw = usePaths ? value.candidate : value;
      if (!raw || !listedFile(raw.file, listed)) {
        issues.push({ file: '', line: 1, kind: 'possible-call', message: 'Claude suggested a prompt outside the scanned source files. Iris did not read or trust that location.' });
        continue;
      }
      const candidate = metadata(raw, listed);
      const info = await reader.file(candidate.file);
      if (!info) { issues.push({ file: candidate.file, line: candidate.line, kind: 'read-error', message: 'Iris could not read the source of a Claude-discovered prompt.' }); continue; }
      const descriptorOkay = !usePaths || (value.version === 1 && typeof value.sourceChecked === 'boolean');
      const inputValues = value.inputs;
      const inputs = [];
      const capped = (Array.isArray(inputValues) && inputValues.length > MAX_INPUTS) || Boolean(usePaths && value.incomplete);
      if (capped) issues.push({ file: candidate.file, line: candidate.line, kind: 'possible-call',
        message: `This candidate has more than ${MAX_INPUTS} inputs or an incomplete earlier reading. It remains read-only because not all input sources could be checked.` });
      let exact = descriptorOkay && validLine(raw.line) && !capped;
      for (const rawInput of (Array.isArray(inputValues) ? inputValues : []).slice(0, MAX_INPUTS)) {
        const rel = rawInput && (rawInput.file || candidate.file);
        const inputInfo = await reader.file(rel);
        const node = inputInfo && descriptorOkay ? usePaths ? atPath(inputInfo.lang === 'python' ? inputInfo.file.root : inputInfo.file.sf, rawInput, inputInfo.lang)
          : rawInput && validLine(rawInput.line) ? findExpression(inputInfo.file, inputInfo.lang, rawInput) : null : null;
        if (!node) exact = false;
        inputs.push({ file: rel, node, info: inputInfo, role: short(rawInput && rawInput.role, 100) || 'prompt', slot: short(rawInput && rawInput.slot, 300) || 'prompt', shape: SHAPES.has(rawInput && rawInput.shape) ? rawInput.shape : 'text' });
      }
      if (!inputs.length) exact = false;
      const anchor = usePaths ? descriptorOkay ? atPath(info.lang === 'python' ? info.file.root : info.file.sf, value.anchor, info.lang) : null
        : findAnchor(info.file, info.lang, candidate, inputs);
      const linked = Boolean(anchor && exact && inputs.every((i) => i.file === candidate.file && isInputOf(anchor, i.node, info.lang)));
      const parseOkay = info.lang === 'python' ? !info.file.hasError : !info.file.errors.length && info.file.validUtf8 !== false;
      let grounded = linked && parseOkay;
      let reason = !descriptorOkay ? 'This saved discovery descriptor has an unsupported format. Scan again before editing.'
        : !exact ? 'Claude’s source expression could not be located exactly. This possible prompt is read-only.'
        : !linked ? 'The source text was found, but its connection to this model input could not be checked. This possible prompt is read-only.'
          : !parseOkay ? 'The source has a syntax error, so this possible prompt is read-only.' : '';
      let parts = [];
      for (const input of inputs) {
        if (!input.node) continue;
        try { parts.push(...reader.parts(input, input.info)); } catch {
          exact = false;
          reason = 'The source expression was found, but Iris could not finish reading it exactly. This possible prompt is read-only.';
        }
      }
      if (!parts.length) parts = [reader.fallback(info, candidate.line, reason || 'This model input is known only while your app runs.')];
      if (usePaths && !value.sourceChecked) {
        grounded = false;
        reason = 'This discovery did not have a checked model-input source. It remains read-only until a new scan checks it.';
      }
      const editable = grounded && exact && candidate.confidence === 'likely';
      if (!editable) parts = readonly(parts, reason || 'Claude identified this as a possible prompt; its use needs review.');
      const discovery = {
        candidateId: candidate.id, title: candidate.title, summary: candidate.summary,
        confidence: grounded && exact ? candidate.confidence : 'possible', sourceChecked: Boolean(grounded && exact), reason,
        evidence: candidate.evidence, upstreamIds: candidate.upstreamIds,
      };
      const descriptor = {
        version: 1, candidate: { ...candidate, confidence: discovery.confidence }, sourceChecked: discovery.sourceChecked, incomplete: capped || !exact,
        anchor: anchor ? { file: candidate.file, path: nodePath(info.lang === 'python' ? info.file.root : info.file.sf, anchor, info.lang), kind: kind(anchor, info.lang), signature: null } : null,
        inputs: inputs.filter((i) => i.node).map((i) => ({ file: i.file, path: nodePath(i.info.lang === 'python' ? i.info.file.root : i.info.file.sf, i.node, i.info.lang), kind: kind(i.node, i.info.lang), role: i.role, slot: i.slot, shape: i.shape })),
      };
      const declarative = Boolean(anchor && (info.lang === 'python' ? anchor.type === 'dictionary' : ts.isObjectLiteralExpression(anchor)));
      discovery.declarative = declarative;
      const call = {
        file: candidate.file, ...position(anchor, info, candidate.line), language: info.lang,
        api: { id: 'discovery.prompt', provider: 'claude-discovery', kind: declarative ? 'event' : 'sdk', label: 'Claude-discovered model input' },
        model: { value: null }, enclosing: enclosing(anchor, info, reader), name: candidate.title,
        prompt: { parts, status: promptStatus({ parts }) }, verification: { state: 'unchecked' },
        analysis: { discovery, discoveryDescriptor: descriptor },
      };
      calls.push(call);
      descriptors.push(descriptor);
      if (anchor) guards.push({ call, descriptor, anchor, info, previous: usePaths ? value : null });
      if (reason) issues.push({ file: candidate.file, line: call.line, kind: 'possible-call', message: reason });
    } catch (error) {
      if (opts.signal && opts.signal.aborted) opts.signal.throwIfAborted();
      const raw = usePaths ? value.candidate : value;
      const file = raw && listedFile(raw.file, listed);
      issues.push({ file: file || '', line: safeLine(raw && raw.line), kind: 'possible-call',
        message: 'One Claude-discovered prompt could not be source-checked. Other discoveries were still checked.' });
      if (file) {
        const info = await reader.file(file).catch(() => null);
        if (info) {
          const candidate = metadata(raw, listed);
          const reason = 'Iris could not check this proposed source location. This possible prompt is read-only.';
          const parts = [reader.fallback(info, candidate.line, reason)];
          calls.push({ file, line: candidate.line, column: 1, endLine: candidate.line, language: info.lang,
            api: { id: 'discovery.prompt', provider: 'claude-discovery', kind: 'sdk', label: 'Claude-discovered model input' },
            model: { value: null }, enclosing: { kind: 'module', name: '', qualname: '' }, name: candidate.title,
            prompt: { parts, status: promptStatus({ parts }) }, verification: { state: 'unchecked' },
            analysis: { discovery: { candidateId: candidate.id, title: candidate.title, summary: candidate.summary, confidence: 'possible', sourceChecked: false, reason, evidence: candidate.evidence, upstreamIds: candidate.upstreamIds } } });
        }
      }
    }
  }
  // Sibling discoveries can describe different fields of the same model call.
  // Guard them together, masking only source-grounded editable prompt literals,
  // so editing field A does not make field B look like changed destination code.
  const groups = new Map();
  for (const guard of guards) {
    const key = JSON.stringify([guard.call.file, guard.descriptor.anchor.path, guard.descriptor.anchor.kind]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(guard);
  }
  for (const group of groups.values()) {
    const first = group[0];
    const parts = group.filter((g) => g.call.analysis.discovery.sourceChecked && g.call.analysis.discovery.confidence === 'likely')
      .flatMap((g) => g.call.prompt.parts).map((p) => ({ ...p, segments: p.segments.filter((s) => s.type === 'text' && s.editable) }));
    const signature = anchorSignature(first.anchor, first.info, parts);
    for (const guard of group) {
      guard.descriptor.anchor.signature = signature;
      if (!guard.previous || !guard.previous.sourceChecked || guard.previous.anchor && guard.previous.anchor.signature === signature) continue;
      const reason = 'The model-input code changed since discovery. Scan again before editing.';
      const discovery = guard.call.analysis.discovery;
      discovery.sourceChecked = false;
      discovery.confidence = 'possible';
      discovery.reason = reason;
      guard.descriptor.sourceChecked = false;
      guard.descriptor.candidate.confidence = 'possible';
      guard.call.prompt.parts = readonly(guard.call.prompt.parts, reason);
      issues.push({ file: guard.call.file, line: guard.call.line, kind: 'possible-call', message: reason });
    }
  }
  return { calls, issues, descriptors };
}

async function groundDiscoveries(project, candidates, opts = {}) { return materialize(project, candidates, false, opts); }
async function rereadDiscoveries(project, descriptors, opts = {}) { return materialize(project, descriptors, true, opts); }

module.exports = { groundDiscoveries, rereadDiscoveries };
