'use strict';

const { ts } = require('./parse');
const { unwrap, textOf, simpleBody, bindArguments, conditionKey } = require('./resolve');
const scope = require('./scope');

/** Trace model results into prompt expressions, through immutable bindings and
 * simple project helpers. Unknown transformations stop the trace. Call order alone
 * is never treated as a data dependency. All inputs are parser nodes, never run code. */
function traceModelOutputs(analyzer, traces) {
  const ev = analyzer.ev;
  const outputs = new Map();
  for (const t of traces) {
    if (t.site.entry.modelInputs) continue;
    if (!outputs.has(t.anchor)) outputs.set(t.anchor, []);
    outputs.get(t.anchor).push(t.call);
  }

  function follow(node, ctx, possible = false, seen = new Set(), depth = 0) {
    if (!node || depth > 12) return [];
    const n = unwrap(node);
    if (seen.has(n)) return [];
    const next = new Set([...seen, n]);
    const sub = (child, inner = ctx, maybe = possible) => follow(child, inner, maybe, next, depth + 1);
    if (outputs.has(n)) return outputs.get(n).map((c) => ({ file: c.file, line: c.line, column: c.column, certainty: possible ? 'possible' : 'direct' }));
    if (ts.isAwaitExpression(n)) return sub(n.expression);
    if (ts.isIdentifier(n)) {
      const d = scope.lookup(n, n.text);
      if (!d || d.redeclared || d.loop || scope.writesTo(d).length) return [];
      if (d.kind === 'param') {
        const thunk = ctx.env && ctx.env.get(d.decl);
        return thunk && thunk.node && !thunk.missing ? sub(thunk.node, thunk.ctx) : [];
      }
      if (d.init && (!d.path || !d.path.length)) return sub(d.init);
      // Imports can resolve to an expression in a different project file.
      const value = ev.evaluate(n, ctx);
      return value.node && value.node !== n && value.ctx ? sub(value.node, value.ctx) : [];
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) return sub(n.expression);
    if (ts.isTemplateExpression(n)) return n.templateSpans.flatMap((s) => sub(s.expression));
    if (ts.isConditionalExpression(n)) {
      const value = ev.evaluate(n.condition, ctx);
      let truth = value.k === 'bool' ? value.b : value.k === 'num' ? Boolean(value.n) : value.k === 'str' && textOf(value) !== null ? Boolean(textOf(value)) : null;
      const choice = ctx.variantChoices && ctx.variantChoices.get(conditionKey(n.condition, ctx));
      if (truth === null && choice) truth = choice.value;
      return truth === null ? [...sub(n.whenTrue, ctx, true), ...sub(n.whenFalse, ctx, true)] : sub(truth ? n.whenTrue : n.whenFalse);
    }
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(n.operatorToken.kind)) {
      const maybe = possible || n.operatorToken.kind !== ts.SyntaxKind.PlusToken;
      return [...sub(n.left, ctx, maybe), ...sub(n.right, ctx, maybe)];
    }
    if (ts.isArrayLiteralExpression(n)) return n.elements.flatMap((e) => sub(ts.isSpreadElement(e) ? e.expression : e));
    if (ts.isObjectLiteralExpression(n)) return n.properties.flatMap((p) =>
      ts.isPropertyAssignment(p) ? sub(p.initializer) : ts.isShorthandPropertyAssignment(p) ? sub(p.name) : []);
    if (ts.isCallExpression(n)) {
      const callee = unwrap(n.expression);
      const fn = ev.evaluate(callee, ctx);
      if (fn.k === 'fn') {
        const body = simpleBody(fn.node, true);
        if (!body) return [];
        const env = new Map(fn.ctx.env || []);
        bindArguments(env, fn.node, n.arguments, ctx);
        return sub(body, { ...ctx, ...fn.ctx, env, variantChoices: ctx.variantChoices, branchCollector: ctx.branchCollector });
      }
      // These transformations consume their argument text. An unknown service or
      // arbitrary function may return unrelated text, so it gives no proven edge.
      if (fn.k === 'global' && ['String', 'JSON.stringify'].includes(fn.path.join('.'))) return n.arguments.flatMap((a) => sub(a));
      if (ts.isPropertyAccessExpression(callee) && ['trim', 'trimStart', 'trimEnd', 'slice', 'substring', 'replace', 'replaceAll', 'concat', 'join', 'toLowerCase', 'toUpperCase'].includes(callee.name.text)) {
        const receiver = ev.evaluate(callee.expression, ctx);
        if (['str', 'arr'].includes(receiver.k)) return sub(callee.expression);
      }
    }
    return [];
  }

  for (const t of traces) {
    try {
      const ctx = { ...analyzer.wrappers.contextFor(t.site, t.hops), ...(t.result.choiceContext || {}) };
      // Each expanded HTTP wrapper has its own bound body. Do not reuse the last
      // caller's cached body when tracing an earlier caller.
      if (t.site.kind === 'http') t.site._body = analyzer.httpBody(t.site, ctx);
      const refs = [];
      for (const slot of t.site.entry.slots || []) {
        for (const loc of analyzer.locateSlot(t.site, slot, ctx)) {
          if (loc.at) refs.push(...follow(loc.at.node, loc.at.ctx));
        }
      }
      const unique = new Map();
      for (const ref of refs) {
        if (ref.file === t.call.file && ref.line === t.call.line && ref.column === t.call.column) continue;
        const key = `${ref.file}:${ref.line}:${ref.column}`;
        if (!unique.has(key) || ref.certainty === 'direct') unique.set(key, ref);
      }
      if (unique.size) t.call.analysis = { ...(t.call.analysis || {}), upstream: [...unique.values()] };
    } catch {
      analyzer.issues.push({ file: t.call.file, line: t.call.line, kind: 'possible-call',
        message: 'Iris read this prompt but could not finish tracing its model-output dependencies.' });
    }
  }
}

module.exports = { traceModelOutputs };
