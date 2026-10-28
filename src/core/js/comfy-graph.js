'use strict';

const { ts } = require('./parse');
const { unwrap, textOf } = require('./resolve');
const scope = require('./scope');
const { propName } = require('./modules');
const { enclosingOf } = require('./naming');

const LABELS = {
  KSampler: 'Generate image', KSamplerAdvanced: 'Generate image', SamplerCustom: 'Generate image',
  SamplerCustomAdvanced: 'Generate image', BasicGuider: 'Guide image generation', CFGGuider: 'Guide image generation',
  VAEDecode: 'Decode image', VAEDecodeTiled: 'Decode image', VAEEncode: 'Encode image',
  SaveImage: 'Save image', PreviewImage: 'Preview image', ConditioningCombine: 'Combine prompts',
  ConditioningConcat: 'Join prompts', ConditioningAverage: 'Blend prompts', FluxGuidance: 'Set image guidance',
};

function property(node, key) {
  return node && ts.isObjectLiteralExpression(node) ? node.properties.find((p) => ts.isPropertyAssignment(p) && propName(p.name) === key) : null;
}

// Symbolic keys support `nodes[`${prefix}p`]` and [`${prefix}p`, 0]. Only
// immutable names are symbolic; repeated function calls / mutable keys are not proof.
function token(node, ctx, ev, depth = 0) {
  if (!node || depth > 8) return null;
  const n = unwrap(node);
  const value = ev.evaluate(n, ctx);
  const known = textOf(value);
  if (known !== null) return known;
  if (value.k === 'num') return value.str;
  if (ts.isIdentifier(n)) {
    const d = scope.lookup(n, n.text);
    if (d && ['const', 'param'].includes(d.kind) && !scope.writesTo(d).length) return `{${ctx.fi.rel}:${d.decl.pos}:${d.name}}`;
  }
  if (ts.isTemplateExpression(n)) {
    let out = n.head.text;
    for (const s of n.templateSpans) {
      const part = token(s.expression, ctx, ev, depth + 1);
      if (part === null) return null;
      out += part + s.literal.text;
    }
    return out;
  }
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = token(n.left, ctx, ev, depth + 1);
    const b = token(n.right, ctx, ev, depth + 1);
    if (a !== null && b !== null) return a + b;
  }
  return null;
}

function address(node, fi, ev) {
  let top = node;
  while (top.parent && unwrap(top.parent) === top) top = top.parent;
  const parent = top.parent;
  const ctx = ev.ctxFor(fi);
  if (parent && ts.isBinaryExpression(parent) && parent.right === top && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const left = unwrap(parent.left);
    if ((!ts.isElementAccessExpression(left) && !ts.isPropertyAccessExpression(left)) || !ts.isIdentifier(unwrap(left.expression))) return null;
    const root = unwrap(left.expression);
    const d = scope.lookup(root, root.text);
    const key = ts.isPropertyAccessExpression(left) ? left.name.text : token(left.argumentExpression, ctx, ev);
    if (!d || key === null) return null;
    return { group: `${fi.rel}:${d.decl.pos}:${enclosingOf(node, fi).qualname}`, key };
  }
  if (parent && ts.isPropertyAssignment(parent) && ts.isObjectLiteralExpression(parent.parent)) {
    const key = ts.isComputedPropertyName(parent.name) ? token(parent.name.expression, ctx, ev) : propName(parent.name);
    if (key !== null) return { group: `${fi.rel}:${parent.parent.pos}`, key };
  }
  return null;
}

class ComfyGraph {
  constructor(ev, files) {
    this.ev = ev;
    this.byNode = new Map();
    this.groups = new Map();
    this.issues = [];
    for (const fi of files) {
      try { this.collect(fi); } catch {
        this.issues.push({ file: fi.rel, line: 1, kind: 'possible-call', message: 'Iris could not finish tracing image workflow links in this file. Its recognized prompts are still listed.' });
      }
    }
    for (const group of this.groups.values()) {
      for (const entry of group.values()) {
        if (!entry) continue;
        for (const link of entry.links) {
          const source = group.get(link.source);
          if (source) source.outputs.push({ target: entry, port: link.port, output: link.output });
        }
      }
    }
  }

  collect(fi) {
    const ctx = this.ev.ctxFor(fi);
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const cls = property(node, 'class_type');
        const input = property(node, 'inputs');
        const type = cls && textOf(this.ev.evaluate(cls.initializer, ctx));
        const inputs = input && unwrap(input.initializer);
        if (type && inputs && ts.isObjectLiteralExpression(inputs)) {
          const at = address(node, fi, this.ev);
          const entry = { node, fi, type, at, inputs, links: [], outputs: [] };
          const inputValue = this.ev.evaluate(inputs, ctx);
          const ports = new Set(inputs.properties.filter(ts.isPropertyAssignment).map((p) => propName(p.name)).filter((p) => p !== null));
          for (const port of ports) {
            // Use the exact object's final member, rather than collecting every
            // syntactic property: later definitions and spreads can replace a link.
            const value = this.ev.getMember(inputValue, port, inputs, ctx);
            if (value.k !== 'arr') continue;
            const a = value.node;
            if (!ts.isArrayLiteralExpression(a) || a.elements.length !== 2) continue;
            const source = token(a.elements[0], value.ctx, this.ev);
            const output = this.ev.evaluate(a.elements[1], value.ctx);
            if (source !== null && output.k === 'num' && Number.isInteger(output.n) && output.n >= 0) entry.links.push({ source, output: output.n, port });
          }
          this.byNode.set(node, entry);
          if (at) {
            if (!this.groups.has(at.group)) this.groups.set(at.group, new Map());
            const group = this.groups.get(at.group);
            // Multiple writes to the same node id are ambiguous; never invent a link.
            group.set(at.key, group.has(at.key) ? null : entry);
          }
          if (!/^CLIPTextEncode(?:SDXL(?:Refiner)?|Flux)?$/.test(type)
            && inputs.properties.some((p) => ts.isPropertyAssignment(p) && /^(?:text|prompt|positive_prompt|negative_prompt|instructions|messages)$/.test(propName(p.name)))) {
            this.issues.push({ file: fi.rel, line: fi.map.position(node.getStart(fi.sf)).line, kind: 'possible-call',
              message: `The ${type} workflow node has a text or prompt input. Iris does not know this node's input schema yet; check this model input.` });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(fi.sf);
  }

  describe(node) {
    const entry = this.byNode.get(node);
    if (!entry) return null;
    const downstream = [];
    const queue = entry.outputs.map((edge) => ({ ...edge, path: [], visited: new Set([entry]) }));
    while (queue.length && downstream.length < 40) {
      const edge = queue.shift();
      const target = edge.target;
      if (edge.visited.has(target) || edge.path.length >= 12) continue;
      const step = { name: LABELS[target.type] || target.type.replace(/([a-z])([A-Z])/g, '$1 $2'), nodeClass: target.type,
        input: edge.port, file: target.fi.rel, line: target.fi.map.position(target.node.getStart(target.fi.sf)).line };
      const path = edge.path.concat([step]);
      downstream.push({ ...step, path });
      const visited = new Set([...edge.visited, target]);
      for (const out of target.outputs) queue.push({ ...out, path, visited });
    }
    const ports = downstream.map((d) => d.input);
    return { kind: 'model-input', nodeClass: entry.type, graph: entry.at && entry.at.group,
      polarity: ports.includes('negative') && !ports.includes('positive') ? 'negative' : ports.includes('positive') && !ports.includes('negative') ? 'positive' : 'unspecified',
      downstream };
  }
}

module.exports = { ComfyGraph, token };
