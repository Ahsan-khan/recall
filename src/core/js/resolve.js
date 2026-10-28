'use strict';

/**
 * The JS/TS evaluator (SPEC section 5): turns an expression into a value the scanner can read
 * exactly, or into "unknown" with a plain reason. Strings become segments: text (with exact
 * literal source ranges), placeholders (values the code fills in) and dynamic pieces.
 *
 * Values (internal):
 *   { k: 'str', segs }                       a string, as segments
 *   { k: 'num', n, str }                     a number (str = its JS string form)
 *   { k: 'bool', b } | { k: 'null' } | { k: 'undef' } | { k: 'missing' }   (missing = absent property)
 *   { k: 'obj', node, ctx, via? }            an object literal (members read lazily)
 *   { k: 'arr', node, ctx, items? }          an array literal (items when built by push)
 *   { k: 'fn', node, ctx } | { k: 'class', node, ctx } | { k: 'inst', cls, ctx } | { k: 'enum', node, ctx }
 *   { k: 'ns', rel } | { k: 'module', rel }  a module namespace / CommonJS module object
 *   { k: 'pkg', pkg, spec, path }            something imported from a package
 *   { k: 'global', path }                    a global (process, JSON, String, fetch...)
 *   { k: 'param', decl, fn, fi, path, node, ctx, declFi? }   a parameter no caller value is bound to
 *     (node is in fi; declFi, when set, is the file of decl)
 *   { k: 'tagfn', tag, options }             a configured tag (dedent.withOptions, outdent({...}))
 *   { k: 'file', rel, text, ... }            the content of a text file the code reads
 *   { k: 'promise', of }                     what an async function or fs.promises.readFile gives
 *   { k: 'unknown', reason, node, ctx, deps, str? }  a value only known at runtime; str: true when
 *                                            it is certainly a string (String(x), a readFileSync
 *                                            with an encoding...), so + is a concatenation
 */

const path = require('node:path');
const { ts } = require('./parse');
const scope = require('./scope');
const modules = require('./modules');
const strings = require('./strings');
const tagsMod = require('./tags');
const versions = require('./versions');
const R = require('./reasons');

// SPEC 5: names are followed at most 12 steps deep. Expression nesting is separate, with a limit
// that only keeps a pathological file from exhausting the stack.
const MAX_DEPTH = 12;
const MAX_NEST = 400;

const TRIM_METHODS = { trim: 'both', trimStart: 'start', trimLeft: 'start', trimEnd: 'end', trimRight: 'end' };
// Methods whose result is always a string (when the call does not throw), whatever the receiver.
const STRING_METHODS = new Set(['toString', 'toUpperCase', 'toLowerCase', 'toLocaleUpperCase', 'toLocaleLowerCase', 'toFixed',
  'toPrecision', 'toExponential', 'padStart', 'padEnd', 'repeat', 'normalize', 'replace', 'replaceAll', 'substring', 'charAt']);
const ARRAY_MUTATORS = new Set(['push', 'unshift', 'splice', 'pop', 'shift', 'reverse', 'sort', 'fill', 'copyWithin']);
const PURE_CALLS = new Set(['console.log', 'console.info', 'console.debug', 'console.warn', 'console.error', 'console.dir',
  'console.table', 'JSON.stringify', 'Array.isArray', 'Object.keys', 'Object.values', 'Object.entries', 'String', 'Number', 'Boolean']);
const COMMON_TAG_NAMES = new Set(['stripIndent', 'stripIndents', 'oneLine', 'oneLineTrim', 'html', 'codeBlock', 'source']);
const FETCH_PACKAGES = new Set(['node-fetch', 'cross-fetch', 'isomorphic-fetch', 'undici']);

/**
 * Strips parentheses, `as`, `satisfies`, type assertions and non-null assertions.
 * @param {import('typescript').Node} node
 * @returns {import('typescript').Node}
 */
function unwrap(node) {
  let n = node;
  for (;;) {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n)
      || (ts.isSatisfiesExpression && ts.isSatisfiesExpression(n)) || ts.isPartiallyEmittedExpression(n)) {
      n = n.expression;
      continue;
    }
    return n;
  }
}

/** @param {string} reason @param {object} node @param {object} ctx @param {Array} [deps] */
const unknown = (reason, node, ctx, deps) => ({ k: 'unknown', reason, node, ctx, deps: deps || [] });
/** An unknown value that is certainly a string. @param {string} reason @param {object} node @param {object} ctx @param {Array} [deps] */
const unknownString = (reason, node, ctx, deps) => ({ ...unknown(reason, node, ctx, deps), str: true });
const str = (segs) => ({ k: 'str', segs });

/**
 * True for values that are strings at runtime whose text is known (a template, a literal, a
 * text file...).
 * @param {object} v
 * @returns {boolean}
 */
function isStringValue(v) {
  return v.k === 'str' || v.k === 'file';
}

/**
 * True for values that are certainly strings at runtime, text known or not.
 * @param {object} v
 * @returns {boolean}
 */
function isStringish(v) {
  return isStringValue(v) || (v.k === 'unknown' && v.str === true);
}

/**
 * True when a function is declared async.
 * @param {import('typescript').Node} fn
 * @returns {boolean}
 */
function isAsyncFunction(fn) {
  return (ts.canHaveModifiers(fn) ? ts.getModifiers(fn) || [] : []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
}

/**
 * What awaiting a value gives: a promise's settled value (nested promises flattened), or the
 * value itself.
 * @param {object} v
 * @returns {object}
 */
function settled(v) {
  let cur = v;
  while (cur && cur.k === 'promise') cur = cur.of;
  return cur;
}

class Evaluator {
  /**
   * @param {object} an  shared analyzer state: { ws, versionCache: Map }
   */
  constructor(an) {
    this.an = an;
    this.ws = an.ws;
  }

  /**
   * The starting context for evaluating code in a file.
   * @param {object} fi
   * @returns {object}
   */
  ctxFor(fi) {
    return { fi, env: null, depth: 0, nest: 0, stack: [] };
  }

  /**
   * A child context for a sub-expression (one level of nesting), optionally in another file or
   * env. Nesting has only a safety limit (MAX_NEST); SPEC's depth limit counts names (hop()).
   * @param {object} ctx
   * @param {object} [over]
   * @returns {object}
   */
  deeper(ctx, over = {}) {
    return { ...ctx, ...over, nest: (ctx.nest || 0) + 1 };
  }

  /**
   * A child context for following a name to its value (a binding, an import, a helper call):
   * one step of SPEC 5's resolution depth (MAX_DEPTH).
   * @param {object} ctx
   * @param {object} [over]
   * @returns {object}
   */
  hop(ctx, over = {}) {
    return { ...ctx, ...over, depth: (ctx.depth || 0) + 1, nest: (ctx.nest || 0) + 1 };
  }

  // -------------------------------------------------------------------------------------------
  // Expressions

  /**
   * Evaluates an expression.
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}  a value
   */
  evaluate(node, ctx) {
    if (!node) return { k: 'undef' };
    if ((ctx.depth || 0) > MAX_DEPTH || (ctx.nest || 0) > MAX_NEST) return unknown(R.depth, node, ctx);
    const n = unwrap(node);
    switch (n.kind) {
      case ts.SyntaxKind.StringLiteral: return this.stringLiteral(n, ctx);
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      case ts.SyntaxKind.TemplateExpression: return this.template(n, ctx);
      case ts.SyntaxKind.TaggedTemplateExpression: return this.tagged(n, ctx);
      case ts.SyntaxKind.NumericLiteral: { const v = Number(n.text); return { k: 'num', n: v, str: String(v) }; }
      case ts.SyntaxKind.BigIntLiteral: { const s = n.text.replace(/n$/, ''); return { k: 'num', n: NaN, str: BigInt(s).toString() }; }
      case ts.SyntaxKind.TrueKeyword: return { k: 'bool', b: true };
      case ts.SyntaxKind.FalseKeyword: return { k: 'bool', b: false };
      case ts.SyntaxKind.NullKeyword: return { k: 'null' };
      case ts.SyntaxKind.Identifier: return this.identifier(n, ctx);
      case ts.SyntaxKind.PropertyAccessExpression:
      case ts.SyntaxKind.ElementAccessExpression: return this.member(n, ctx);
      case ts.SyntaxKind.BinaryExpression: return this.binary(n, ctx);
      case ts.SyntaxKind.ConditionalExpression: return this.conditional(n, ctx);
      case ts.SyntaxKind.CallExpression: return this.call(n, ctx);
      case ts.SyntaxKind.NewExpression: return this.construct(n, ctx);
      case ts.SyntaxKind.AwaitExpression: return settled(this.evaluate(n.expression, this.deeper(ctx)));
      case ts.SyntaxKind.ObjectLiteralExpression: return { k: 'obj', node: n, ctx };
      case ts.SyntaxKind.ArrayLiteralExpression: return { k: 'arr', node: n, ctx };
      case ts.SyntaxKind.ArrowFunction:
      case ts.SyntaxKind.FunctionExpression: return { k: 'fn', node: n, ctx };
      case ts.SyntaxKind.ClassExpression: return { k: 'class', node: n, ctx };
      case ts.SyntaxKind.ThisKeyword: return this.thisValue(n, ctx);
      case ts.SyntaxKind.VoidExpression: return { k: 'undef' };
      case ts.SyntaxKind.PrefixUnaryExpression: return this.prefix(n, ctx);
      case ts.SyntaxKind.MetaProperty: return n.keywordToken === ts.SyntaxKind.ImportKeyword ? { k: 'meta', fi: ctx.fi } : unknown(R.runtime, n, ctx);
      case ts.SyntaxKind.RegularExpressionLiteral: return unknown(R.regex, n, ctx);
      case ts.SyntaxKind.JsxElement:
      case ts.SyntaxKind.JsxSelfClosingElement:
      case ts.SyntaxKind.JsxFragment: return unknown(R.jsx, n, ctx);
      default: return unknown(R.runtime, n, ctx);
    }
  }

  /**
   * -x, +x, !x on known values.
   * @param {import('typescript').PrefixUnaryExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  prefix(n, ctx) {
    const v = this.evaluate(n.operand, this.deeper(ctx));
    if (n.operator === ts.SyntaxKind.MinusToken && v.k === 'num' && !Number.isNaN(v.n)) return { k: 'num', n: -v.n, str: String(-v.n) };
    if (n.operator === ts.SyntaxKind.PlusToken && v.k === 'num' && !Number.isNaN(v.n)) return v;
    if (n.operator === ts.SyntaxKind.ExclamationToken) {
      const t = truthiness(v);
      if (t !== null) return { k: 'bool', b: !t };
    }
    return unknown(R.runtime, n, ctx, depsOf(v));
  }

  // -------------------------------------------------------------------------------------------
  // Literals

  /**
   * A '...' or "..." literal as one text segment (read-only in JSX attributes and with legacy octal).
   * @param {import('typescript').StringLiteral} n
   * @param {object} ctx
   * @returns {object}
   */
  stringLiteral(n, ctx) {
    const fi = ctx.fi;
    const range = strings.tokenContentRange(n, fi.sf);
    const content = fi.text.slice(range.start, range.end);
    if (n.parent && ts.isJsxAttribute(n.parent)) {
      if (content.includes('&')) return unknown('uses HTML entities in a JSX attribute', n, ctx);
      return str([this.textSeg(fi, n, content, null, 'a JSX attribute, which has its own escaping')]);
    }
    const d = strings.decodeStringContent(content);
    if (d.error) return unknown(`a string with ${d.error}`, n, ctx);
    const lit = { cs: range.start, ce: range.end, quote: range.quote, kind: 'string', js: { base: 'string', chunk: 'whole', steps: [] }, transforms: [] };
    const reason = d.legacyOctal ? 'uses an old octal escape (like \\101) that strict code rejects' : null;
    return str([this.textSeg(fi, n, d.value, lit, reason, d.map)]);
  }

  /**
   * Makes a text segment for a literal token.
   * @param {object} fi
   * @param {import('typescript').Node} token
   * @param {string} value
   * @param {object|null} lit
   * @param {string|null} readonlyReason
   * @param {number[]} [map]  value → content offsets, for splitting
   * @returns {object}
   */
  textSeg(fi, token, value, lit, readonlyReason, map) {
    let reason = readonlyReason || null;
    if (!reason && !fi.validUtf8) reason = "the file isn't valid UTF-8";
    if (!reason && fi.errors.length) reason = `the file has a syntax error near line ${fi.map.position(fi.errors[0].start).line}`;
    return {
      type: 'text', value, fi, start: token.getStart(fi.sf), end: token.getEnd(),
      lit: reason ? (lit ? { ...lit, readonly: true } : null) : lit,
      editable: !reason && Boolean(lit), readonlyReason: reason || (lit ? undefined : 'not a string literal'),
      map: map || null,
    };
  }

  /**
   * A template chunk token (head, middle, tail or a whole no-substitution template) as text.
   * @param {object} fi
   * @param {import('typescript').Node} token
   * @param {'cooked'|'raw'} base
   * @param {string[]} transforms
   * @returns {object}  a text segment, or { invalid } when the cooked value is undefined
   */
  chunkSeg(fi, token, base, transforms = []) {
    const range = strings.tokenContentRange(token, fi.sf);
    const content = fi.text.slice(range.start, range.end);
    const d = base === 'raw' ? strings.decodeTemplateRaw(content) : strings.decodeTemplateCooked(content);
    if (d.invalid) return { invalid: d.invalid };
    const lit = { cs: range.start, ce: range.end, quote: '`', kind: 'template-chunk', js: { base, chunk: range.chunk, steps: [] }, transforms };
    return this.textSeg(fi, token, d.value, lit, null, d.map);
  }

  /**
   * An untagged template literal: chunks as text, each ${expr} evaluated (inlined when it is
   * known text, else a placeholder).
   * @param {import('typescript').Node} n
   * @param {object} ctx
   * @returns {object}
   */
  template(n, ctx) {
    const fi = ctx.fi;
    if (ts.isNoSubstitutionTemplateLiteral(n)) {
      const seg = this.chunkSeg(fi, n, 'cooked');
      return seg.invalid ? unknown(`a template with ${seg.invalid}`, n, ctx) : str([seg]);
    }
    const segs = [];
    const head = this.chunkSeg(fi, n.head, 'cooked');
    if (head.invalid) return unknown(`a template with ${head.invalid}`, n, ctx);
    segs.push(head);
    for (const span of n.templateSpans) {
      segs.push(...this.substitution(span.expression, ctx));
      const lit = this.chunkSeg(fi, span.literal, 'cooked');
      if (lit.invalid) return unknown(`a template with ${lit.invalid}`, n, ctx);
      segs.push(lit);
    }
    return str(segs);
  }

  /**
   * One ${expr} of an untagged template. SPEC 5: every ${expr} is a placeholder, with the
   * expression text kept exactly. The one exception: an expression rooted at a parameter that a
   * wrapper or helper expansion has bound to a caller's value is evaluated, so the caller's text
   * appears in the expanded prompt.
   * @param {import('typescript').Expression} expr
   * @param {object} ctx
   * @returns {object[]}
   */
  substitution(expr, ctx) {
    if (ctx.branchCollector) {
      const resolved = this.evaluate(expr, this.deeper(ctx));
      if (resolved.k === 'str' || resolved.k === 'file') return this.toSegments(resolved, expr, ctx, 'concat');
    }
    const root = rootIdentifier(expr);
    const d = root ? scope.lookup(root, root.text) : null;
    if (d && d.kind === 'param') {
      const v = this.evaluate(expr, this.deeper(ctx));
      // the caller's value itself (p, p.name): shown as the caller gave it; an expression the
      // helper writes around it (p.trim(), p.slice(0, 10)) is a placeholder as written here
      if (ctx.env && ctx.env.get(d.decl)) return this.toSegments(v, expr, ctx, isPlainPath(expr) ? 'bound' : 'template');
      return [this.placeholder(expr, ctx, 'template', depsOf(v))];
    }
    // SPEC: every ${expr} is a placeholder. When its text is known it is kept on the segment, so a
    // framework template can tell how the joined text reads (shapes.js wholeTemplateProblem).
    const ph = this.placeholder(expr, ctx, 'template', []);
    const v = this.evaluate(expr, this.deeper(ctx));
    const known = v.k === 'num' ? v.str : v.k === 'bool' ? String(v.b) : textOf(v);
    return [known === null ? ph : { ...ph, known }];
  }

  /**
   * A placeholder segment for an expression in the current file.
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @param {string} origin
   * @param {Array} deps
   * @returns {object}
   */
  placeholder(node, ctx, origin, deps) {
    const fi = ctx.fi;
    return { type: 'placeholder', expr: node.getText(fi.sf), origin, fi, start: node.getStart(fi.sf), end: node.getEnd(), deps: deps || [] };
  }

  // -------------------------------------------------------------------------------------------
  // Values → segments

  /**
   * The segments a value contributes to a string.
   * - Known text, numbers, booleans: text (only string literals are editable).
   * - A function parameter: a placeholder ('param', or 'template' inside a ${}).
   * - Anything else: a placeholder inside a template (SPEC: every ${expr} is one), a dynamic
   *   piece in a slot or a concatenation. Its expr is the place the value stopped being
   *   readable: a const's initializer when the value came through one, else the expression.
   * @param {object} v
   * @param {import('typescript').Node} node  the expression it came from
   * @param {object} ctx
   * @param {'template'|'concat'|'top'} origin
   * @returns {object[]}
   */
  toSegments(v, node, ctx, origin) {
    const fi = ctx.fi;
    const where = { fi, start: node.getStart(fi.sf), end: node.getEnd() };
    const literalText = (text, why) => ({ type: 'text', value: text, ...where, lit: null, editable: false, readonlyReason: why });
    switch (v.k) {
      case 'str': return v.segs;
      case 'file': return [this.fileSeg(v)];
      case 'num': return [literalText(v.str, 'a number in the code, not text')];
      case 'bool': return [literalText(String(v.b), 'a true/false value in the code, not text')];
      case 'null': return [literalText('null', 'a null value turned into text')];
      case 'undef':
      case 'missing': return [literalText('undefined', 'a missing value turned into text')];
      case 'param': {
        const deps = [{ decl: v.decl, fn: v.fn, fi: v.declFi || v.fi }];
        const pnode = v.node || node;
        const pfi = v.node ? v.fi : fi;
        return [{ type: 'placeholder', expr: pnode.getText(pfi.sf), origin: origin === 'template' || origin === 'bound' ? 'template' : 'param',
          fi: pfi, start: pnode.getStart(pfi.sf), end: pnode.getEnd(), deps }];
      }
      case 'arr': {
        const comma = { k: 'str', segs: [literalText(',', 'the comma JavaScript puts between list items')] };
        const joined = this.joinArray(v, comma, node, ctx);
        if (joined.k === 'str') return joined.segs;
        break;
      }
      default: break;
    }
    // the expression shown is where reading stopped: a const's initializer, or the innermost
    // expression the unknown value was made at, else the expression the value came from
    const own = v.k === 'unknown' && v.node && v.ctx && v.ctx.fi && v.ctx.fi.sf === v.node.getSourceFile() ? { node: v.node, fi: v.ctx.fi } : null;
    const origin2 = v.exprNode && v.exprCtx ? { node: v.exprNode, fi: v.exprCtx.fi } : own || { node, fi };
    const src = { fi: origin2.fi, start: origin2.node.getStart(origin2.fi.sf), end: origin2.node.getEnd() };
    const expr = origin2.node.getText(origin2.fi.sf);
    // SPEC 5: every ${expr} written in a template is a placeholder. A parameter filled in from a
    // caller (origin 'bound') shows the caller's value: a name or property path it cannot read
    // further stays a placeholder, a function call's result or a conditional is dynamic.
    if (origin === 'template' || (origin === 'bound' && isPlainPath(origin2.node))) {
      return [{ type: 'placeholder', expr, origin: 'template', ...src, deps: depsOf(v) }];
    }
    const remote = v.k === 'pkgCall' && typeof this.an.remoteReason === 'function' ? this.an.remoteReason(v) : null;
    const reason = remote || v.reason || (v.k === 'obj' || v.k === 'json' || v.k === 'inst' || v.k === 'pkgInst' ? R.object
      : v.k === 'fn' || v.k === 'class' || v.k === 'tagfn' ? R.fn : v.k === 'env' ? R.env : v.k === 'pkg' ? R.pkg
        : v.k === 'promise' ? R.promise : R.notText);
    return [{ type: 'dynamic', expr, reason, ...src, deps: depsOf(v) }];
  }

  /**
   * A text segment for the whole content of a text file the code reads.
   * @param {object} v  a file value
   * @returns {object}
   */
  fileSeg(v) {
    let reason = null;
    if (!v.validUtf8) reason = "the file isn't valid UTF-8";
    else if (v.bom) reason = 'the file starts with a byte-order mark, which your code reads too';
    return {
      type: 'text', value: v.value, file: v.rel, fileInfo: v, fi: null, start: 0, end: v.size,
      lit: reason ? null : { kind: 'file' }, editable: !reason, readonlyReason: reason || undefined, map: null,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Identifiers and bindings

  /**
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {object}
   */
  identifier(id, ctx) {
    const sibling = this.enumSibling(id, ctx);
    if (sibling) return sibling;
    const d = scope.lookup(id, id.text);
    if (!d) return this.globalValue(id, ctx);
    return this.binding(d, id, ctx);
  }

  /**
   * Values of unbound (global) names.
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {object}
   */
  globalValue(id, ctx) {
    const name = id.text;
    if (name === 'undefined') return { k: 'undef' };
    if (name === 'NaN') return { k: 'num', n: NaN, str: 'NaN' };
    if (name === 'Infinity') return { k: 'num', n: Infinity, str: 'Infinity' };
    if (name === '__dirname') return { k: 'dirname', fi: ctx.fi };
    if (name === '__filename') return { k: 'filename', fi: ctx.fi };
    // a CommonJS file's own exports object (module.exports / exports), read back in the same file
    if ((name === 'exports' || name === 'module') && !scope.isModuleFile(id)) {
      return name === 'exports' ? { k: 'module', rel: ctx.fi.rel, readAt: id, viaExports: true } : { k: 'cjsModule', rel: ctx.fi.rel, readAt: id };
    }
    if (['process', 'JSON', 'String', 'Object', 'Array', 'fetch', 'globalThis', 'window', 'self', 'Bun', 'Deno', 'console',
      'require', 'module', 'exports', 'URL', 'Number', 'Boolean', 'Math', 'Date', 'Promise', 'Symbol', 'Buffer'].includes(name)) {
      return { k: 'global', path: [name] };
    }
    return unknown(R.global, id, ctx);
  }

  /**
   * The value a declaration gives at a use.
   * @param {object} d   from scope.lookup
   * @param {import('typescript').Identifier} id  the use
   * @param {object} ctx
   * @returns {object}
   */
  binding(d, id, ctx) {
    const key = `b:${ctx.fi.rel}:${d.decl.pos}:${d.name}`;
    if (ctx.stack.includes(key)) return unknown(R.cycle, id, ctx);
    if ((ctx.depth || 0) >= MAX_DEPTH) return unknown(R.depth, id, ctx);
    const inner = this.hop(ctx, { stack: ctx.stack.concat([key]) });
    // `declare const x: T` and other ambient declarations hold no value in the code
    if (d.kind !== 'param' && d.kind !== 'import' && isAmbient(d.decl)) return unknown(R.declared, id, ctx);
    switch (d.kind) {
      case 'param': return this.paramValue(d, id, inner);
      case 'const':
      case 'let':
      case 'var': return this.variableValue(d, id, inner);
      case 'function': return { k: 'fn', node: d.decl, ctx };
      case 'class': return { k: 'class', node: d.decl, ctx };
      case 'enum': return { k: 'enum', node: d.decl, decls: d.decls || [d.decl], ctx };
      case 'import': return this.importValue(d, inner);
      case 'catch': return unknown(R.error, id, ctx);
      default: return unknown(R.runtime, id, ctx);
    }
  }

  /**
   * A function parameter: the caller's value when one is bound (wrappers and helpers), else a
   * placeholder value. Parameters that are reassigned follow the straight-line rule.
   * @param {object} d
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {object}
   */
  paramValue(d, id, ctx) {
    const writes = scope.writesTo(d);
    if (writes.length) return this.straightLine(d, id, ctx, () => this.paramInitial(d, id, ctx));
    return this.paramInitial(d, id, ctx);
  }

  /**
   * The value a parameter starts with.
   * @param {object} d
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {object}
   */
  paramInitial(d, id, ctx) {
    const param = d.decl;
    if (param.dotDotDotToken) return unknown(R.spreadArgs, id, ctx);
    const thunk = ctx.env && ctx.env.get(param);
    if (!thunk) return { k: 'param', decl: d, fn: d.fn, fi: ctx.fi, path: d.path, node: id, ctx };
    let v = thunk.missing ? { k: 'undef' } : thunk.value || this.evaluate(thunk.node, this.deeper(thunk.ctx, ctx.branchCollector
      ? { branchCollector: ctx.branchCollector, variantChoices: ctx.variantChoices, variantScope: ctx.variantScope } : {}));
    if ((v.k === 'undef' || v.k === 'missing') && param.initializer) v = this.evaluate(param.initializer, this.deeper(ctx));
    return this.tiedToParam(this.applyPath(v, d.path, id, ctx), d, id, ctx);
  }

  /**
   * The caller's object or array as the function sees it: the function may change it through
   * the parameter (`o.prompt = ...`, `msgs.push(...)`, `Object.assign(o, ...)`), so those
   * changes are checked like changes made through a const that holds it.
   * @param {object} v  the value bound to the parameter
   * @param {object} d  the parameter binding
   * @param {import('typescript').Identifier} id  the use
   * @param {object} ctx
   * @returns {object}
   */
  tiedToParam(v, d, id, ctx) {
    if (v.k === 'arr') return this.arrayWithPushes(v, d, id, ctx);
    if (v.k === 'obj' || v.k === 'inst') return { ...v, paramVias: [...(v.paramVias || []), d] };
    return v;
  }

  /**
   * Follows a destructuring path ({ a: { b } } = v) with default values.
   * @param {object} v
   * @param {Array<object>} steps
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}
   */
  applyPath(v, steps, node, ctx) {
    let cur = v;
    for (const step of steps || []) {
      if (step.rest || step.computed) return unknown(R.computedKey, node, ctx, depsOf(cur));
      if (cur.k === 'param') { cur = { ...cur, path: cur.path.concat([step]), node }; continue; }
      cur = step.key !== undefined ? this.getMember(cur, step.key, node, ctx) : this.getMember(cur, String(step.index), node, ctx);
      if ((cur.k === 'undef' || cur.k === 'missing') && step.defaultValue) cur = this.evaluate(step.defaultValue, this.deeper(ctx));
    }
    return cur;
  }

  /**
   * A const / let / var: its initializer, or the straight-line rule when it is written again.
   * @param {object} d
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {object}
   */
  variableValue(d, id, ctx) {
    if (d.loop) return unknown(R.loop, id, ctx);
    if (d.redeclared) return unknown(R.reassigned, id, ctx);
    if (d.kind === 'var') {
      const timing = varTiming(d, id);
      if (timing) return unknown(timing, id, ctx);
    }
    const writes = scope.writesTo(d);
    const initial = () => {
      if (!d.init) return { k: 'undef' };
      const base = this.evaluate(d.init, this.deeper(ctx));
      const withPath = this.applyPath(base, d.path, id, ctx);
      if (withPath.k === 'arr' && !d.path.length) return this.arrayWithPushes(withPath, d, id, ctx);
      if ((withPath.k === 'obj' || withPath.k === 'inst') && !d.path.length) return { ...withPath, via: d };
      // a const followed to an initializer it cannot read: the initializer is the expr to show
      if ((withPath.k === 'unknown' || withPath.k === 'pkgCall') && !withPath.exprNode) return { ...withPath, exprNode: d.init, exprCtx: ctx };
      return withPath;
    };
    if (writes.length) return this.straightLine(d, id, ctx, initial);
    return initial();
  }

  /**
   * `require('m')` (the module object) and `import('m')` (a promise of the namespace) with a
   * literal specifier; null for any other call.
   * @param {import('typescript').CallExpression} n
   * @param {object} ctx
   * @returns {object|null}
   */
  moduleLoad(n, ctx) {
    if (n.arguments.length !== 1 || !ts.isStringLiteralLike(n.arguments[0])) return null;
    const isRequire = ts.isIdentifier(n.expression) && (this.isRequireName(n.expression, ctx));
    const isImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
    if (!isRequire && !isImport) return null;
    const v = this.importValue({ module: n.arguments[0].text, imported: isImport ? '*' : '=', attrs: {}, nameNode: n }, ctx);
    return isImport ? { k: 'promise', of: v } : v;
  }

  /**
   * True when an identifier is Node's require: the global one, or a local made by
   * `createRequire(import.meta.url)` (or `createRequire(__filename)`) from node:module, which
   * resolves paths from this same file.
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {boolean}
   */
  isRequireName(id, ctx) {
    const d = scope.lookup(id, id.text);
    if (!d) return id.text === 'require';
    if (d.kind !== 'const' || !d.init || d.path.length || scope.writesTo(d).length) return false;
    const init = unwrap(d.init);
    if (!ts.isCallExpression(init) || init.arguments.length !== 1) return false;
    const fv = this.evaluate(init.expression, this.deeper(ctx));
    if (fv.k !== 'pkg' || fv.pkg.replace(/^node:/, '') !== 'module' || fv.path.join('.') !== 'createRequire') return false;
    const a = unwrap(init.arguments[0]);
    const here = (ts.isPropertyAccessExpression(a) && a.name.text === 'url' && ts.isMetaProperty(unwrap(a.expression)))
      || (ts.isIdentifier(a) && a.text === '__filename' && !scope.lookup(a, '__filename'));
    return here;
  }

  /**
   * SPEC's straight-line rule for a binding that is written after its declaration: every write
   * must be `x = e` or `x += e` as a statement of the declaring block, all before the use (or,
   * for a use inside a function, all before that function). Anything else is dynamic.
   * @param {object} d
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @param {() => object} initial
   * @returns {object}
   */
  straightLine(d, id, ctx, initial) {
    const writes = scope.writesTo(d);
    const block = declaringBlock(d);
    if (!block) return unknown(R.reassigned, id, ctx);
    const use = scope.statementIn(block, id);
    if (!use) return unknown(R.reassigned, id, ctx);
    const steps = [];
    for (const w of writes) {
      const st = w.node.parent;
      const ok = ts.isBinaryExpression(w.node) && unwrap(w.node.left) === w.id && st && ts.isExpressionStatement(st)
        && st.parent === block && (w.op === '=' || w.op === '+=');
      if (!ok) return unknown(R.reassigned, id, ctx);
      steps.push({ st, op: w.op, right: w.node.right });
    }
    // SPEC 5: a single assignment after a bare declaration, then straight-line +=. Writing a new
    // value over an initial one (or over a parameter) is "assigned in more than one place".
    const sets = steps.filter((s) => s.op === '=');
    const hasInitial = d.kind === 'param' || Boolean(d.init);
    if (sets.length > (hasInitial ? 0 : 1)) return unknown(R.reassigned, id, ctx);
    if (sets.length === 1 && steps[0] !== sets[0]) return unknown(R.reassigned, id, ctx);
    const inClosure = crossesFunction(id, block);
    const before = steps.filter((s) => s.st.pos < use.pos);
    const after = steps.filter((s) => s.st.pos > use.pos);
    if (steps.some((s) => s.st === use)) return unknown(R.reassigned, id, ctx);
    if (after.length && (inClosure || loopAround(block, d))) return unknown(R.reassigned, id, ctx);
    let v = initial();
    for (const s of before) {
      const right = this.evaluate(s.right, this.deeper(ctx));
      if (s.op === '=') { v = right; continue; }
      v = this.plusValues(v, right, s.right, s.right, ctx, s.right);
    }
    return v;
  }

  // -------------------------------------------------------------------------------------------
  // Imports and exports

  /**
   * The value an import binding gives.
   * @param {{module: string, imported: string, attrs?: object, nameNode?: object}} d
   * @param {object} ctx
   * @returns {object}
   */
  importValue(d, ctx) {
    const node = d.nameNode || null;
    if (!d.module) return unknown(R.importMissing, node, ctx);
    const target = modules.resolveModule(this.ws, ctx.fi.rel, d.module);
    if (target.kind === 'package') {
      const sub = d.module.slice(target.name.length).replace(/^\//, '');
      const p = d.imported === 'default' || d.imported === '=' || d.imported === '*' ? [] : [d.imported];
      return { k: 'pkg', pkg: target.name, spec: d.module, sub, path: p, importKind: d.imported };
    }
    if (target.kind === 'missing') return unknown(target.outside ? R.importOutside : R.importMissing, node, ctx);
    const isText = /(^|&)raw(=|&|$)/.test(target.query) || (d.attrs && d.attrs.type === 'text');
    if (isText) return this.readFileValue(target.rel, node, ctx);
    if (/\.json$/i.test(target.rel) || (d.attrs && d.attrs.type === 'json')) return this.jsonValue(target.rel, d.imported, node, ctx);
    if (target.query) return unknown(`imported with "?${target.query}", which a bundler handles`, node, ctx);
    if (d.imported === '*') return { k: 'ns', rel: target.rel };
    if (d.imported === '=') return this.cjsValue(target.rel, ctx) || { k: 'module', rel: target.rel };
    return this.exportValue(target.rel, d.imported, node, ctx);
  }

  /**
   * The value of an export of a project file.
   * @param {string} rel
   * @param {string} name  'default' or an export name
   * @param {object} node  for reporting
   * @param {object} ctx
   * @param {Set<string>} [seen]
   * @returns {object}
   */
  exportValue(rel, name, node, ctx, seen = new Set()) {
    const key = `${rel}\0${name}`;
    if (seen.has(key)) return unknown(R.cycle, node, ctx);
    seen.add(key);
    const fi = this.ws.file(rel);
    if (!fi) return unknown(R.importMissing, node, ctx);
    const table = modules.exportsOf(fi);
    const fctx = this.deeper(ctx, { fi, env: null });
    if (name === 'default') {
      if (table.default) return this.exportEntry(fi, table.default, node, fctx, seen);
      if (!table.esm && (table.cjs.any || table.cjs.replaced)) return this.cjsValue(rel, ctx) || { k: 'module', rel };
      return unknown(R.notExported, node, ctx);
    }
    if (table.named.has(name)) return this.exportEntry(fi, table.named.get(name), node, fctx, seen);
    if (table.cjs.replaced || table.cjs.members.has(name) || table.cjs.dynamic.has(name) || table.cjs.dynamicAll) {
      return this.getMember({ k: 'module', rel }, name, node, ctx);
    }
    for (const spec of table.stars) {
      const t = modules.resolveModule(this.ws, rel, spec);
      if (t.kind !== 'file') continue;
      const v = this.exportValue(t.rel, name, node, fctx, seen);
      if (!(v.k === 'unknown' && v.reason === R.notExported)) return v;
    }
    return unknown(R.notExported, node, ctx);
  }

  /**
   * @param {object} fi
   * @param {object} entry  from modules.exportsOf
   * @param {object} node
   * @param {object} ctx  a context in fi
   * @param {Set<string>} seen
   * @returns {object}
   */
  exportEntry(fi, entry, node, ctx, seen) {
    if (entry.kind === 'local') {
      const d = scope.declarationsOf(fi.sf).get(entry.local);
      if (!d) return unknown(R.notExported, node, ctx);
      return this.binding(d, d.nameNode || d.decl, ctx);
    }
    if (entry.kind === 'decl') {
      if (ts.isClassDeclaration(entry.decl)) return { k: 'class', node: entry.decl, ctx };
      return { k: 'fn', node: entry.decl, ctx };
    }
    if (entry.kind === 'expr') return this.exportedObject(this.evaluate(entry.node, ctx), fi, 'default');
    if (entry.kind === 'reexport' || entry.kind === 'namespace') {
      if (!entry.module) return unknown(R.notExported, node, ctx);
      const t = modules.resolveModule(this.ws, fi.rel, entry.module);
      if (t.kind === 'package') return { k: 'pkg', pkg: t.name, spec: entry.module, sub: '', path: entry.kind === 'namespace' || entry.name === 'default' ? [] : [entry.name] };
      if (t.kind !== 'file') return unknown(R.importMissing, node, ctx);
      if (entry.kind === 'namespace') return { k: 'ns', rel: t.rel };
      return this.exportValue(t.rel, entry.name, node, ctx, seen);
    }
    return unknown(R.notExported, node, ctx);
  }

  /**
   * A member of a CommonJS module object (module.exports = {...} or exports.x = ...).
   * @param {string} rel
   * @param {string} name
   * @param {object} node
   * @param {object} ctx
   * @returns {object}
   */
  moduleMember(rel, name, node, ctx, self) {
    const fi = this.ws.file(rel);
    if (!fi) return unknown(R.importMissing, node, ctx);
    const table = modules.exportsOf(fi);
    const fctx = this.deeper(ctx, { fi, env: null });
    if (table.cjs.dynamicAll || table.cjs.dynamic.has(name)) return unknown(R.exportedAtRuntime, node, ctx);
    const writes = table.cjs.members.get(name);
    if (writes && writes.length > 1) return unknown(R.reassigned, node, ctx);
    if (self && self.readAt) {
      // the file reading its own exports: `exports` no longer is module.exports once that is
      // replaced, and top-level code that runs before the write sees nothing yet
      if (self.viaExports && table.cjs.replaced) return unknown(R.runtime, node, ctx);
      const first = writes && writes.length ? writes[0] : table.cjs.replaced;
      if (!first || (!scope.enclosingFunction(self.readAt) && self.readAt.pos < first.pos)) return unknown(R.runtime, node, ctx);
    }
    if (writes && writes.length === 1) return this.exportedObject(this.evaluate(writes[0], fctx), fi, name);
    if (table.cjs.replaced) {
      if (name === 'default' && !this.hasMember(this.evaluate(table.cjs.replaced, fctx), 'default', fctx)) {
        return this.exportedObject(this.evaluate(table.cjs.replaced, fctx), fi, 'default');
      }
      return this.exportedObject(this.getMember(this.evaluate(table.cjs.replaced, fctx), name, node, fctx), fi, name);
    }
    if (table.esm) return this.exportValue(rel, name, node, ctx);
    return { k: 'missing' };
  }

  /**
   * An object literal a module exports without a variable (`exports.TONES = {...}`,
   * `module.exports = { TONES: {...} }`, `export default {...}`), tied to a stand-in binding for
   * that export, so that changes made to it, in this file or in a file that imports it, are seen
   * like changes to a const object. Other values are returned unchanged.
   * @param {object} v
   * @param {object} fi  the exporting file
   * @param {string} name  the export's name ('default' for the module value)
   * @returns {object}
   */
  exportedObject(v, fi, name) {
    if (!v || v.k !== 'obj' || v.via) return v;
    if (!this._exportBindings) this._exportBindings = new Map();
    const key = `${fi.rel}\0${name}`;
    let d = this._exportBindings.get(key);
    if (!d) {
      d = { kind: 'export', pseudo: true, name, rel: fi.rel, scope: fi.sf, decl: v.node, init: v.node, path: [] };
      this._exportBindings.set(key, d);
    }
    return { ...v, via: d };
  }

  /**
   * In the exporting file, the reads of a CommonJS export by name (`exports.NAME`,
   * `module.exports.NAME`), other than the assignments that define it.
   * @param {object} d  a stand-in export binding
   * @returns {import('typescript').Node[]}
   */
  exportReadsInHome(d) {
    const fi = this.ws.file(d.rel);
    if (!fi || d.name === 'default') return [];
    const out = [];
    const visit = (n) => {
      if (ts.isPropertyAccessExpression(n) && n.name.text === d.name) {
        const obj = unwrap(n.expression);
        const isExports = (ts.isIdentifier(obj) && obj.text === 'exports' && !scope.lookup(obj, 'exports')) || modules.isModuleExports(obj);
        const defines = n.parent && ts.isBinaryExpression(n.parent) && n.parent.left === n && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
        if (isExports && !defines) out.push(n);
      }
      ts.forEachChild(n, visit);
    };
    visit(fi.sf);
    return out;
  }

  /**
   * The value of a CommonJS module that replaces module.exports with something other than an
   * object literal (`module.exports = 'text'`) and adds nothing to it; null otherwise (the module
   * object is then read member by member).
   * @param {string} rel
   * @param {object} ctx
   * @returns {object|null}
   */
  cjsValue(rel, ctx) {
    const fi = this.ws.file(rel);
    if (!fi) return null;
    const table = modules.exportsOf(fi);
    if (!table.cjs.replaced || table.cjs.dynamicAll || table.cjs.members.size || table.esm) return null;
    const v = this.evaluate(table.cjs.replaced, this.deeper(ctx, { fi, env: null }));
    return v.k === 'obj' || v.k === 'unknown' ? null : v;
  }

  /**
   * True when an object value certainly has a member.
   * @param {object} v
   * @param {string} name
   * @param {object} ctx
   * @returns {boolean}
   */
  hasMember(v, name, ctx) {
    if (v.k !== 'obj') return false;
    const m = this.getMember(v, name, v.node, ctx);
    return m.k !== 'missing';
  }

  /**
   * A JSON file import: its values are exact, but they are not JS literals, so read-only.
   * @param {string} rel
   * @param {string} imported
   * @param {object} node
   * @param {object} ctx
   * @returns {object}
   */
  jsonValue(rel, imported, node, ctx) {
    const t = this.ws.readText(rel);
    if (!t) return unknown(R.importMissing, node, ctx);
    let data;
    try { data = JSON.parse(t.text); } catch { return unknown('a JSON file that does not parse', node, ctx); }
    const where = { fi: ctx.fi, start: node ? node.getStart(ctx.fi.sf) : 0, end: node ? node.getEnd() : 0 };
    const pick = imported === 'default' || imported === '*' || imported === '=' ? data : data && data[imported];
    return { k: 'json', data: pick, rel, where };
  }

  // -------------------------------------------------------------------------------------------
  // Members

  /**
   * obj.name / obj['name'] / obj[KEY].
   * @param {import('typescript').PropertyAccessExpression|import('typescript').ElementAccessExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  member(n, ctx) {
    let key = null;
    if (ts.isPropertyAccessExpression(n)) {
      key = n.name.text;
    } else {
      const kv = this.evaluate(n.argumentExpression, this.deeper(ctx));
      key = keyOf(kv);
      if (key === null) {
        const ov = this.evaluate(n.expression, this.deeper(ctx));
        return unknown(R.computedKey, n, ctx, depsOf(ov).concat(depsOf(kv)));
      }
    }
    const obj = this.evaluate(n.expression, this.deeper(ctx));
    // node and fi always belong together: the parameter may come from a caller in another file
    if (obj.k === 'param') return { ...obj, path: obj.path.concat([{ key }]), node: n, fi: ctx.fi, ctx, declFi: obj.declFi || obj.fi };
    if (obj.k === 'global' && obj.path.join('.') === 'process' && key === 'env') return { k: 'env' };
    const v = this.getMember(obj, key, n, ctx);
    if (v.k === 'unknown' && !v.node) return { ...v, node: n, ctx };
    // a member a helper's result could not read: show the member as this code writes it, not
    // the expression inside the helper (another function's code, run with other arguments)
    if (v.k === 'unknown' && v.ctx && v.ctx.env && v.ctx.env !== ctx.env) return { ...v, node: n, ctx, exprNode: undefined, exprCtx: undefined };
    return v;
  }

  /**
   * The member `key` of a value.
   * @param {object} obj
   * @param {string} key
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}
   */
  getMember(obj, key, node, ctx) {
    switch (obj.k) {
      case 'obj': return this.objectMember(obj, key, node, ctx);
      case 'arr': return this.arrayMember(obj, key, node, ctx);
      case 'ns': return this.exportValue(obj.rel, key, node, ctx);
      case 'module': return this.moduleMember(obj.rel, key, node, ctx, obj);
      case 'cjsModule': return key === 'exports' ? { k: 'module', rel: obj.rel, readAt: obj.readAt } : unknown(R.runtime, node, ctx);
      case 'pkg': return { ...obj, path: obj.path.concat([key]) };
      case 'global': return { k: 'global', path: obj.path.concat([key]) };
      case 'env': return unknown(R.env, node, ctx);
      case 'meta':
        if (key === 'url') return { k: 'metaUrl', fi: obj.fi };
        if (key === 'dirname') return { k: 'dirname', fi: obj.fi };
        if (key === 'filename') return { k: 'filename', fi: obj.fi };
        if (key === 'env') return { k: 'env' };
        return unknown(R.runtime, node, ctx);
      case 'inst':
        // `const svc = new Svc(); svc.ask = ...`: a member replaced on this object is not the class's
        if (obj.via && this.isReplaced(obj.via, key)) return unknown(R.changed, node, ctx);
        if ((obj.paramVias || []).some((pd) => this.isReplaced(pd, key))) return unknown(R.changed, node, ctx);
        return this.classMember(obj.cls, key, node, obj.ctx, false);
      case 'class': return this.classMember(obj.node, key, node, obj.ctx, true);
      case 'enum': return this.enumMember(obj, key, node, ctx);
      case 'json': return jsonMember(obj, key);
      case 'param': return { ...obj, path: obj.path.concat([{ key }]), node, fi: ctx.fi, ctx, declFi: obj.declFi || obj.fi };
      case 'pkgCall':
      case 'pkgInst': return { k: 'pkgCall', pkg: obj.pkg, spec: obj.spec, path: (obj.path || []).concat([key]), node, ctx, reason: R.runtime };
      case 'str':
        if (key === 'length') { const t = textOf(obj); return t === null ? unknown(R.runtime, node, ctx) : { k: 'num', n: t.length, str: String(t.length) }; }
        return unknown(R.call, node, ctx);
      case 'undef':
      case 'null': return unknown('reads a property of a missing value', node, ctx);
      case 'unknown': return { ...obj, node, ctx, exprNode: undefined, exprCtx: undefined };
      default: return unknown(R.runtime, node, ctx, depsOf(obj));
    }
  }

  /**
   * A property of an object literal: the last definition wins; spreads can supply it; an
   * object that the code changes after creating it is dynamic.
   * @param {object} obj
   * @param {string} key
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}
   */
  objectMember(obj, key, node, ctx) {
    if (obj.via && this.isMutated(obj.via, key)) return unknown(this.changeReason(obj.via, key), node, ctx);
    for (const pd of obj.paramVias || []) if (this.isMutated(pd, key)) return unknown(this.changeReason(pd, key), node, ctx);
    const octx = obj.ctx;
    let result = { k: 'missing' };
    for (const prop of obj.node.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const sv = this.evaluate(prop.expression, this.deeper(octx));
        if (sv.k === 'obj') {
          const inner = this.objectMember(sv, key, node, octx);
          if (inner.k !== 'missing') result = inner;
        } else if (!(sv.k === 'undef' || sv.k === 'null')) {
          // ...(cond ? { a } : {}): the key can come from it only if one of the branches has it
          const branches = this.spreadBranches(prop.expression, octx, 0);
          if (!branches) result = unknown(R.spread, prop, octx, depsOf(sv));
          else if (branches.some((b) => this.objectMember(b, key, node, octx).k !== 'missing')) result = unknown(R.condition, prop, octx, depsOf(sv));
        }
        continue;
      }
      const name = this.propKey(prop.name, octx);
      if (name === undefined) { result = unknown(R.computedKey, prop, octx); continue; }
      if (name !== key) continue;
      if (ts.isPropertyAssignment(prop)) result = { lazy: prop.initializer };
      else if (ts.isShorthandPropertyAssignment(prop)) result = { lazy: prop.name };
      else if (ts.isMethodDeclaration(prop)) result = { k: 'fn', node: prop, ctx: octx, thisObj: obj };
      else if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) result = unknown(R.getter, prop, octx);
    }
    const value = result.lazy ? this.evaluate(result.lazy, this.deeper(octx)) : result;
    // obj.key.method(...) was called somewhere: fine for an object with its own rules (a class
    // instance, a client, a function); an array or a plain object may have been changed by it
    const vias = [obj.via, ...(obj.paramVias || [])].filter(Boolean);
    if (vias.some((d) => d._mutations && d._mutations.methodKeys && d._mutations.methodKeys.has(key))
      && !['inst', 'pkgInst', 'pkgCall', 'pkg', 'fn', 'class', 'undef', 'missing'].includes(value.k)) {
      return unknown(R.changed, node, ctx);
    }
    return value;
  }

  /**
   * The key of a property name: a string, null for none, undefined when computed at runtime.
   * @param {import('typescript').PropertyName} name
   * @param {object} ctx
   * @returns {string|null|undefined}
   */
  propKey(name, ctx) {
    if (!name) return null;
    const direct = modules.propName(name);
    if (direct !== null) return direct;
    if (ts.isComputedPropertyName(name)) {
      const k = keyOf(this.evaluate(name.expression, this.deeper(ctx)));
      return k === null ? undefined : k;
    }
    return undefined;
  }

  /**
   * The objects a spread's expression can give, when every outcome is known: the branches of
   * c ? a : b, a && b, a || b, a ?? b. Falsy or nullish outcomes add no keys. Null when any
   * outcome is unknown.
   * @param {import('typescript').Expression} expr
   * @param {object} ctx
   * @param {number} depth
   * @returns {object[]|null}  object values
   */
  spreadBranches(expr, ctx, depth) {
    const e = unwrap(expr);
    if (depth > 8) return null;
    const sub = (x) => this.spreadBranches(x, ctx, depth + 1);
    let parts;
    if (ts.isConditionalExpression(e)) parts = [sub(e.whenTrue), sub(e.whenFalse)];
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) parts = [sub(e.right)];
    else if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) parts = [sub(e.left), sub(e.right)];
    else {
      const v = this.evaluate(e, this.deeper(ctx));
      if (v.k === 'obj') return [v];
      if (['undef', 'null', 'missing', 'bool'].includes(v.k) || (v.k === 'num' && !v.n) || (v.k === 'str' && textOf(v) === '')) return [];
      return null;
    }
    return parts.some((p) => p === null) ? null : parts.flat();
  }

  /**
   * True when code may change member `key` of the object a binding holds: a write through
   * X.key (X.key = ..., X.key.inner = ..., delete X.key, X.key++), or a change of any member
   * (a computed key, Object.assign(X, ...), X handed to a function that is not a known reader,
   * X stored under another name, a method of X called). Anywhere in the binding's scope.
   * @param {object} d  the binding
   * @param {string} key
   * @returns {boolean}
   */
  isMutated(d, key) {
    if (!d._mutations) d._mutations = this.mutationsOf(d);
    return d._mutations.all || d._mutations.method || d._mutations.keys.has(key);
  }

  /**
   * The plain reason for a member that may change: "changed after it was created" for a write,
   * or what may change it ("may be changed by f()").
   * @param {object} d
   * @param {string} key
   * @returns {string}
   */
  changeReason(d, key) {
    const m = d._mutations || (d._mutations = this.mutationsOf(d));
    if (m.keyReasons && m.keyReasons.has(key)) return m.keyReasons.get(key);
    if (m.keys.has(key)) return R.changed;
    return m.reason || R.changed;
  }

  /**
   * True when code may put a new value in member `key` of the object a binding holds: like
   * isMutated, except that calling one of the object's methods does not count (a class instance's
   * methods change its fields through `this`, which the class's own rules already cover).
   * @param {object} d  the binding
   * @param {string} key
   * @returns {boolean}
   */
  isReplaced(d, key) {
    if (!d._mutations) d._mutations = this.mutationsOf(d);
    return d._mutations.all || d._mutations.keys.has(key);
  }

  /**
   * The member keys code changes on a binding's object, or all: true. Code in other files that
   * import the object (or the class) counts too: `import { TONES } from './prompts';
   * TONES.warm = '...'` changes TONES.warm for every reader.
   * @param {object} d
   * @returns {{all: boolean, method: boolean, keys: Set<string>, reason?: string}}
   */
  mutationsOf(d) {
    // while this runs, a read of d's members (from code that is being checked) sees "may change"
    d._mutations = { all: true, method: true, keys: new Set(), pending: true };
    const out = { all: false, method: false, keys: new Set() };
    try {
      const ctx = this.ctxFor(this.fileOf(d.decl));
      const own = d.pseudo ? this.exportReadsInHome(d) : scope.referencesTo(d);
      for (const ref of own) this.referenceChange(ref, d, ctx, out);
      for (const { ref, fi } of this.foreignReferences(d)) this.referenceChange(ref, d, this.ctxFor(fi), out);
    } catch {
      // anything unexpected while checking is a possible change, never a silent "unchanged"
      out.all = true;
    }
    return out;
  }

  /**
   * Adds what one reference to a binding's object may change to `out`.
   * @param {import('typescript').Node} ref  an identifier, or `ns.NAME` for a namespace import
   * @param {object} d  the binding
   * @param {object} ctx  the reference's file context
   * @param {{all: boolean, method: boolean, keys: Set<string>, reason?: string}} out
   */
  referenceChange(ref, d, ctx, out) {
    const isWrite = (w, m) => w && ((ts.isBinaryExpression(w) && w.left === m && w.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && w.operatorToken.kind <= ts.SyntaxKind.LastAssignment) || ts.isDeleteExpression(w)
      || ((ts.isPrefixUnaryExpression(w) || ts.isPostfixUnaryExpression(w)) && (w.operator === ts.SyntaxKind.PlusPlusToken || w.operator === ts.SyntaxKind.MinusMinusToken)));
    let top = ref;
    while (top.parent && (ts.isParenthesizedExpression(top.parent) || ts.isNonNullExpression(top.parent))) top = top.parent;
    const p = top.parent;
    if (p && (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === top) {
      const k = ts.isPropertyAccessExpression(p) ? p.name.text : keyOf(this.evaluate(p.argumentExpression, ctx));
      let m = p;
      while (m.parent && (ts.isPropertyAccessExpression(m.parent) || ts.isElementAccessExpression(m.parent)) && m.parent.expression === m) m = m.parent;
      const changes = isWrite(m.parent, m) || (m.parent && ts.isCallExpression(m.parent) && m.parent.expression === m && m !== p);
      const callsMethod = m === p && m.parent && ts.isCallExpression(m.parent) && m.parent.expression === m;
      // a method can change the object through `this` (an arrow, or a method that never uses
      // `this`, cannot: a change made by naming the object is one of its references here too)
      if (callsMethod) { if (k === null || !thisFreeMember(d, k)) out.method = true; return; }
      if (!changes) return;
      if (k === null) { out.all = true; return; }
      // x.k.method(...): changes k's contents if k holds an array or a plain object (push...);
      // a class instance or a client keeps its own rules (objectMember decides)
      const memberCall = m.parent && ts.isCallExpression(m.parent) && m.parent.expression === m && unwrap(m.expression) === p;
      if (memberCall && !isWrite(m.parent, m)) {
        if (!out.methodKeys) out.methodKeys = new Set();
        out.methodKeys.add(k);
        return;
      }
      out.keys.add(k);
      return;
    }
    const change = this.arrayChange(ref, ctx);
    if (!change) return;
    if (change.keys) {
      // a function that destructures the object may change only the members it names
      if (!out.keyReasons) out.keyReasons = new Map();
      for (const k of change.keys) {
        out.keys.add(k);
        if (!out.keyReasons.has(k)) out.keyReasons.set(k, change.reason);
      }
      return;
    }
    out.all = true;
    if (!out.reason && change.reason && change.reason !== R.changed) out.reason = change.reason;
  }

  /**
   * References to a module-level object or class from the other project files that import it:
   * each import (or require) binding that holds the same object, and each `ns.NAME` read through
   * a namespace or module object. Empty when the file does not export it.
   * @param {object} d
   * @returns {Array<{ref: import('typescript').Node, fi: object}>}
   */
  foreignReferences(d) {
    if (!d.scope || !ts.isSourceFile(d.scope) || !['const', 'let', 'var', 'class', 'export'].includes(d.kind)) return [];
    const home = this.fileOf(d.decl);
    if (!home) return [];
    const isAlias = (v) => Boolean(v && (v.via === d || (d.kind === 'class' && v.k === 'class' && v.node === d.decl)));
    const names = d.pseudo ? [d.name] : this.exportNamesOf(home, isAlias);
    if (!names.length) return [];
    const files = new Set();
    for (const n of names) if (n !== 'default') for (const rel of this.ws.grep(new RegExp(`\\b${escapeRegExp(n)}\\b`))) files.add(rel);
    const stem = moduleStemOf(home.rel);
    if (stem) for (const rel of this.ws.grep(new RegExp(`['"\`/]${escapeRegExp(stem)}(?:\\.[cm]?[jt]sx?)?(?:/index(?:\\.[cm]?[jt]sx?)?)?['"\`]`))) files.add(rel);
    const out = [];
    for (const rel of [...files].sort()) {
      if (rel === home.rel) continue;
      const fi = this.ws.file(rel);
      if (!fi) continue;
      const fctx = this.ctxFor(fi);
      for (const b of scope.declarationsOf(fi.sf).values()) {
        if (!b.nameNode || !this.mayHoldImport(b, names)) continue;
        let v;
        try { v = this.binding(b, b.nameNode, fctx); } catch { v = null; }
        if (!v) continue;
        if (isAlias(v)) {
          for (const ref of scope.referencesTo(b)) out.push({ ref, fi });
        } else if (v.k === 'ns' || v.k === 'module') {
          for (const ref of scope.referencesTo(b)) {
            const p = ref.parent;
            if (!p || !ts.isPropertyAccessExpression(p) || p.expression !== ref || !names.includes(p.name.text)) continue;
            let mv;
            try { mv = this.evaluate(p, fctx); } catch { mv = null; }
            if (isAlias(mv)) out.push({ ref: p, fi });
          }
        }
      }
    }
    return out;
  }

  /**
   * The names a file exports a binding under (named exports, CommonJS members, `default`).
   * @param {object} fi
   * @param {(v: object) => boolean} isAlias
   * @returns {string[]}
   */
  exportNamesOf(fi, isAlias) {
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
      try { v = this.exportValue(fi.rel, n, fi.sf, this.ctxFor(fi)); } catch { continue; }
      if (isAlias(v)) out.push(n);
    }
    return out;
  }

  /**
   * True for a top-level binding of another file that may hold an imported value: an import, or
   * a const/let/var whose initializer is a require() or names one of the exported names.
   * @param {object} b
   * @param {string[]} names
   * @returns {boolean}
   */
  mayHoldImport(b, names) {
    if (b.kind === 'import') return true;
    if (!['const', 'let', 'var'].includes(b.kind) || !b.init) return false;
    const text = b.init.getText();
    return /\brequire\s*\(/.test(text) || names.some((n) => n !== 'default' && new RegExp(`\\b${escapeRegExp(n)}\\b`).test(text));
  }

  /**
   * The FileInfo a node belongs to (parsed files are named by their project-relative path).
   * @param {import('typescript').Node} node
   * @returns {object}
   */
  fileOf(node) {
    return this.ws.file(node.getSourceFile().fileName);
  }

  /**
   * arr[0], arr.length.
   * @param {object} arr
   * @param {string} key
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}
   */
  arrayMember(arr, key, node, ctx) {
    const items = this.arrayItems(arr, ctx);
    if (items.dynamic) return unknown(items.dynamic, node, ctx);
    if (key === 'length') return { k: 'num', n: items.list.length, str: String(items.list.length) };
    if (!/^\d+$/.test(key)) return unknown(R.call, node, ctx);
    const item = items.list[Number(key)];
    if (!item) return { k: 'undef' };
    if (item.dyn) return unknown(item.dyn, item.node, item.ctx || ctx);
    return item.value || this.evaluate(item.node, this.deeper(item.ctx));
  }

  /**
   * An enum member with a string or number initializer.
   * @param {object} en
   * @param {string} key
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}
   */
  enumMember(en, key, node, ctx) {
    // TypeScript merges the declarations of one enum: a member may come from any of them
    let m = null;
    for (const decl of en.decls || [en.node]) {
      m = decl.members.find((mem) => modules.propName(mem.name) === key) || null;
      if (m) break;
    }
    if (!m) return { k: 'missing' };
    if (!m.initializer) return unknown(R.runtime, node, ctx);
    return this.evaluate(m.initializer, this.deeper(en.ctx));
  }

  /**
   * Inside an enum member's initializer, a bare name of an earlier member of the same enum
   * declaration means that member (`Strict = Base + ' No Markdown.'`). A name of a member of
   * another part of a merged enum, or of a later member, is not read. Null when the name is not
   * an enum member there.
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {object|null}
   */
  enumSibling(id, ctx) {
    let member = null;
    for (let n = id.parent; n; n = n.parent) {
      if (ts.isEnumMember(n)) { member = n; break; }
      if (ts.isEnumDeclaration(n) || scope.isFunctionLike(n) || ts.isSourceFile(n)) return null;
    }
    if (!member || !member.initializer || !scope.isInside(id, member.initializer)) return null;
    if (ts.isPropertyAccessExpression(id.parent) && id.parent.name === id) return null;
    const decl = member.parent;
    const index = decl.members.indexOf(member);
    const own = decl.members.findIndex((mem) => modules.propName(mem.name) === id.text);
    if (own >= 0 && own < index) return this.enumMember({ k: 'enum', node: decl, decls: [decl], ctx }, id.text, id, ctx);
    if (own >= 0) return unknown(R.runtime, id, ctx);
    const d = decl.name ? scope.lookup(decl, decl.name.text) : null;
    const others = d && d.decls ? d.decls.filter((x) => x !== decl) : [];
    if (others.some((x) => x.members.some((mem) => modules.propName(mem.name) === id.text))) return unknown(R.runtime, id, ctx);
    return null;
  }

  /**
   * A class member: a field initializer, a single constructor assignment, a method, or a static.
   * @param {import('typescript').ClassLikeDeclaration} cls
   * @param {string} key
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @param {boolean} isStatic
   * @returns {object}
   */
  classMember(cls, key, node, ctx, isStatic) {
    const hasStatic = (m) => (ts.getModifiers(m) || []).some((x) => x.kind === ts.SyntaxKind.StaticKeyword);
    const members = cls.members.filter((m) => modules.propName(m.name) === key && hasStatic(m) === isStatic);
    const writes = this.memberWrites(cls, key, isStatic);
    const field = members.find((m) => ts.isPropertyDeclaration(m));
    // Class.X = ... outside the class body (in this file or a file that imports the class)
    if (isStatic && members.length && cls.name) {
      // looked up from outside the class: inside it, the name is the class's own inner binding
      const d = ts.isClassDeclaration(cls) && cls.parent ? scope.lookup(cls.parent, cls.name.text) : null;
      if (d && d.decl === cls && this.isReplaced(d, key)) return unknown(R.reassigned, node, ctx);
    }
    const method = members.find((m) => ts.isMethodDeclaration(m));
    if (method) return { k: 'fn', node: method, ctx };
    if (members.some((m) => ts.isGetAccessorDeclaration(m))) return unknown(R.getter, node, ctx);
    // SPEC 5 reads a class attribute assigned a literal in the class body. A value set in the
    // constructor or a method depends on how the object is made: dynamic.
    if (writes.length) return unknown(field && field.initializer ? R.reassigned : R.created, node, ctx);
    // constructor(private system = '...'): a TypeScript parameter property, set from the argument
    if (!isStatic && parameterProperty(cls, key)) return unknown(R.created, node, ctx);
    // Object.assign(this, ...), this[k] = ..., Object.defineProperty(this, ...): any member may be set
    if (setsAnyMember(cls, isStatic)) return unknown(field && field.initializer ? R.reassigned : R.created, node, ctx);
    if (field && isAmbient(field)) return unknown(R.declared, node, ctx);
    if (field && field.initializer) return this.evaluate(field.initializer, this.deeper(ctx));
    const heritage = (cls.heritageClauses || []).find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
    if (heritage && heritage.types[0]) {
      const base = this.evaluate(heritage.types[0].expression, this.deeper(ctx));
      if (base.k === 'class') return this.classMember(base.node, key, node, base.ctx, isStatic);
      return unknown(R.pkg, node, ctx);
    }
    // Nothing in the class gives it a value (a field declared without one, or not declared at all):
    // code outside the class may set it on the object, so it is not taken to be absent.
    return unknown(R.notInClass, node, ctx);
  }

  /**
   * Every `this.key = ...` (or `Class.key = ...`) inside a class.
   * @param {import('typescript').ClassLikeDeclaration} cls
   * @param {string} key
   * @param {boolean} isStatic
   * @returns {Array<{node: object, op: string, fn: object}>}
   */
  memberWrites(cls, key, isStatic) {
    const out = [];
    const visit = (n, fn) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        const left = unwrap(n.left);
        const named = ts.isPropertyAccessExpression(left) ? left.name.text
          : ts.isElementAccessExpression(left) && ts.isStringLiteralLike(left.argumentExpression) ? left.argumentExpression.text : null;
        if (named === key) {
          const target = unwrap(left.expression);
          const isThis = target.kind === ts.SyntaxKind.ThisKeyword;
          const isClass = ts.isIdentifier(target) && cls.name && target.text === cls.name.text;
          // inside a static method or static block, `this` is the class
          const thisIsClass = isThis && staticThis(target);
          if ((!isStatic && isThis && !thisIsClass) || (isStatic && (isClass || thisIsClass))) out.push({ node: n, op: ts.tokenToString(n.operatorToken.kind), fn });
        }
      }
      ts.forEachChild(n, (c) => visit(c, scope.isFunctionLike(c) ? c : fn));
    };
    for (const m of cls.members) visit(m, scope.isFunctionLike(m) ? m : null);
    return out;
  }

  /**
   * `this` in a class method or an object-literal method.
   * @param {import('typescript').Node} n
   * @param {object} ctx
   * @returns {object}
   */
  thisValue(n, ctx) {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isArrowFunction(p)) continue;
      if (ts.isMethodDeclaration(p) || ts.isConstructorDeclaration(p) || ts.isGetAccessorDeclaration(p)
        || ts.isSetAccessorDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isClassStaticBlockDeclaration(p)) {
        const owner = p.parent;
        if (ts.isClassDeclaration(owner) || ts.isClassExpression(owner)) {
          const isStatic = (ts.getModifiers(p) || []).some((x) => x.kind === ts.SyntaxKind.StaticKeyword) || ts.isClassStaticBlockDeclaration(p);
          return isStatic ? { k: 'class', node: owner, ctx } : { k: 'inst', cls: owner, ctx };
        }
        if (ts.isObjectLiteralExpression(owner)) return { k: 'obj', node: owner, ctx: this.ctxFor(ctx.fi), via: objectBinding(owner) };
        return unknown(R.thisValue, n, ctx);
      }
      if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isSourceFile(p)) return unknown(R.thisValue, n, ctx);
    }
    return unknown(R.thisValue, n, ctx);
  }

  // -------------------------------------------------------------------------------------------
  // Operators

  /**
   * +, ??, ||, && and comma.
   * @param {import('typescript').BinaryExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  binary(n, ctx) {
    const op = n.operatorToken.kind;
    if (op === ts.SyntaxKind.PlusToken) {
      // a + b + c is ((a + b) + c): fold the left spine in a loop, so a long concatenation is
      // neither deep recursion nor deep nesting (parentheses on the left spine change nothing)
      const spine = [n];
      for (let left = unwrap(n.left); ts.isBinaryExpression(left) && left.operatorToken.kind === ts.SyntaxKind.PlusToken; left = unwrap(left.left)) {
        spine.unshift(left);
      }
      let acc = this.evaluate(spine[0].left, this.deeper(ctx));
      for (const b of spine) acc = this.plusValues(acc, this.evaluate(b.right, this.deeper(ctx)), b.left, b.right, ctx, b);
      return acc;
    }
    if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken) {
      const l = this.evaluate(n.left, this.deeper(ctx));
      const t = op === ts.SyntaxKind.QuestionQuestionToken ? nullishKnown(l) : truthiness(l);
      if (t === null && l.k === 'param' && op !== ts.SyntaxKind.AmpersandAmpersandToken) {
        // p || undefined, p ?? null, p || '': the parameter's value, or nothing
        const r = this.evaluate(n.right, this.deeper(ctx));
        const nothing = r.k === 'undef' || r.k === 'null' || (op === ts.SyntaxKind.BarBarToken && r.k === 'str' && textOf(r) === '');
        if (nothing) return { ...l, node: n };
      }
      if (t === null) return unknown(R.condition, n, ctx, depsOf(l));
      if (op === ts.SyntaxKind.QuestionQuestionToken) return t ? this.evaluate(n.right, this.deeper(ctx)) : l;
      if (op === ts.SyntaxKind.BarBarToken) return t ? l : this.evaluate(n.right, this.deeper(ctx));
      return t ? this.evaluate(n.right, this.deeper(ctx)) : l;
    }
    if (op === ts.SyntaxKind.CommaToken) return this.evaluate(n.right, this.deeper(ctx));
    if (ARITHMETIC[op]) {
      // two known numbers (not BigInts): the same IEEE arithmetic the program does
      const a = plainNumber(this.evaluate(n.left, this.deeper(ctx)));
      const b = plainNumber(this.evaluate(n.right, this.deeper(ctx)));
      if (a !== null && b !== null) {
        const v = ARITHMETIC[op](a, b);
        return { k: 'num', n: v, str: String(v) };
      }
    }
    return unknown(R.runtime, n, ctx);
  }

  /**
   * JavaScript's + on two values: string concatenation when either side is a string.
   * @param {object} l
   * @param {object} r
   * @param {object} lnode
   * @param {object} rnode
   * @param {object} ctx
   * @param {object} whole  the whole expression (for unknown results)
   * @returns {object}
   */
  plusValues(l, r, lnode, rnode, ctx, whole) {
    // a string (or an array, which becomes text) on either side makes + a concatenation
    if (isStringish(l) || isStringish(r) || l.k === 'arr' || r.k === 'arr') {
      return str([...this.toSegments(l, lnode, ctx, 'concat'), ...this.toSegments(r, rnode, ctx, 'concat')]);
    }
    const prim = (v) => {
      if (v.k === 'num' && !Number.isNaN(v.n)) return v.n;
      if (v.k === 'num' && v.str === 'NaN') return NaN;
      if (v.k === 'bool') return v.b;
      if (v.k === 'null') return null;
      if (v.k === 'undef' || v.k === 'missing') return undefined;
      return NOPE;
    };
    const a = prim(l);
    const b = prim(r);
    if (a !== NOPE && b !== NOPE) {
      const sum = a + b;
      return { k: 'num', n: sum, str: String(sum) };
    }
    // with an unknown operand, + may be addition or concatenation: only known at runtime
    return unknown(R.runtime, whole, ctx, depsOf(l).concat(depsOf(r)));
  }

  /**
   * c ? a : b with a known condition picks the branch; otherwise dynamic.
   * @param {import('typescript').ConditionalExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  conditional(n, ctx) {
    const c = this.evaluate(n.condition, this.deeper(ctx));
    let t = truthiness(c);
    if (t === null && ctx.branchCollector && ts.isStringLiteralLike(n.whenTrue) && ts.isStringLiteralLike(n.whenFalse)) {
      const a = textOf(this.evaluate(n.whenTrue, this.deeper(ctx)));
      const b = textOf(this.evaluate(n.whenFalse, this.deeper(ctx)));
      if (a !== null && a === b) return str([this.textSeg(ctx.fi, n, a, null, 'the same text is written in both branches')]);
    }
    // Only model-input discovery opts into branch enumeration. The ordinary exact
    // evaluator still leaves an unknown branch dynamic. Never choose one silently.
    if (t === null && ctx.branchCollector) {
      const key = conditionKey(n.condition, ctx);
      ctx.branchCollector.push({ key, expr: n.condition.getText(ctx.fi.sf), file: ctx.fi.rel, line: ctx.fi.map.position(n.condition.getStart(ctx.fi.sf)).line, deps: depsOf(c) });
      if (ctx.variantChoices && ctx.variantChoices.has(key)) t = ctx.variantChoices.get(key).value;
    }
    if (t === null) return unknown(R.condition, n, ctx, depsOf(c));
    return this.evaluate(t ? n.whenTrue : n.whenFalse, this.deeper(ctx));
  }

  // -------------------------------------------------------------------------------------------
  // Calls

  /**
   * A call: string methods, String(), join, tags called as functions, file reads, and simple
   * project helpers; anything else is "built by a function call".
   * @param {import('typescript').CallExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  call(n, ctx) {
    const loaded = this.moduleLoad(n, ctx);
    if (loaded) return loaded;
    const callee = unwrap(n.expression);
    if (ts.isPropertyAccessExpression(callee)) {
      const name = callee.name.text;
      const special = this.methodCall(n, callee, name, ctx);
      if (special) return special;
    }
    const fnv = this.evaluate(callee, this.deeper(ctx));
    return this.callValue(fnv, n, ctx);
  }

  /**
   * Methods with exact semantics on known receivers: trim, toString, concat, join.
   * @param {import('typescript').CallExpression} n
   * @param {import('typescript').PropertyAccessExpression} callee
   * @param {string} name
   * @param {object} ctx
   * @returns {object|null}  null when not one of these
   */
  methodCall(n, callee, name, ctx) {
    const isTrim = Boolean(TRIM_METHODS[name]) && n.arguments.length === 0;
    if (!isTrim && name !== 'toString' && name !== 'concat' && name !== 'join' && !STRING_METHODS.has(name)) return null;
    const v = this.evaluate(callee.expression, this.deeper(ctx));
    // a value the code fills in: the result is a string, but not its text
    const opaque = v.k === 'unknown' || v.k === 'param';
    if (isTrim) {
      if (opaque) return unknownString(R.call, n, ctx, depsOf(v));
      if (!isStringValue(v)) return null;
      return str(trimSegments(this.toSegments(v, callee.expression, ctx, 'concat'), TRIM_METHODS[name]));
    }
    if (name === 'toString' && n.arguments.length === 0) {
      if (isStringValue(v) || v.k === 'num' || v.k === 'bool') return str(this.toSegments(v, callee.expression, ctx, 'concat'));
      if (opaque) return unknownString(R.call, n, ctx, depsOf(v));
      return null;
    }
    if (name === 'concat') {
      if (!isStringish(v)) return null;
      let acc = v;
      for (const a of n.arguments) {
        if (ts.isSpreadElement(a)) return unknownString(R.spreadArgs, n, ctx, depsOf(v));
        acc = this.plusValues(acc, this.evaluate(a, this.deeper(ctx)), callee.expression, a, ctx, n);
      }
      return acc;
    }
    if (name === 'join') {
      if (n.arguments.length > 1) return null;
      if (v.k !== 'arr') return opaque ? unknownString(R.call, n, ctx, depsOf(v)) : null;
      const sepNode = n.arguments[0];
      const sep = sepNode ? this.evaluate(sepNode, this.deeper(ctx)) : null;
      if (sep && sep.k !== 'str' && sep.k !== 'undef') return unknownString(R.call, n, ctx, depsOf(sep));
      return this.joinArray(v, sep && sep.k === 'str' ? sep : null, n, ctx);
    }
    // toUpperCase, replace, padStart...: known to give a string; its text is computed at runtime
    if (isStringish(v) || opaque || (name === 'toFixed' && v.k === 'num')) return unknownString(R.call, n, ctx, depsOf(v));
    return null;
  }

  /**
   * [a, b].join(sep): elements interleaved with the separator's segments (SPEC section 5).
   * @param {object} arr
   * @param {object|null} sep  a string value, or null for ","
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object}
   */
  joinArray(arr, sep, node, ctx) {
    const items = this.arrayItems(arr, ctx);
    if (items.dynamic) return unknown(items.dynamic, node, ctx);
    const segs = [];
    const where = { fi: ctx.fi, start: node.getStart(ctx.fi.sf), end: node.getEnd() };
    const sepSegs = sep ? sep.segs : [{ type: 'text', value: ',', ...where, lit: null, editable: false, readonlyReason: 'the comma JavaScript puts between list items' }];
    items.list.forEach((item, i) => {
      if (i > 0) segs.push(...sepSegs);
      if (item.dyn) {
        const ifi = item.ctx.fi;
        segs.push({ type: 'dynamic', expr: item.node.getText(ifi.sf), reason: item.dyn, fi: ifi, start: item.node.getStart(ifi.sf), end: item.node.getEnd(), deps: [] });
        return;
      }
      const v = item.value || this.evaluate(item.node, this.deeper(item.ctx));
      if (v.k === 'undef' || v.k === 'null' || v.k === 'missing') return;   // join() writes them as ''
      segs.push(...this.toSegments(v, item.node, item.ctx, 'concat'));
    });
    return str(segs);
  }

  /**
   * Calls a value: builtins, package helpers (tags, fs, path), and project helper functions.
   * @param {object} fnv
   * @param {import('typescript').CallExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  callValue(fnv, n, ctx) {
    const args = n.arguments;
    if (fnv.k === 'global') {
      const name = fnv.path.join('.');
      if (name === 'String' && args.length >= 1) {
        const v = this.evaluate(args[0], this.deeper(ctx));
        if (isStringValue(v) || ['num', 'bool', 'null', 'undef'].includes(v.k)) return str(this.toSegments(v, args[0], ctx, 'concat'));
        return unknownString(R.call, n, ctx, depsOf(v));
      }
      if (name === 'String' && args.length === 0) return str([]);
      // Object.freeze returns the object it is given (its members stay what they were)
      if (name === 'Object.freeze' && args.length >= 1 && !ts.isSpreadElement(args[0])) {
        const v = this.evaluate(args[0], this.deeper(ctx));
        if (v.k === 'obj' || v.k === 'arr') return v;
      }
      return unknown(R.call, n, ctx);
    }
    if (fnv.k === 'pkg') return this.packageCall(fnv, n, ctx);
    if (fnv.k === 'tagfn') return this.tagCall(fnv.tag, fnv.options, n, ctx);
    if (fnv.k === 'fn') return this.helperCall(fnv, n, ctx);
    if (fnv.k === 'pkgCall' || fnv.k === 'pkgInst') {
      // a method of a package object (client.models.get(...)): what it returns is still that package's
      return { k: 'pkgCall', pkg: fnv.pkg, spec: fnv.spec, path: fnv.path, node: n, ctx, reason: R.call };
    }
    return unknown(R.call, n, ctx, depsOf(fnv));
  }

  /**
   * Calls into packages with exact, known results: fs reads, the tag packages called as
   * functions, dedent.withOptions(...), outdent({...}).
   * @param {object} fnv
   * @param {import('typescript').CallExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  packageCall(fnv, n, ctx) {
    const pkg = fnv.pkg.replace(/^node:/, '');
    const p = fnv.path.join('.');
    if (pkg === 'fs' && p === 'readFileSync' && !fnv.sub) return this.fileRead(n, ctx);
    if ((pkg === 'fs' && !fnv.sub && p === 'promises.readFile') || (pkg === 'fs/promises' && p === 'readFile')
      || (pkg === 'fs' && fnv.sub === 'promises' && p === 'readFile')) {
      return { k: 'promise', of: this.fileRead(n, ctx) };
    }
    const tag = tagOfPackageValue(fnv);
    if (tag && tag.kind === 'string') return this.tagCall('outdent', {}, n, ctx);        // outdent.string(str)
    if (tag && (tag.kind === 'withOptions' || (tag.kind === 'tag' && tag.tag === 'outdent'))) {
      // dedent.withOptions({...}) and outdent({...}) return a configured tag (outdent(str) is not a dedent)
      const opts = n.arguments[0] ? this.literalOptions(n.arguments[0], ctx) : {};
      if (!opts) return unknown('a tag configured with options built at runtime', n, ctx);
      return { k: 'tagfn', tag: tag.tag, options: opts };
    }
    if (tag && tag.kind === 'tag') return this.tagCall(tag.tag, {}, n, ctx);              // dedent(str), stripIndent(str)
    // something a package function returns: remembered so a receiver can be traced to its package
    return { k: 'pkgCall', pkg: fnv.pkg, spec: fnv.spec, path: fnv.path, node: n, ctx, reason: R.call };
  }

  /**
   * An options object made only of literal booleans and strings, or null.
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {object|null}
   */
  literalOptions(node, ctx) {
    const v = this.evaluate(node, this.deeper(ctx));
    if (v.k !== 'obj') return null;
    const out = {};
    for (const prop of v.node.properties) {
      if (!ts.isPropertyAssignment(prop)) return null;
      const name = modules.propName(prop.name);
      const val = this.evaluate(prop.initializer, this.deeper(v.ctx));
      if (name === null) return null;
      if (val.k === 'bool') out[name] = val.b;
      else if (val.k === 'null') out[name] = null;
      else if (val.k === 'str' && textOf(val) !== null) out[name] = textOf(val);
      else return null;
    }
    return out;
  }

  /**
   * A project function called with known arguments: evaluated when its body is one return of
   * an expression (local constants allowed, no branches). Otherwise "built by a function call".
   * @param {object} fnv
   * @param {import('typescript').CallExpression|import('typescript').NewExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  helperCall(fnv, n, ctx) {
    const fn = fnv.node;
    if (fn.asteriskToken) return unknown(R.call, n, ctx);
    const body = simpleBody(fn, Boolean(ctx.branchCollector));
    if (!body) return unknown(R.call, n, ctx);
    const key = `h:${fnv.ctx.fi.rel}:${fn.pos}`;
    if (ctx.stack.filter((k) => k === key).length >= 2) return unknown(R.cycle, n, ctx);
    // a destructured parameter is filled in from an object or array the code can read; from any
    // other value (a call's result, an unknown object) the whole helper call is unknown
    const args = n.arguments || [];
    for (let i = 0; i < fn.parameters.length; i++) {
      const p = fn.parameters[i];
      if (ts.isIdentifier(p.name) || p.dotDotDotToken || !args[i] || ts.isSpreadElement(args[i])) continue;
      const av = settled(this.evaluate(args[i], this.deeper(ctx)));
      if (!['obj', 'arr', 'inst', 'param', 'undef'].includes(av.k)) return unknown(R.call, n, ctx, depsOf(av));
    }
    const env = new Map(fnv.ctx.env || []);
    bindArguments(env, fn, args, ctx);
    const inner = { ...ctx, fi: fnv.ctx.fi, env, depth: (ctx.depth || 0) + 1, nest: (ctx.nest || 0) + 1, stack: ctx.stack.concat([key]),
      variantScope: `${ctx.variantScope || ''}/${ctx.fi.rel}:${n.getStart(ctx.fi.sf)}` };
    let result = this.evaluate(body, inner);
    // a result the helper could not read stops at this call, not inside the helper's body
    const own = settled(result);
    if (own && own.k === 'unknown') {
      const at = { ...own, node: n, ctx, exprNode: undefined, exprCtx: undefined };
      result = result.k === 'promise' ? { k: 'promise', of: at } : at;
    }
    // an async function gives a promise of what it returns (a returned promise is flattened)
    return isAsyncFunction(fn) ? { k: 'promise', of: settled(result) } : result;
  }

  // -------------------------------------------------------------------------------------------
  // new X(...)

  /**
   * new X(...): project classes become instances; package classes are remembered (clients,
   * message classes); new String('x') is the string.
   * @param {import('typescript').NewExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  construct(n, ctx) {
    const cv = this.evaluate(n.expression, this.deeper(ctx));
    if (cv.k === 'class') return { k: 'inst', cls: cv.node, ctx: cv.ctx, newNode: n };
    if (cv.k === 'pkg') return { k: 'pkgInst', pkg: cv.pkg, spec: cv.spec, path: cv.path, node: n, ctx };
    if (cv.k === 'global' && cv.path.join('.') === 'URL') return { k: 'url', node: n, ctx };
    if (cv.k === 'global' && cv.path.join('.') === 'String' && n.arguments && n.arguments[0]) {
      const v = this.evaluate(n.arguments[0], this.deeper(ctx));
      if (isStringValue(v)) return v;
    }
    return unknown(R.call, n, ctx, depsOf(cv));
  }

  // -------------------------------------------------------------------------------------------
  // Tagged templates

  /**
   * String.raw`...`, the dedent-style tags, or an unknown tag (dynamic).
   * @param {import('typescript').TaggedTemplateExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  tagged(n, ctx) {
    const tv = this.evaluate(n.tag, this.deeper(ctx));
    if (tv.k === 'global' && tv.path.join('.') === 'String.raw') return this.rawTemplate(n, ctx);
    let tag = null;
    let options = {};
    if (tv.k === 'tagfn') { tag = tv.tag; options = tv.options; }
    if (tv.k === 'pkg') { const t = tagOfPackageValue(tv); if (t && t.kind === 'tag') tag = t.tag; }
    if (!tag) return unknown(R.tag, n, ctx, depsOf(tv));
    return this.tagTemplate(n, tag, options, ctx);
  }

  /**
   * String.raw: each chunk's raw text (CRLF normalised); each ${expr} follows the untagged
   * template rule (a placeholder, or a bound wrapper parameter's value).
   * @param {import('typescript').TaggedTemplateExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  rawTemplate(n, ctx) {
    const fi = ctx.fi;
    const tpl = n.template;
    const segs = [];
    const chunks = strings.templateChunks(tpl);
    chunks.forEach((tok, i) => {
      if (i > 0) segs.push(...this.substitution(tpl.templateSpans[i - 1].expression, ctx));
      segs.push(this.chunkSeg(fi, tok, 'raw', ['String.raw']));
    });
    return str(segs);
  }

  /**
   * The installed behaviour families of a tag package for this file, with the versions they come
   * from and how those were found ('installed', 'lockfile', 'package.json', or 'newest' when the
   * project names no version).
   * @param {string} tag
   * @param {object} ctx
   * @returns {{families: string[], unported: string[], versions: string[], source: string}}
   */
  familiesFor(tag, ctx) {
    const pkg = tagsMod.TAGS[tag].pkg;
    const key = `${pkg}\0${path.posix.dirname(ctx.fi.rel)}`;
    if (!this.an.versionCache.has(key)) {
      const cands = versions.candidateVersions(this.ws.project, ctx.fi.rel, pkg);
      this.an.versionCache.set(key, { ...versions.familiesFor(pkg, cands), versions: cands.versions.slice(), source: cands.source });
    }
    return this.an.versionCache.get(key);
  }

  /**
   * A dedent-style tag over a template: runs every installed behaviour family with sentinels
   * for the values it cannot see, and keeps only text all families agree on.
   * @param {import('typescript').TaggedTemplateExpression} n
   * @param {string} tag
   * @param {object} options
   * @param {object} ctx
   * @returns {object}
   */
  tagTemplate(n, tag, options, ctx) {
    const fi = ctx.fi;
    const tpl = n.template;
    const def = tagsMod.TAGS[tag];
    const fams = this.familiesFor(tag, ctx);
    if (fams.unported.length || !fams.families.length) return unknown(R.unknownVersion(def.pkg), n, ctx);
    const tokens = strings.templateChunks(tpl);
    const contents = tokens.map((tok) => { const r = strings.tokenContentRange(tok, fi.sf); return fi.text.slice(r.start, r.end); });
    const readings = contents.map((c) => strings.chunkReadings(c));
    const subs = ts.isNoSubstitutionTemplateLiteral(tpl) ? [] : tpl.templateSpans.map((s) => s.expression);
    const subValues = subs.map((e) => this.evaluate(e, this.deeper(ctx)));
    for (let i = 0; i < subValues.length; i++) {
      const v = subValues[i];
      const t = v.k === 'str' ? textOf(v) : null;
      if (t !== null && !isNeutralValue(t)) {
        return unknown(`text that ${def.label} reshapes together with a value; edit it in the code`, n, ctx);
      }
    }
    const firstIsOutdent = tag === 'outdent' && subs.length > 0 && isOutdentSelf(n.tag, subs[0], subValues[0]);
    if (firstIsOutdent && !tagsMod.outdentFirstSetsIndent(readings.map((r) => r.cooked || ''))) {
      // outdent then inserts itself as an ordinary value: its own source code
      return unknown('outdent puts its own code into the text here', n, ctx);
    }
    const items = [];
    readings.forEach((r, i) => { if (i > 0) items.push(0); items.push(r); });
    const step = {
      t: 'tag', tag, families: fams.families, form: 'tag', options, firstIsOutdent, items, at: 0, post: [],
      versions: fams.versions, versionSource: fams.source,
    };
    const group = strings.runGroup(step, items);
    if (!group.ok) return unknown(group.reason, n, ctx);
    const bases = new Set(fams.families.map((f) => tagsMod.familyBase(tag, f)));
    const base = bases.size === 1 ? [...bases][0] : null;
    const segs = [];
    tokens.forEach((tok, i) => {
      // each ${expr} follows the untagged template rule; outdent's own leading ${outdent} adds nothing
      if (i > 0 && !(firstIsOutdent && i === 1)) segs.push(...this.substitution(subs[i - 1], ctx));
      const at = i * 2;
      const range = strings.tokenContentRange(tok, fi.sf);
      const value = group.byItem[at];
      const lit = base ? {
        cs: range.start, ce: range.end, quote: '`', kind: 'template-chunk', transforms: [def.label],
        js: { base, chunk: range.chunk, steps: [{ ...step, at, post: group.byItem }], source: contents[i] },
      } : null;
      const reason = base ? null : R.unknownVersion(def.pkg);
      segs.push(this.textSeg(fi, tok, value, lit, reason, null));
    });
    return str(segs);
  }

  /**
   * A tag package called as a function on a string: dedent(str), stripIndent(str),
   * outdent.string(str), or a configured tag called with a string.
   * @param {string} tag
   * @param {object} options
   * @param {import('typescript').CallExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  tagCall(tag, options, n, ctx) {
    const def = tagsMod.TAGS[tag];
    if (n.arguments.length !== 1) return unknown(R.call, n, ctx);
    const arg = n.arguments[0];
    const v = this.evaluate(arg, this.deeper(ctx));
    if (!isStringValue(v)) return unknown(R.call, n, ctx, depsOf(v));
    const fams = this.familiesFor(tag, ctx);
    if (fams.unported.length || !fams.families.length) return unknown(R.unknownVersion(def.pkg), n, ctx);
    const segs = this.toSegments(v, arg, ctx, 'concat');
    const items = [];
    const owners = [];
    for (const s of segs) {
      if (s.type === 'text') {
        if (items.length && items[items.length - 1] !== 0) {
          return unknown(`text that ${def.label} reshapes across several literals; edit it in the code`, n, ctx);
        }
        items.push({ raw: s.value, cooked: s.value });
        owners.push(s);
      } else {
        if (s.type === 'dynamic') return unknown(s.reason, n, ctx, s.deps);
        if (!items.length || items[items.length - 1] === 0) { items.push({ raw: '', cooked: '', virtual: true }); owners.push(null); }
        items.push(0);
        owners.push(s);
      }
    }
    if (!items.length || items[items.length - 1] === 0) { items.push({ raw: '', cooked: '', virtual: true }); owners.push(null); }
    // an edit can be checked exactly only when every text piece is a chunk of one literal (the
    // template or string passed in), so the whole group can be read again from the edited file
    const chunkOf = this.groupChunks(owners);
    const step = {
      t: 'tag', tag, families: fams.families, form: 'call', options, items, at: 0, post: [],
      versions: fams.versions, versionSource: fams.source, ...(chunkOf ? { chunkOf } : {}),
    };
    const group = strings.runGroup(step, items);
    if (!group.ok) return unknown(group.reason, n, ctx);
    const out = [];
    owners.forEach((s, k) => {
      if (s === null) {
        if (group.byItem[k]) {
          out.push({ type: 'text', value: group.byItem[k], fi: ctx.fi, start: n.getStart(ctx.fi.sf), end: n.getEnd(), lit: null,
            editable: false, readonlyReason: `added by ${def.label}` });
        }
        return;
      }
      if (s.type !== 'text') { out.push(s); return; }
      const literal = Boolean(chunkOf) && s.lit && s.fi && s.lit.kind !== 'file' && !s.lit.readonly && s.editable;
      const source = literal ? s.fi.text.slice(s.lit.cs, s.lit.ce) : undefined;
      const lit = literal ? {
        ...s.lit,
        js: { ...s.lit.js, steps: s.lit.js.steps.concat([{ ...step, at: k, post: group.byItem }]), source },
        transforms: s.lit.transforms.concat([def.label]),
      } : null;
      const why = s.editable && !chunkOf ? `reshaped by ${def.label} together with text from other places; edit it in the code` : `reshaped by ${def.label}`;
      out.push({ ...s, value: group.byItem[k], lit, editable: Boolean(lit), map: null,
        readonlyReason: lit ? undefined : (s.editable ? why : (s.readonlyReason || why)) });
    });
    return str(out);
  }

  /**
   * For a tag called on a value: the chunk index, within its literal, of every text piece
   * (null for the other items), when all text pieces are untransformed chunks of the same
   * template literal or the same string literal. Null otherwise.
   * @param {Array<object|null>} owners  the group's segments (null for a virtual empty item)
   * @returns {Array<number|null>|null}
   */
  groupChunks(owners) {
    let home = null;
    const out = [];
    for (const s of owners) {
      if (!s || s.type !== 'text') { out.push(null); continue; }
      if (!s.fi || !s.lit || s.lit.kind === 'file' || (s.lit.js.steps || []).length || s.lit.js.sub) return null;
      const tok = strings.findToken(s.fi.sf, s.lit.cs, s.lit.ce);
      if (!tok || tok.start !== s.lit.cs || tok.end !== s.lit.ce) return null;
      const pieces = strings.pieceTokens(tok.node);
      const owner = pieces.length > 1 ? strings.templateOf(tok.node) : tok.node;
      if (home && home !== owner) return null;
      home = owner;
      out.push(pieces.indexOf(tok.node));
    }
    return home ? out : null;
  }

  // -------------------------------------------------------------------------------------------
  // Text files

  /**
   * fs.readFileSync(p, 'utf8') and fs.promises.readFile(p, 'utf8').
   * @param {import('typescript').CallExpression} n
   * @param {object} ctx
   * @returns {object}
   */
  fileRead(n, ctx) {
    const [pathArg, encArg] = n.arguments;
    if (!pathArg) return unknown(R.fileMissing, n, ctx);
    let encoding = null;
    if (encArg) {
      const ev = this.evaluate(encArg, this.deeper(ctx));
      if (ev.k === 'str') encoding = textOf(ev);
      else if (ev.k === 'obj') { const e = this.getMember(ev, 'encoding', encArg, ctx); encoding = e.k === 'str' ? textOf(e) : null; }
    }
    if (!encoding) {
      const parent = n.parent;
      const toStringCall = parent && ts.isPropertyAccessExpression(parent) && parent.name.text === 'toString' && parent.parent
        && ts.isCallExpression(parent.parent) && parent.parent.arguments.length === 0;
      if (!toStringCall) return unknown('read from a file as bytes, not text', n, ctx);
      encoding = 'utf8';
    }
    // a read with a text encoding gives a string, even when the file cannot be located
    if (!/^utf-?8$/i.test(encoding)) return unknownString(R.fileEncoding, n, ctx);
    const where = this.evalPath(pathArg, ctx);
    if (!where) return unknownString(R.fileMissing, n, ctx, depsOf(this.evaluate(pathArg, this.deeper(ctx))));
    let rel = where.rel;
    if (where.cwd) {
      // relative to the folder the app runs in: the scanned folder, or the file's own folder
      const dir = path.posix.dirname(ctx.fi.rel) === '.' ? '' : path.posix.dirname(ctx.fi.rel);
      const { normalizeRel } = require('./workspace');
      const found = [...new Set([where.rel, normalizeRel(path.posix.join(dir, where.rel))])].filter((r) => r && this.ws.exists(r));
      if (found.length > 1) return unknownString(`read from a file that could be one of several (${found.join(', ')}), depending on the folder the app runs in`, n, ctx);
      rel = found.length ? found[0] : where.rel;
    }
    const v = this.readFileValue(rel, n, ctx);
    return v.k === 'unknown' ? { ...v, str: true } : v;
  }

  /**
   * The exact text a file read gives (Node keeps a BOM as U+FEFF and keeps CRLF).
   * @param {string} rel
   * @param {object} node
   * @param {object} ctx
   * @returns {object}
   */
  readFileValue(rel, node, ctx) {
    if (!this.ws.exists(rel)) return unknown(R.fileMissing, node, ctx);
    const t = this.ws.readText(rel);
    if (!t) return unknown(R.fileMissing, node, ctx);
    const value = (t.bom ? '\uFEFF' : '') + t.text;
    return { k: 'file', rel: t.rel, value, bom: t.bom, newline: t.newline, validUtf8: t.validUtf8, size: t.bytes.length, sha256: t.sha256, text: t.text };
  }

  /**
   * A file path the code builds from literals: anchored to a project folder (path.join/resolve
   * with __dirname, new URL('./x', import.meta.url), fileURLToPath(...)) → { rel }, or plain text,
   * relative to the folder the app runs in → { rel, cwd: true } (rel taken from the scanned folder).
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @returns {{rel: string, cwd?: boolean}|null}  null when unknown, absolute, or outside the project
   */
  evalPath(node, ctx) {
    const p = this.pathValue(node, ctx, 0);
    if (!p) return null;
    const { normalizeRel } = require('./workspace');
    const rel = normalizeRel(p.abs !== undefined ? p.abs : p.rel);
    if (rel === null) return null;
    return p.abs !== undefined && !p.cwd ? { rel } : { rel, cwd: true };
  }

  /**
   * A file path built from literals, read syntactically:
   *   { abs: dir } for a path anchored at a project folder (__dirname, import.meta.dirname,
   *   new URL('./x', import.meta.url)); { abs, cwd: true } for one anchored at the folder the app
   *   runs in (process.cwd(), path.resolve('x')); { rel: text } for plain text.
   * Constants holding such paths are followed. Null when any piece is unknown or absolute.
   * @param {import('typescript').Node} node
   * @param {object} ctx
   * @param {number} depth
   * @returns {{abs: string, cwd?: boolean}|{rel: string}|null}
   */
  pathValue(node, ctx, depth) {
    if (depth > MAX_DEPTH) return null;
    const n = unwrap(node);
    const dirOf = (fi) => (path.posix.dirname(fi.rel) === '.' ? '' : path.posix.dirname(fi.rel));
    if (ts.isIdentifier(n)) {
      const v = this.evaluate(n, this.deeper(ctx));
      if (v.k === 'dirname') return { abs: dirOf(v.fi) };
      const t = textOf(v);
      if (t !== null) return plainPath(t);
      const target = this.constInitializer(n, ctx);
      return target ? this.pathValue(target.node, target.ctx, depth + 1) : null;
    }
    if (ts.isCallExpression(n)) {
      const fnv = this.evaluate(n.expression, this.deeper(ctx));
      const name = fnv.k === 'pkg' ? `${fnv.pkg.replace(/^node:/, '')}.${fnv.path.join('.')}` : '';
      if (/^path\.(posix\.)?(join|resolve)$/.test(name)) {
        const resolve = name.endsWith('resolve');
        let acc = null;
        for (const a of n.arguments) {
          if (ts.isSpreadElement(a)) return null;
          const piece = this.pathValue(a, ctx, depth + 1);
          if (!piece) return null;
          if (piece.abs !== undefined) acc = { abs: piece.abs, cwd: piece.cwd };
          else if (resolve && piece.rel.startsWith('/')) return null;
          // path.resolve('x') starts from the folder the app runs in
          else if (!acc) acc = resolve ? { abs: path.posix.join('', piece.rel), cwd: true } : { rel: piece.rel };
          else acc = acc.abs !== undefined ? { abs: path.posix.join(acc.abs, piece.rel), cwd: acc.cwd } : { rel: path.posix.join(acc.rel, piece.rel) };
        }
        return acc;
      }
      if (name === 'path.dirname' && n.arguments[0]) {
        const inner = this.pathValue(n.arguments[0], ctx, depth + 1);
        if (inner && inner.abs !== undefined) return { abs: path.posix.dirname(inner.abs) === '.' ? '' : path.posix.dirname(inner.abs), cwd: inner.cwd };
        return null;
      }
      if (name === 'url.fileURLToPath' && n.arguments[0]) return this.pathValue(n.arguments[0], ctx, depth + 1);
      if (fnv.k === 'global' && fnv.path.join('.') === 'process.cwd') return { abs: '', cwd: true };
      return null;
    }
    if (ts.isNewExpression(n)) {
      const cv = this.evaluate(n.expression, this.deeper(ctx));
      const isUrl = (cv.k === 'global' && cv.path.join('.') === 'URL') || (cv.k === 'pkg' && cv.pkg.replace(/^node:/, '') === 'url' && cv.path.join('.') === 'URL');
      if (isUrl && n.arguments && n.arguments.length === 2) {
        const base = this.evaluate(n.arguments[1], this.deeper(ctx));
        const r = textOf(this.evaluate(n.arguments[0], this.deeper(ctx)));
        if (base.k === 'metaUrl' && r !== null && !/^[a-z][a-z0-9+.-]*:/i.test(r) && !r.startsWith('/')) {
          try { return { abs: path.posix.join(dirOf(base.fi), decodeURIComponent(r)) }; } catch { return null; }
        }
      }
      return null;
    }
    if (ts.isPropertyAccessExpression(n)) {
      if (n.name.text === 'pathname') return this.pathValue(n.expression, ctx, depth + 1);
      const v = this.evaluate(n, this.deeper(ctx));
      if (v.k === 'dirname') return { abs: dirOf(v.fi) };
      const t = textOf(v);
      return t !== null ? plainPath(t) : null;
    }
    if (ts.isTemplateExpression(n) || (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
      const parts = ts.isTemplateExpression(n)
        ? [n.head, ...n.templateSpans.flatMap((s) => [s.expression, s.literal])]
        : [n.left, n.right];
      let acc = null;
      for (const part of parts) {
        let piece;
        if (part.kind === ts.SyntaxKind.TemplateHead || part.kind === ts.SyntaxKind.TemplateMiddle || part.kind === ts.SyntaxKind.TemplateTail) {
          const range = strings.tokenContentRange(part, ctx.fi.sf);
          const d = strings.decodeTemplateCooked(ctx.fi.text.slice(range.start, range.end));
          if (d.invalid) return null;
          piece = { text: d.value };
        } else {
          const pv = this.pathValue(part, ctx, depth + 1);
          if (!pv) return null;
          piece = pv.abs !== undefined ? { abs: pv.abs, cwd: pv.cwd } : { text: pv.rel };
        }
        if (piece.abs !== undefined) {
          if (acc !== null && (acc.abs !== undefined || acc.text !== '')) return null;
          acc = { abs: piece.abs, cwd: piece.cwd, text: '' };
        } else {
          acc = acc ? { ...acc, text: acc.text + piece.text } : { text: piece.text };
        }
      }
      if (!acc) return null;
      if (acc.abs !== undefined) {
        // `${__dirname}x` is the folder name with x glued on: only a separator starts a child path
        if (acc.text && !/^[\\/]/.test(acc.text)) return null;
        return { abs: path.posix.join(acc.abs, acc.text.replace(/^[\\/]+/, '').replace(/\\/g, '/')), cwd: acc.cwd };
      }
      return plainPath(acc.text);
    }
    const t = textOf(this.evaluate(n, this.deeper(ctx)));
    return t !== null ? plainPath(t) : null;
  }

  /**
   * The initializer expression of a const (or never-reassigned let/var) an identifier names,
   * following imports of project files. Null when there is none.
   * @param {import('typescript').Identifier} id
   * @param {object} ctx
   * @returns {{node: import('typescript').Expression, ctx: object}|null}
   */
  constInitializer(id, ctx) {
    let d = scope.lookup(id, id.text);
    let fi = ctx.fi;
    for (let hops = 0; d && hops < MAX_DEPTH; hops++) {
      if ((d.kind === 'const' || d.kind === 'let' || d.kind === 'var') && d.init && !d.path.length && !d.redeclared && !scope.writesTo(d).length
        && !(d.kind === 'var' && fi === ctx.fi && varTiming(d, id))) {
        return { node: d.init, ctx: this.hop(ctx, { fi, env: fi === ctx.fi ? ctx.env : null }) };
      }
      if (d.kind !== 'import' || !d.module || d.imported === '*' || d.imported === '=') return null;
      const t = modules.resolveModule(this.ws, fi.rel, d.module);
      if (t.kind !== 'file') return null;
      const target = this.ws.file(t.rel);
      if (!target) return null;
      const entry = d.imported === 'default' ? modules.exportsOf(target).default : modules.exportsOf(target).named.get(d.imported);
      if (!entry || entry.kind !== 'local') return null;
      fi = target;
      d = scope.declarationsOf(target.sf).get(entry.local);
    }
    return null;
  }

  // -------------------------------------------------------------------------------------------
  // Arrays

  /**
   * The items of an array value: literal elements (spreads expanded when known) and items
   * pushed in straight-line code before the use.
   * @param {object} arr
   * @param {object} ctx
   * @returns {{list: Array<{node?: object, ctx?: object, value?: object, dyn?: string}>, dynamic: string|null}}
   */
  arrayItems(arr, ctx) {
    if (arr.items) return { list: arr.items, dynamic: arr.dynamic || null };
    const list = [];
    for (const el of arr.node.elements) {
      if (ts.isOmittedExpression(el)) { list.push({ value: { k: 'undef' } }); continue; }
      if (ts.isSpreadElement(el)) {
        const sv = this.evaluate(el.expression, this.deeper(arr.ctx));
        if (sv.k === 'arr') {
          const inner = this.arrayItems(sv, arr.ctx);
          if (inner.dynamic) list.push({ dyn: inner.dynamic, node: el, ctx: arr.ctx });
          else list.push(...inner.list);
        } else {
          list.push({ dyn: sv.k === 'param' ? R.added : (sv.reason || R.added), node: el, ctx: arr.ctx, spreadOf: sv });
        }
        continue;
      }
      list.push({ node: el, ctx: arr.ctx });
    }
    return { list, dynamic: null };
  }

  /**
   * An array held by a binding, with the pushes made to it before the use (SPEC: a list built
   * by appends in straight-line code). Other changes make it dynamic.
   * @param {object} arr
   * @param {object} d    the binding
   * @param {import('typescript').Identifier} useId
   * @param {object} ctx
   * @returns {object}
   */
  arrayWithPushes(arr, d, useId, ctx) {
    const block = declaringBlock(d);
    const refs = scope.referencesTo(d).filter((r) => r !== useId).sort((a, b) => a.pos - b.pos);
    if (!refs.length) return arr;
    const base = this.arrayItems(arr, ctx);
    if (base.dynamic) return { ...arr, items: base.list, dynamic: base.dynamic };
    const list = base.list.slice();
    const useStmt = block ? scope.statementIn(block, useId) : null;
    // a change written after the use, as a statement of the same block, runs after it, unless the
    // use sits in a function that may run later
    const useRunsInLine = Boolean(useStmt) && !crossesFunction(useId, block);
    for (const ref of refs) {
      const change = this.arrayChange(ref, ctx);
      if (!change) continue;
      const stmt = block ? scope.statementIn(block, ref) : null;
      const inLine = Boolean(stmt) && !scope.controlFlowAround(change.node, block);
      if (inLine && useStmt && stmt.pos > useStmt.pos && useRunsInLine) continue;
      // SPEC 5: only pushes in straight-line code before the call; a push in a loop, a branch or a
      // callback, or any other change, makes the whole list "anything else": one dynamic part
      if (!(inLine && useStmt && stmt.pos < useStmt.pos && change.kind === 'push')) {
        const flow = block ? scope.controlFlowAround(change.node, block) : null;
        return { ...arr, items: list, dynamic: change.kind === 'push' ? (flow || R.changed) : change.reason };
      }
      for (const a of change.node.arguments) {
        if (ts.isSpreadElement(a)) {
          const sv = this.evaluate(a.expression, this.deeper(ctx));
          if (sv.k === 'arr') { const inner = this.arrayItems(sv, ctx); if (inner.dynamic) list.push({ dyn: inner.dynamic, node: a, ctx }); else list.push(...inner.list); }
          else list.push({ dyn: R.added, node: a, ctx });
        } else {
          list.push({ node: a, ctx });
        }
      }
    }
    return { ...arr, items: list };
  }

  /**
   * How one reference to an array binding may change the array: { kind: 'push', node } for
   * x.push(...), { kind: 'change', node, reason } for anything else that can change it (another
   * mutator, an element or property write, an alias, an unknown function it is passed to), or null
   * for a read. Passing it to a builtin that only reads it, or to an AI SDK call, is a read.
   * @param {import('typescript').Identifier} ref
   * @param {object} ctx
   * @returns {{kind: 'push'|'change', node: import('typescript').Node, reason?: string}|null}
   */
  arrayChange(ref, ctx) {
    let top = ref;
    while (top.parent && (ts.isParenthesizedExpression(top.parent) || ts.isNonNullExpression(top.parent) || ts.isAsExpression(top.parent))) top = top.parent;
    const p = top.parent;
    if (!p) return null;
    if (ts.isPropertyAccessExpression(p) && p.expression === top && p.parent && ts.isCallExpression(p.parent) && p.parent.expression === p) {
      if (p.name.text === 'push') return { kind: 'push', node: p.parent };
      return ARRAY_MUTATORS.has(p.name.text) ? { kind: 'change', node: p.parent, reason: R.changed } : null;
    }
    if ((ts.isElementAccessExpression(p) || ts.isPropertyAccessExpression(p)) && p.expression === top) {
      let m = p;
      while (m.parent && (ts.isElementAccessExpression(m.parent) || ts.isPropertyAccessExpression(m.parent)) && m.parent.expression === m) m = m.parent;
      const w = m.parent;
      const writes = w && ((ts.isBinaryExpression(w) && w.left === m && w.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
        && w.operatorToken.kind <= ts.SyntaxKind.LastAssignment) || ts.isDeleteExpression(w)
        || ((ts.isPrefixUnaryExpression(w) || ts.isPostfixUnaryExpression(w)) && (w.operator === ts.SyntaxKind.PlusPlusToken || w.operator === ts.SyntaxKind.MinusMinusToken)));
      return writes ? { kind: 'change', node: w, reason: R.changed } : null;
    }
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && (p.arguments || []).includes(top)) return this.argumentChange(p, top, ctx);
    // const { a, b: c } = X (or [a, b] = X): reads members. A member that is itself an object stays
    // shared, so a change made through one of the new names counts as a change of X.
    if (ts.isVariableDeclaration(p) && p.initializer === top && !ts.isIdentifier(p.name)) {
      return this.patternNamesChanged(p.name) ? { kind: 'change', node: p, reason: 'may be changed through another name' } : null;
    }
    // [X], { k: X }, { X }: X stored inside a new array or object, which may be changed in turn
    const container = containerOf(top);
    if (container) return this.containerChange(container, ctx);
    const aliased = (ts.isVariableDeclaration(p) && p.initializer === top)
      || (ts.isBinaryExpression(p) && p.right === top && p.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && !modules.isModuleExports(unwrap(p.left)) && modules.cjsMemberName(unwrap(p.left)) === null);
    return aliased ? { kind: 'change', node: p, reason: 'may be changed through another name' } : null;
  }

  /**
   * How passing a value as argument `arg` of call `p` may change it: not at all for a builtin
   * that only reads, an AI SDK call or HTTP client, or a project function whose parameter only
   * reads it; otherwise a possible change by that function.
   * @param {import('typescript').CallExpression|import('typescript').NewExpression} p
   * @param {import('typescript').Node} arg
   * @param {object} ctx
   * @returns {{kind: 'change', node: object, reason: string}|null}
   */
  argumentChange(p, arg, ctx) {
    const calleeText = p.expression.getText(ctx.fi.sf);
    if (PURE_CALLS.has(calleeText)) return null;
    const cv = this.evaluate(p.expression, this.ctxFor(ctx.fi));
    // AI SDK calls and HTTP clients send what they are given; they do not change it
    if (typeof this.an.isReader === 'function' && this.an.isReader(cv, p.expression)) return null;
    const reason = `may be changed by ${shortText(calleeText)}()`;
    if (ts.isCallExpression(p) && cv.k === 'fn') {
      const r = this.paramChanges(cv.node, p.arguments.indexOf(arg));
      if (r.none) return null;
      // a destructured parameter: only the members whose values the function may change
      if (r.keys) return { kind: 'change', node: p, reason, keys: r.keys };
    }
    return { kind: 'change', node: p, reason };
  }

  /**
   * What a project function may change in the value passed as its argument `index`: { none },
   * { keys } (a destructured parameter whose named members' values may be changed: only those
   * members), or { all }.
   * @param {import('typescript').SignatureDeclaration} fn
   * @param {number} index
   * @returns {{none?: true, keys?: Set<string>, all?: true}}
   */
  paramChanges(fn, index) {
    if (!fn || !fn.parameters || index < 0) return { all: true };
    const param = index < fn.parameters.length ? fn.parameters[index] : null;
    if (!param || !ts.isObjectBindingPattern(param.name) || param.dotDotDotToken) return this.onlyReads(fn, index) ? { none: true } : { all: true };
    if (!this.onlyReadsShape(fn, index)) return { all: true };
    const keys = new Set();
    for (const el of param.name.elements) {
      const changed = this.patternNamesChanged(el.name);
      if (!changed) continue;
      const k = el.dotDotDotToken ? null : el.propertyName ? modules.propName(el.propertyName) : ts.isIdentifier(el.name) ? el.name.text : null;
      if (k === null) return { all: true };
      keys.add(k);
    }
    return keys.size ? { keys } : { none: true };
  }

  /**
   * The checks of onlyReads that do not depend on the parameter's names: the function does not
   * use `arguments`, and the argument is not gathered by a rest parameter.
   * @param {import('typescript').SignatureDeclaration} fn
   * @param {number} index
   * @returns {boolean}
   */
  onlyReadsShape(fn, index) {
    const usesArguments = (n) => (ts.isIdentifier(n) && n.text === 'arguments')
      || (!scope.isFunctionLike(n) && Boolean(ts.forEachChild(n, usesArguments)));
    const restAt = fn.parameters.findIndex((q) => q.dotDotDotToken);
    if (fn.body && usesArguments(fn.body)) return false;
    return !(restAt >= 0 && index >= restAt);
  }

  /**
   * True when a project function's parameter at `index` only reads what it is given: it is
   * destructured, or used only to read members, and nothing it hands on is changed either.
   * @param {import('typescript').SignatureDeclaration} fn
   * @param {number} index
   * @returns {boolean}
   */
  onlyReads(fn, index) {
    if (!fn || !fn.parameters || index < 0) return false;
    const key = `${fn.pos}:${index}`;
    const file = fn.getSourceFile();
    if (!this._onlyReads) this._onlyReads = new WeakMap();
    let perFile = this._onlyReads.get(file);
    if (!perFile) this._onlyReads.set(file, (perFile = new Map()));
    if (perFile.has(key)) return perFile.get(key);
    perFile.set(key, false);   // a cycle (a function handing the value back to itself) counts as a change
    const usesArguments = (n) => (ts.isIdentifier(n) && n.text === 'arguments')
      || (!scope.isFunctionLike(n) && Boolean(ts.forEachChild(n, usesArguments)));
    const restAt = fn.parameters.findIndex((q) => q.dotDotDotToken);
    let ok;
    if (fn.body && usesArguments(fn.body)) ok = false;
    else if (restAt >= 0 && index >= restAt) ok = false;
    else if (index >= fn.parameters.length) ok = true;
    else {
      const param = fn.parameters[index];
      ok = ts.isIdentifier(param.name) ? !this.nameChanged(param.name) : !this.patternNamesChanged(param.name);
    }
    perFile.set(key, ok);
    return ok;
  }

  /**
   * True when code may change the object held by any name a binding pattern declares.
   * @param {import('typescript').BindingName} name
   * @returns {boolean}
   */
  patternNamesChanged(name) {
    if (ts.isIdentifier(name)) return this.nameChanged(name);
    return name.elements.some((el) => !ts.isOmittedExpression(el) && this.patternNamesChanged(el.name));
  }

  /**
   * True when code may change the object (or array) a declared name holds.
   * @param {import('typescript').Identifier} id  the declaration's name
   * @returns {boolean}
   */
  nameChanged(id) {
    const d = scope.lookup(id, id.text);
    if (!d) return true;
    if (!d._mutations) d._mutations = this.mutationsOf(d);
    return d._mutations.all || d._mutations.method || d._mutations.keys.size > 0 || Boolean(d._mutations.methodKeys && d._mutations.methodKeys.size);
  }

  /**
   * How storing a value in a new array or object literal may change it: through the binding
   * that holds the new literal, or the call it is passed to; a literal returned or used in
   * other ways is a read.
   * @param {import('typescript').Node} container  the outermost literal
   * @param {object} ctx
   * @returns {{kind: 'change', node: object, reason: string}|null}
   */
  containerChange(container, ctx) {
    let top = container;
    while (top.parent && (ts.isParenthesizedExpression(top.parent) || ts.isNonNullExpression(top.parent) || ts.isAsExpression(top.parent))) top = top.parent;
    const p = top.parent;
    if (!p) return null;
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && (p.arguments || []).includes(top)) return this.argumentChange(p, top, ctx);
    if (ts.isVariableDeclaration(p) && p.initializer === top) {
      const changed = ts.isIdentifier(p.name) ? this.nameChanged(p.name) : this.patternNamesChanged(p.name);
      return changed ? { kind: 'change', node: p, reason: 'may be changed through another name' } : null;
    }
    if (ts.isBinaryExpression(p) && p.right === top && p.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && !modules.isModuleExports(unwrap(p.left)) && modules.cjsMemberName(unwrap(p.left)) === null) {
      return { kind: 'change', node: p, reason: 'may be changed through another name' };
    }
    return null;
  }
}

const NOPE = Symbol('not a primitive');

/**
 * The outermost array or object literal a value is stored in as an element or a property value
 * (`[X]`, `{ k: X }`, `{ X }`, nested), or null.
 * @param {import('typescript').Node} top
 * @returns {import('typescript').Node|null}
 */
function containerOf(top) {
  let cur = top;
  let found = null;
  for (;;) {
    const p = cur.parent;
    if (!p) break;
    if (ts.isArrayLiteralExpression(p) && p.elements.includes(cur)) { found = p; cur = p; continue; }
    if ((ts.isPropertyAssignment(p) && p.initializer === cur) || (ts.isShorthandPropertyAssignment(p) && p.name === cur)) {
      found = p.parent;
      cur = p.parent;
      continue;
    }
    if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p)) { cur = p; continue; }
    break;
  }
  return found;
}

/**
 * Source text shortened for a reason.
 * @param {string} t
 * @returns {string}
 */
function shortText(t) {
  const one = t.replace(/\s+/g, ' ');
  return one.length > 50 ? `${one.slice(0, 47)}...` : one;
}

/**
 * The text of a string value when it is fully known text, else null.
 * @param {object} v
 * @returns {string|null}
 */
function textOf(v) {
  if (!v) return null;
  if (v.k === 'file') return v.value;
  if (v.k !== 'str') return null;
  let out = '';
  for (const s of v.segs) {
    if (s.type !== 'text') return null;
    out += s.value;
  }
  return out;
}

/**
 * A member key from a value (string or number), or null.
 * @param {object} v
 * @returns {string|null}
 */
function keyOf(v) {
  if (v.k === 'num') return v.str;
  return textOf(v);
}

/**
 * Truthiness of a known value, or null when unknown.
 * @param {object} v
 * @returns {boolean|null}
 */
function truthiness(v) {
  switch (v.k) {
    case 'bool': return v.b;
    case 'null': case 'undef': case 'missing': return false;
    case 'num': return !(v.n === 0 || Number.isNaN(v.n)) || (v.str !== '0' && v.str !== 'NaN' && Number.isNaN(v.n));
    case 'str': { const t = textOf(v); if (t !== null) return t.length > 0; return v.segs.some((s) => s.type === 'text' && s.value.length) ? true : null; }
    case 'file': return v.value.length > 0;
    case 'obj': case 'arr': case 'fn': case 'class': case 'inst': case 'promise': return true;
    default: return null;
  }
}

function conditionKey(node, ctx, depth = 0) {
  const n = unwrap(node);
  if (depth < 8 && ts.isIdentifier(n)) {
    const d = scope.lookup(n, n.text);
    if (d && !scope.writesTo(d).length) {
      const thunk = d.kind === 'param' && ctx.env && ctx.env.get(d.decl);
      if (thunk && thunk.node && thunk.ctx) return conditionKey(thunk.node, thunk.ctx, depth + 1);
      if (['const', 'param'].includes(d.kind)) return `condition:${ctx.fi.rel}:${d.decl.pos}:${d.name}`;
    }
  }
  return `${ctx.variantScope || ''}:${ctx.fi.rel}:${n.getStart(ctx.fi.sf)}`;
}

/**
 * For a ?? b: true when a is null/undefined (take b), false when a is known non-nullish.
 * @param {object} v
 * @returns {boolean|null}
 */
function nullishKnown(v) {
  if (v.k === 'null' || v.k === 'undef' || v.k === 'missing') return true;
  if (['str', 'file', 'num', 'bool', 'obj', 'arr', 'fn', 'class', 'inst'].includes(v.k)) return false;
  return null;
}

/**
 * The parameter dependencies a value carries (for wrapper discovery).
 * @param {object} v
 * @returns {Array<object>}
 */
function depsOf(v) {
  if (!v) return [];
  if (v.k === 'param') return [{ decl: v.decl, fn: v.fn, fi: v.fi }];
  if (v.k === 'unknown') return v.deps || [];
  if (v.k === 'str') return v.segs.flatMap((s) => s.deps || []);
  if (v.k === 'promise') return depsOf(v.of);
  return [];
}

/**
 * A JSON value's member (JSON imports).
 * @param {object} obj
 * @param {string} key
 * @returns {object}
 */
function jsonMember(obj, key) {
  const d = obj.data;
  if (d === null || typeof d !== 'object' || !Object.prototype.hasOwnProperty.call(d, key)) return { k: 'missing' };
  return jsonToValue(d[key], obj);
}

/**
 * Converts parsed JSON data into a value (strings are exact but read-only).
 * @param {any} data
 * @param {object} from  the json value (for the source range)
 * @returns {object}
 */
function jsonToValue(data, from) {
  if (typeof data === 'string') {
    return str([{ type: 'text', value: data, ...from.where, lit: null, editable: false, readonlyReason: `from ${from.rel}, a JSON file` }]);
  }
  if (typeof data === 'number') return { k: 'num', n: data, str: String(data) };
  if (typeof data === 'boolean') return { k: 'bool', b: data };
  if (data === null) return { k: 'null' };
  return { k: 'json', data, rel: from.rel, where: from.where };
}

/**
 * The block whose statements a binding's writes must sit in for the straight-line rule.
 * @param {object} d
 * @returns {import('typescript').Node|null}
 */
function declaringBlock(d) {
  if (d.kind === 'param') return d.fn && d.fn.body && ts.isBlock(d.fn.body) ? d.fn.body : null;
  const decl = d.decl;
  const list = decl && decl.parent;
  const stmt = list && list.parent;
  if (!stmt || !ts.isVariableStatement(stmt)) return null;
  const block = stmt.parent;
  if (ts.isBlock(block) || ts.isSourceFile(block) || ts.isModuleBlock(block) || ts.isCaseClause(block) || ts.isDefaultClause(block)) return block;
  return null;
}

/**
 * True when `this` is the class itself: inside a static method, accessor or block, or a static
 * field's initializer (arrow functions keep the `this` around them).
 * @param {import('typescript').Node} thisNode
 * @returns {boolean}
 */
function staticThis(thisNode) {
  for (let p = thisNode.parent; p; p = p.parent) {
    if (ts.isArrowFunction(p)) continue;
    if (ts.isClassStaticBlockDeclaration(p)) return true;
    if (ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isPropertyDeclaration(p)
      || ts.isConstructorDeclaration(p)) {
      return (ts.getModifiers(p) || []).some((x) => x.kind === ts.SyntaxKind.StaticKeyword);
    }
    if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassLike(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

/**
 * True when there is a function boundary between a use and the declaring block.
 * @param {import('typescript').Node} node
 * @param {import('typescript').Node} block
 * @returns {boolean}
 */
function crossesFunction(node, block) {
  for (let n = node.parent; n && n !== block; n = n.parent) if (scope.isFunctionLike(n)) return true;
  return false;
}

/**
 * True when a var binding without initializer could carry a value across loop iterations.
 * @param {import('typescript').Node} block
 * @param {object} d
 * @returns {boolean}
 */
function loopAround(block, d) {
  if (d.kind !== 'var' || d.init) return false;
  for (let n = block.parent; n && !scope.isFunctionLike(n) && !ts.isSourceFile(n); n = n.parent) {
    if (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) return true;
  }
  return false;
}

/**
 * Binds a function's parameters to call arguments (thunks evaluated lazily in the caller).
 * @param {Map} env
 * @param {import('typescript').SignatureDeclaration} fn
 * @param {readonly import('typescript').Expression[]} args
 * @param {object} callerCtx
 */
function bindArguments(env, fn, args, callerCtx) {
  let spreadSeen = false;
  fn.parameters.forEach((p, i) => {
    if (spreadSeen || (args[i] && ts.isSpreadElement(args[i]))) { spreadSeen = true; env.set(p, { value: unknown(R.spreadArgs, args[i] || p, callerCtx) }); return; }
    if (p.dotDotDotToken) { env.set(p, { value: unknown(R.spreadArgs, p, callerCtx) }); return; }
    if (i >= args.length) { env.set(p, { missing: true }); return; }
    env.set(p, { node: args[i], ctx: callerCtx });
  });
}

/**
 * The expression a simple helper returns: an arrow's expression body, or a block of const/let
 * declarations ending in one return. A statement that sets one member of an object declared
 * there (`svc.client = new OpenAI(...)`) is allowed too: the change rules then treat that member
 * as changed, and the object's other members stay readable. Null for anything with branches or
 * other statements.
 * @param {import('typescript').SignatureDeclaration} fn
 * @returns {import('typescript').Expression|null}
 */
function simpleBody(fn, allowConditional = false) {
  if (!fn.body) return null;
  if (hasBranch(fn.body, allowConditional)) return null;
  if (!ts.isBlock(fn.body)) return fn.body;
  const sts = fn.body.statements;
  if (!sts.length) return null;
  const last = sts[sts.length - 1];
  if (!ts.isReturnStatement(last) || !last.expression) return null;
  const locals = new Set();
  for (const st of sts.slice(0, -1)) {
    if (ts.isVariableStatement(st) && st.declarationList.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) {
      for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) locals.add(d.name.text);
      continue;
    }
    if (ts.isExpressionStatement(st) && ts.isCallExpression(st.expression) && /^console\./.test(st.expression.expression.getText())) continue;
    if (ts.isExpressionStatement(st) && isLocalMemberWrite(st.expression, locals)) continue;
    return null;
  }
  return last.expression;
}

/**
 * True when code holds a branch: an if, switch, loop, try, a conditional (a ? b : c) or a
 * short-circuit operator (&&, ||, ??), in nested functions too (SPEC 5: a simple helper has none).
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function hasBranch(node, allowConditional = false) {
  const K = ts.SyntaxKind;
  let found = false;
  const visit = (n) => {
    if (found) return;
    switch (n.kind) {
      case K.IfStatement: case K.SwitchStatement: case K.ForStatement: case K.ForInStatement: case K.ForOfStatement:
      case K.WhileStatement: case K.DoStatement: case K.TryStatement:
        found = true; return;
      case K.ConditionalExpression:
        if (!allowConditional) { found = true; return; }
        break;
      case K.BinaryExpression: {
        const op = n.operatorToken.kind;
        if (op === K.AmpersandAmpersandToken || op === K.BarBarToken || op === K.QuestionQuestionToken
          || op === K.AmpersandAmpersandEqualsToken || op === K.BarBarEqualsToken || op === K.QuestionQuestionEqualsToken) { found = true; return; }
        break;
      }
      default: break;
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/**
 * True when the binding holds an object literal (or Object.freeze of one) whose member `key` is
 * certainly a function that cannot reach the object through `this`: an arrow function, or a
 * method or function expression whose body never uses `this`. False when the member is missing,
 * may come from a spread or computed key, or is anything else.
 * @param {object} d
 * @param {string} key
 * @returns {boolean}
 */
function thisFreeMember(d, key) {
  if (!d.init || (d.path && d.path.length)) return false;
  let obj = unwrap(d.init);
  if (ts.isCallExpression(obj) && obj.expression.getText() === 'Object.freeze' && obj.arguments.length === 1) obj = unwrap(obj.arguments[0]);
  if (!ts.isObjectLiteralExpression(obj)) return false;
  let member = null;
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop) || !prop.name || ts.isComputedPropertyName(prop.name)) { member = null; continue; }
    if (modules.propName(prop.name) === key) member = prop;
  }
  if (!member) return false;
  if (ts.isMethodDeclaration(member)) return !usesThis(member.body);
  if (!ts.isPropertyAssignment(member)) return false;
  const fn = unwrap(member.initializer);
  if (ts.isArrowFunction(fn)) return true;
  if (ts.isFunctionExpression(fn)) return !usesThis(fn.body);
  return false;
}

/**
 * True when a function body uses `this` (or `super`) for itself: arrow functions inside it
 * share its `this`; other nested functions and classes have their own.
 * @param {import('typescript').Node} body
 * @returns {boolean}
 */
function usesThis(body) {
  if (!body) return false;
  const visit = (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) return true;
    if ((scope.isFunctionLike(n) && !ts.isArrowFunction(n)) || ts.isClassLike(n)) return false;
    return Boolean(ts.forEachChild(n, visit));
  };
  return Boolean(ts.forEachChild(body, visit));
}

/**
 * A string escaped for use inside a regular expression.
 * @param {string} s
 * @returns {string}
 */
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The name a module is imported by: the file name without its extension, or the folder name
 * for an index file.
 * @param {string} rel
 * @returns {string}
 */
function moduleStemOf(rel) {
  const parts = rel.split('/');
  const base = parts[parts.length - 1].replace(/\.[^.]+$/, '');
  if (base === 'index') return parts.length > 1 ? parts[parts.length - 2] : '';
  return base;
}

/** The number operators folded on two known numbers. */
const ARITHMETIC = {
  [ts.SyntaxKind.MinusToken]: (a, b) => a - b,
  [ts.SyntaxKind.AsteriskToken]: (a, b) => a * b,
  [ts.SyntaxKind.SlashToken]: (a, b) => a / b,
  [ts.SyntaxKind.PercentToken]: (a, b) => a % b,
  [ts.SyntaxKind.AsteriskAsteriskToken]: (a, b) => a ** b,
};

/**
 * The number a value certainly is, or null (a BigInt, or anything that is not a number).
 * @param {object} v
 * @returns {number|null}
 */
function plainNumber(v) {
  if (!v || v.k !== 'num') return null;
  if (Number.isNaN(v.n)) return v.str === 'NaN' ? NaN : null;
  return v.n;
}

/**
 * Why a `var` may not hold its initializer at a use, or null when it does. A var is hoisted to
 * its function, so one declared in a `for` header holds each loop value in turn, and one declared
 * inside a nested block (an if, a loop body, a case, a try) is set only when that block runs: it
 * is read only from later in that same block, in the same function.
 * @param {object} d  the var binding
 * @param {import('typescript').Identifier} id  the use
 * @returns {string|null}
 */
function varTiming(d, id) {
  const list = d.decl && d.decl.parent;
  if (!list || !ts.isVariableDeclarationList(list)) return null;
  const holder = list.parent;
  if (holder && (ts.isForStatement(holder) || ts.isForInStatement(holder) || ts.isForOfStatement(holder))) return R.loop;
  if (!holder || !ts.isVariableStatement(holder)) return null;
  const container = holder.parent;
  const home = ts.isSourceFile(container) || (ts.isBlock(container) && container.parent && scope.isFunctionLike(container.parent)
    && container.parent.body === container);
  if (home) return null;
  const sameFunction = scope.enclosingFunction(id) === scope.enclosingFunction(d.decl);
  if (sameFunction && scope.isInside(id, container) && id.pos >= holder.end) return null;
  return R.condition;
}

/**
 * True for `x.name = value`, where x is a const or let declared earlier in the same body.
 * @param {import('typescript').Expression} e
 * @param {Set<string>} locals
 * @returns {boolean}
 */
function isLocalMemberWrite(e, locals) {
  if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false;
  const left = e.left;
  return ts.isPropertyAccessExpression(left) && ts.isIdentifier(left.expression) && locals.has(left.expression.text);
}

/**
 * Trims the joined text of segments the way String.prototype.trim does, assuming values the
 * code fills in are not blank at the edges: leading/trailing text segments lose their
 * whitespace (their literal sub-range shrinks), up to the first placeholder.
 * @param {object[]} segs
 * @param {'start'|'end'|'both'} side
 * @returns {object[]}
 */
function trimSegments(segs, side) {
  const out = segs.map((s) => ({ ...s }));
  // JS regex \s is exactly the set String.prototype.trim removes (WhiteSpace and LineTerminator)
  const ws = /\s/;
  const cut = out.map((s) => (s.type === 'text' ? { a: 0, b: s.value.length, start: false, end: false } : null));
  if (side === 'start' || side === 'both') {
    for (let i = 0; i < out.length && cut[i]; i++) {
      let k = 0;
      while (k < out[i].value.length && ws.test(out[i].value[k])) k++;
      Object.assign(cut[i], { a: k, start: true });
      if (k < out[i].value.length) break;
    }
  }
  if (side === 'end' || side === 'both') {
    for (let i = out.length - 1; i >= 0 && cut[i]; i--) {
      let k = cut[i].b;
      while (k > cut[i].a && ws.test(out[i].value[k - 1])) k--;
      Object.assign(cut[i], { b: k, end: true });
      if (k > cut[i].a) break;
    }
  }
  out.forEach((s, i) => {
    const c = cut[i];
    if (c && (c.start || c.end)) shrink(s, c.a, c.b, c.start && c.end ? 'both' : c.start ? 'start' : 'end');
  });
  return out;
}

/**
 * Narrows a text segment to value[a, b), moving its literal content range with the value map,
 * and records the trim step so an edit must keep the edge non-blank.
 * @param {object} s
 * @param {number} a
 * @param {number} b
 * @param {'start'|'end'|'both'} side
 */
function shrink(s, a, b, side) {
  if (a === 0 && b === s.value.length) {
    if (s.lit && !s.lit.readonly) s.lit = withStep(s.lit, { t: 'trim', side });
    return;
  }
  const value = s.value.slice(a, b);
  if (s.lit && s.lit.kind !== 'file' && s.map && !s.lit.js.steps.length && strings.isBoundary({ value: s.value, map: s.map }, a)
    && strings.isBoundary({ value: s.value, map: s.map }, b)) {
    const cs = s.lit.cs + s.map[a];
    const ce = s.lit.cs + s.map[b];
    s.lit = withStep({ ...s.lit, cs, ce, js: { ...s.lit.js, sub: true } }, { t: 'trim', side });
    s.map = s.map.slice(a, b + 1).map((x) => x - s.map[a]);
    s.value = value;
    return;
  }
  s.value = value;
  s.lit = null;
  s.map = null;
  s.editable = false;
  s.readonlyReason = s.readonlyReason || 'trimmed by .trim(); edit it in the code';
}

/**
 * Adds a step to a literal's js.steps (copy).
 * @param {object} lit
 * @param {object} step
 * @returns {object}
 */
function withStep(lit, step) {
  return { ...lit, js: { ...lit.js, steps: lit.js.steps.concat([step]) }, transforms: lit.transforms.concat([step.t === 'trim' ? 'trim' : step.t]) };
}

/**
 * True for a value the sentinel assumption covers: one line, not blank at the edges, no backslash.
 * @param {string} t
 * @returns {boolean}
 */
function isNeutralValue(t) {
  return t.length > 0 && !/[\n\r\u2028\u2029\\]/.test(t) && !/^\s|\s$/.test(t);
}

/**
 * Which tag a package value is: { kind: 'tag', tag } for a tag function, { kind: 'string' } for
 * outdent.string, { kind: 'withOptions', tag } for dedent.withOptions / outdent itself called
 * with options. Null for anything else.
 * @param {object} v  { pkg, sub, path }
 * @returns {object|null}
 */
function tagOfPackageValue(v) {
  const p = v.path || [];
  const sub = v.sub || '';
  if (v.pkg === 'dedent' && (sub === '' || sub === 'macro')) {
    if (p.length === 0 || (p.length === 1 && p[0] === 'default')) return { kind: 'tag', tag: 'dedent' };
    if (p[p.length - 1] === 'withOptions' && p.length <= 2) return { kind: 'withOptions', tag: 'dedent' };
    return null;
  }
  if (v.pkg === 'ts-dedent' && sub === '') {
    if (p.length === 0 || (p.length === 1 && (p[0] === 'dedent' || p[0] === 'default'))) return { kind: 'tag', tag: 'ts-dedent' };
    return null;
  }
  if (v.pkg === 'outdent' && sub === '') {
    const q = p.filter((x) => x !== 'default' && x !== 'outdent');
    if (q.length === 0) return { kind: 'tag', tag: 'outdent' };
    if (q.length === 1 && q[0] === 'string') return { kind: 'string', tag: 'outdent' };
    return null;
  }
  if (v.pkg === 'common-tags') {
    const fromSub = /^(?:lib|es|dist)\/([A-Za-z]+)(?:\/index(?:\.js)?)?$/.exec(sub);
    if (fromSub && COMMON_TAG_NAMES.has(fromSub[1]) && (p.length === 0 || (p.length === 1 && p[0] === 'default'))) return { kind: 'tag', tag: fromSub[1] };
    if (sub === '' && p.length === 1 && COMMON_TAG_NAMES.has(p[0])) return { kind: 'tag', tag: p[0] };
    return null;
  }
  return null;
}

/**
 * True for a TypeScript ambient declaration (`declare const`, `declare class`, inside a
 * `declare module` / `declare global`, or in a .d.ts file): it describes a value that lives
 * elsewhere, so the code holds no value for it.
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function isAmbient(node) {
  for (let n = node; n; n = n.parent) {
    if (ts.isSourceFile(n)) return Boolean(n.isDeclarationFile);
    if (ts.canHaveModifiers(n) && (ts.getModifiers(n) || []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return true;
  }
  return false;
}

/**
 * True when a class's constructor declares `key` as a TypeScript parameter property
 * (constructor(private key = ...), public / protected / readonly / override): the object gets the
 * constructor's argument as that member.
 * @param {import('typescript').ClassLikeDeclaration} cls
 * @param {string} key
 * @returns {boolean}
 */
function parameterProperty(cls, key) {
  for (const m of cls.members) {
    if (!ts.isConstructorDeclaration(m)) continue;
    for (const p of m.parameters) {
      if (ts.isParameterPropertyDeclaration(p, m) && ts.isIdentifier(p.name) && p.name.text === key) return true;
    }
  }
  return false;
}

/**
 * True when code inside the class can set members it does not name: Object.assign(this, ...),
 * Object.defineProperty / defineProperties(this, ...), this[expr] = ... (Class instead of this for
 * static members). Then no member's value is known from the class body alone.
 * @param {import('typescript').ClassLikeDeclaration} cls
 * @param {boolean} isStatic
 * @returns {boolean}
 */
function setsAnyMember(cls, isStatic) {
  let cached = SETS_ANY_MEMBER.get(cls);
  if (!cached) SETS_ANY_MEMBER.set(cls, (cached = {}));
  if (cached[isStatic] === undefined) cached[isStatic] = findsAnyMemberWrite(cls, isStatic);
  return cached[isStatic];
}

// setsAnyMember results per class node (parse trees are cached, so a class is checked once)
const SETS_ANY_MEMBER = new WeakMap();

/**
 * The walk behind setsAnyMember.
 * @param {import('typescript').ClassLikeDeclaration} cls
 * @param {boolean} isStatic
 * @returns {boolean}
 */
function findsAnyMemberWrite(cls, isStatic) {
  const isTarget = (e) => {
    const t = unwrap(e);
    if (!isStatic) return t.kind === ts.SyntaxKind.ThisKeyword;
    return ts.isIdentifier(t) && Boolean(cls.name) && t.text === cls.name.text;
  };
  let found = false;
  const visit = (n) => {
    if (found) return;
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression)
      && n.expression.expression.text === 'Object' && ['assign', 'defineProperty', 'defineProperties'].includes(n.expression.name.text)
      && n.arguments[0] && isTarget(n.arguments[0])) {
      found = true;
      return;
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      const left = unwrap(n.left);
      if (ts.isElementAccessExpression(left) && isTarget(left.expression) && !ts.isStringLiteralLike(left.argumentExpression)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  for (const m of cls.members) visit(m);
  return found;
}

/**
 * True when the first ${} of an outdent template is outdent itself, as the package tests it
 * (values[0] === outdent || values[0] === defaultOutdent): the default export, or the same
 * configured instance as the tag.
 * @param {import('typescript').Expression} tagExpr
 * @param {import('typescript').Expression} sub0
 * @param {object} v0  the first substitution's value
 * @returns {boolean}
 */
function isOutdentSelf(tagExpr, sub0, v0) {
  if (v0.k === 'pkg') {
    const t = tagOfPackageValue(v0);
    return Boolean(t && t.kind === 'tag' && t.tag === 'outdent');
  }
  if (v0.k !== 'tagfn' || v0.tag !== 'outdent') return false;
  const a = unwrap(tagExpr);
  const b = unwrap(sub0);
  if (!ts.isIdentifier(a) || !ts.isIdentifier(b)) return false;
  const da = scope.lookup(a, a.text);
  return Boolean(da && da === scope.lookup(b, b.text));
}

/**
 * The binding that holds an object literal (const X = {...}), if any.
 * @param {import('typescript').ObjectLiteralExpression} obj
 * @returns {object|undefined}
 */
function objectBinding(obj) {
  const p = obj.parent;
  if (p && ts.isVariableDeclaration(p) && p.initializer === obj && ts.isIdentifier(p.name)) {
    return scope.lookup(p.name, p.name.text) || undefined;
  }
  return undefined;
}

/**
 * The identifier an expression is rooted at (p in p, p.name, p.trim(), p[0]), or null.
 * @param {import('typescript').Expression} e
 * @returns {import('typescript').Identifier|null}
 */
function rootIdentifier(e) {
  let n = unwrap(e);
  for (;;) {
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) { n = unwrap(n.expression); continue; }
    if (ts.isCallExpression(n) && (ts.isPropertyAccessExpression(unwrap(n.expression)))) { n = unwrap(unwrap(n.expression).expression); continue; }
    break;
  }
  return ts.isIdentifier(n) ? n : null;
}

/**
 * True for a name or a property path (a, a.b, a['b'], this.a, a!.b), with no call, operator or
 * condition in it.
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function isPlainPath(node) {
  let n = unwrap(node);
  for (;;) {
    if (ts.isPropertyAccessExpression(n)) { n = unwrap(n.expression); continue; }
    if (ts.isElementAccessExpression(n) && (ts.isStringLiteralLike(n.argumentExpression) || ts.isNumericLiteral(n.argumentExpression))) { n = unwrap(n.expression); continue; }
    break;
  }
  return ts.isIdentifier(n) || n.kind === ts.SyntaxKind.ThisKeyword;
}

/**
 * A path written as text: relative (to the folder the app runs in, taken as the project root),
 * or null when absolute (outside what the scanner can read).
 * @param {string} t
 * @returns {{rel: string}|null}
 */
function plainPath(t) {
  if (path.posix.isAbsolute(t) || /^[a-zA-Z]:[\\/]/.test(t) || t.startsWith('\\\\')) return null;
  return { rel: t.replace(/\\/g, '/') };
}

module.exports = {
  Evaluator,
  unwrap,
  unknown,
  textOf,
  depsOf,
  isStringValue,
  tagOfPackageValue,
  trimSegments,
  simpleBody,
  conditionKey,
  bindArguments,
  FETCH_PACKAGES,
  MAX_DEPTH,
};
