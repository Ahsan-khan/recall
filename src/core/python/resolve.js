'use strict';

// The evaluator: turns Python expressions into abstract values ("AV"), following SPEC 5.
// Text values are Vals (values.js). Anything that cannot be read exactly becomes a dynamic
// value with a short plain reason; nothing is guessed.
//
// AV kinds:
//   str { val }            text
//   dict { node?, entries, ctx }   list { node?, items, ctx, tuple }
//   param { fn, name, path }       a parameter of fn with no known argument
//   self { cls } / class { scope } / instance { cls, ctor }
//   func { scope, defCtx, bound? } / module { name, rel?, dir? } / ext { qual }
//   file { path, mode, encoding, newline, node } / path { anchor, rel }
//   call { node, qual, args, ctx }  a call whose result is not text we can read
//   none / num / bool / coro { av } / enum { ... } / dyn { reason }

const { readString, decodePiece, fieldText } = require('./literals');
const V = require('./values');
const { OffsetMap } = require('./offsets');
const { innermostBlock, loopsAround, contains, scopeOfNode } = require('./scopes');
const { MutationAnalyzer } = require('./mutation');
const { labelForExpr, escapeRegExp } = require('./util');
const { joinRel, posixDir } = require('./project');

const MAX_DEPTH = 12;

// Python's builtins (3.12): a name bound only under a condition may fall back to one of these.
const BUILTIN_NAMES = new Set([
  'abs', 'aiter', 'all', 'anext', 'any', 'ascii', 'bin', 'bool', 'breakpoint', 'bytearray', 'bytes',
  'callable', 'chr', 'classmethod', 'compile', 'complex', 'copyright', 'credits', 'delattr', 'dict', 'dir',
  'divmod', 'enumerate', 'eval', 'exec', 'exit', 'filter', 'float', 'format', 'frozenset', 'getattr',
  'globals', 'hasattr', 'hash', 'help', 'hex', 'id', 'input', 'int', 'isinstance', 'issubclass', 'iter',
  'len', 'license', 'list', 'locals', 'map', 'max', 'memoryview', 'min', 'next', 'object', 'oct', 'open',
  'ord', 'pow', 'print', 'property', 'quit', 'range', 'repr', 'reversed', 'round', 'set', 'setattr',
  'slice', 'sorted', 'staticmethod', 'str', 'sum', 'super', 'tuple', 'type', 'vars', 'zip',
  '__build_class__', '__debug__', '__doc__', '__import__', '__loader__', '__name__', '__package__', '__spec__',
]);
const CASE_METHODS = new Set(['upper', 'lower', 'title', 'capitalize', 'casefold', 'swapcase', 'center', 'ljust', 'rjust', 'zfill', 'expandtabs', 'translate', 'removeprefix', 'removesuffix']);
// str methods that return text: on an unreadable value, the result is unreadable for the same reason
const DYN_STR_METHODS = new Set([...CASE_METHODS, 'strip', 'lstrip', 'rstrip', 'replace', 'format', 'format_map']);
const SAFE_DECORATORS = new Set(['staticmethod', 'classmethod', 'cache', 'lru_cache', 'functools.cache', 'functools.lru_cache', 'cached_property', 'functools.cached_property', 'wraps']);

/**
 * A dynamic value with a short plain reason.
 * @param {string} reason
 * @param {object} [node]  the expression it stands for
 * @param {object} [extra]
 */
function dyn(reason, node, extra) {
  return { k: 'dyn', reason, node, ...extra };
}

/**
 * A placeholder atom that names the function parameter its value comes from (SPEC 5 wrappers).
 * @param {object} atom
 * @param {{ fn: object, name: string, path: string }} p  a param AV
 * @returns {object}
 */
function withParam(atom, p) {
  return { ...atom, param: { fn: p.fn, name: p.name, path: p.path } };
}

/**
 * Extra fields for a dynamic value computed from a Val that depends on function parameters (a
 * transform or field split that could not be read exactly): the parameters, so the function stays
 * a wrapper candidate and its callers' arguments can make the value readable (SPEC 5 wrappers).
 * @param {Array} val
 * @returns {object|undefined}
 */
function paramsExtra(val) {
  const params = V.paramsIn(val);
  return params.length ? { params } : undefined;
}

let envIds = 0;

/**
 * Returns a ctx in which the parameters of `scope` have the given values.
 * @param {object} ctx
 * @param {object} scope
 * @param {Map<string, object>} vars  name -> { node, ctx } | { av }
 */
function withEnv(ctx, scope, vars) {
  const envs = new Map(ctx.envs || []);
  envIds++;
  envs.set(scope, { id: envIds, vars });
  return { ...ctx, envs, envKey: (ctx.envKey || '') + '/' + envIds };
}

/** A fresh evaluation context: no parameter values, depth 0. */
function rootCtx() {
  return { envs: null, envKey: '', depth: 0, stack: new Set() };
}

function srcOf(mod, node) {
  return { mod, start: node.startIndex, end: node.endIndex };
}

/** The dotted name of a decorator ("agent.system_prompt" for @agent.system_prompt(...)). @param {object} dec */
/**
 * True for a method decorated @classmethod.
 * @param {object} scope
 * @returns {boolean}
 */
function isClassMethod(scope) {
  return Boolean(scope && scope.kind === 'function' && scope.parent && scope.parent.kind === 'class'
    && (scope.decorators || []).some((d) => decoratorName(d) === 'classmethod'));
}

/**
 * For setattr(self, name, value) or object.__setattr__(self, name, value): { name } (null when the
 * name is not a string literal); null for any other call.
 * @param {object} call  a call node
 * @param {string} selfName
 * @returns {{name: string|null}|null}
 */
function selfSetattr(call, selfName) {
  const fn = call.childForFieldName('function');
  if (!fn || !['setattr', 'object.__setattr__'].includes(fn.text)) return null;
  const args = (call.childForFieldName('arguments') || { namedChildren: [] }).namedChildren;
  if (args.length < 2 || args[0].type !== 'identifier' || args[0].text !== selfName) return null;
  const key = args[1];
  const simple = key.type === 'string' && key.namedChildren.every((c) => c.type !== 'interpolation') && /^['"][A-Za-z_][A-Za-z0-9_]*['"]$/.test(key.text);
  return { name: simple ? key.text.slice(1, -1) : null };
}

/** Class decorators that leave the class and how its objects are made as they are. */
const SAFE_CLASS_DECORATORS = new Set(['functools.total_ordering', 'typing.final', 'typing_extensions.final', 'enum.unique',
  'typing.runtime_checkable', 'typing_extensions.runtime_checkable', 'enum.verify']);

/** Base classes from outside the project whose __init__ sets no attributes. */
const SAFE_BASES = new Set(['builtins.object', 'abc.ABC', 'typing.Generic', 'typing.Protocol', 'typing_extensions.Protocol']);

/** The reason for a mutable default the function changes. */
const SHARED_DEFAULT = 'a default list or dict shared by every call, changed by earlier calls';

/** Constructors whose result is a new mutable container. */
const MUTABLE_MAKERS = new Set(['list', 'dict', 'set', 'bytearray', 'collections.deque', 'deque', 'collections.defaultdict',
  'defaultdict', 'collections.OrderedDict', 'OrderedDict', 'collections.Counter', 'Counter']);

/**
 * True when a default value expression makes a mutable container: a list, dict or set display or
 * comprehension, or a call of list(), dict(), deque()...
 * @param {object} node
 * @returns {boolean}
 */
function isMutableDefault(node) {
  if (['list', 'dictionary', 'set', 'list_comprehension', 'dictionary_comprehension', 'set_comprehension'].includes(node.type)) return true;
  if (node.type !== 'call') return false;
  const fn = node.childForFieldName('function');
  return Boolean(fn && MUTABLE_MAKERS.has(fn.text));
}

/**
 * How a star import reads in a reason: "from defaults import *".
 * @param {object} b  a star binding
 * @returns {string}
 */
function starText(b) {
  return 'from ' + '.'.repeat(b.imp.level || 0) + (b.imp.module || '') + ' import *';
}

function decoratorName(dec) {
  const expr = dec.namedChildren[0];
  if (!expr) return '';
  const target = expr.type === 'call' ? expr.childForFieldName('function') : expr;
  return target ? target.text : '';
}

/** Parsed call arguments. */
function parseArgs(argsNode) {
  const out = { positional: [], keywords: new Map(), starArgs: [], kwSplats: [], node: argsNode, generator: false };
  if (!argsNode) return out;
  if (argsNode.type === 'generator_expression') { out.generator = true; out.positional.push(argsNode); return out; }
  for (const c of argsNode.namedChildren) {
    if (c.type === 'comment') continue;
    if (c.type === 'keyword_argument') {
      const name = c.childForFieldName('name');
      const value = c.childForFieldName('value');
      if (name && value) out.keywords.set(name.text, value);
    } else if (c.type === 'list_splat') {
      out.starArgs.push(c.namedChildren[0]);
      out.positional.push({ splat: c.namedChildren[0] });
    } else if (c.type === 'dictionary_splat') {
      out.kwSplats.push(c.namedChildren[0]);
    } else {
      out.positional.push(c);
    }
  }
  return out;
}

/** The entries of a dict literal: { keyNode, valueNode } or { splat }. @param {object} node */
function dictEntries(node) {
  const entries = [];
  for (const c of node.namedChildren) {
    if (c.type === 'pair') entries.push({ keyNode: c.childForFieldName('key'), valueNode: c.childForFieldName('value') });
    else if (c.type === 'dictionary_splat') entries.push({ splat: c.namedChildren[0] });
  }
  return entries;
}

/** The items of a list or tuple literal: { node } or { splat }. @param {object} node */
function listItems(node) {
  const items = [];
  for (const c of node.namedChildren) {
    if (c.type === 'comment') continue;
    if (c.type === 'list_splat' || c.type === 'parenthesized_list_splat') items.push({ splat: c.namedChildren[0] || c });
    else items.push({ node: c });
  }
  return items;
}

class Evaluator {
  /** @param {import('./project').PyProject} pp */
  constructor(pp) {
    this.pp = pp;
    this.textMods = new Map();
    // set by the analyzer: (fnNode, callNode) -> reason when a call fetches a prompt from a registry
    this.remote = null;
    // set by the analyzer: callNode -> true when the call is an AI call of the catalog (it reads
    // the lists it is given and never changes them)
    this.isAiCall = null;
    // true only while tracing where a client object comes from (self.client = OpenAI() in __init__)
    this.followInit = false;
    this.mut = new MutationAnalyzer(this);
  }

  /** Runs fn while following self.X assignments in __init__ (receiver tracing only). */
  tracing(fn) {
    const before = this.followInit;
    this.followInit = true;
    try {
      return fn();
    } finally {
      this.followInit = before;
    }
  }

  rootCtx() {
    return rootCtx();
  }

  mod(node) {
    return this.pp.modOfNode(node);
  }

  scope(node) {
    const mod = this.mod(node);
    return scopeOfNode(node, mod.scopes) || mod.moduleScope;
  }

  moduleScopeOf(scope) {
    let s = scope;
    while (s.parent) s = s.parent;
    return s;
  }

  modOfScope(scope) {
    return this.mod(scope.node);
  }

  // -------------------------------------------------------------------------------------------
  // Expressions

  /**
   * Evaluates an expression node.
   * @param {object} node
   * @param {object} ctx
   * @returns {object} AV
   */
  expr(node, ctx) {
    if (!node) return dyn('missing value', node);
    switch (node.type) {
      case 'string': return this.stringLiteral(node, ctx);
      case 'concatenated_string': return this.concatenated(node, ctx);
      case 'parenthesized_expression': {
        const inner = node.namedChildren.filter((c) => c.type !== 'comment');
        return inner.length === 1 ? this.expr(inner[0], ctx) : dyn('not text', node);
      }
      case 'identifier': return this.name(node, ctx);
      case 'attribute': return this.attribute(node, ctx);
      case 'subscript': return this.subscript(node, ctx);
      case 'call': return this.call(node, ctx);
      case 'binary_operator': return this.binary(node, ctx);
      case 'dictionary': return { k: 'dict', node, entries: dictEntries(node), ctx };
      case 'list':
      case 'tuple':
      case 'expression_list': return { k: 'list', node, items: listItems(node), ctx, tuple: node.type !== 'list' };
      case 'none': return { k: 'none' };
      case 'true':
      case 'false': return { k: 'bool', v: node.type === 'true' };
      case 'integer':
      case 'float': return { k: 'num', text: node.text };
      case 'unary_operator': {
        const op = node.childForFieldName('operator');
        const arg = node.childForFieldName('argument');
        if (op && op.type === '-' && arg && arg.type === 'integer') return { k: 'num', text: '-' + arg.text };
        return dyn('a number, not text', node);
      }
      case 'conditional_expression': return dyn('depends on a condition', node);
      case 'boolean_operator': return dyn('depends on a condition', node);
      case 'not_operator':
      case 'comparison_operator': return dyn('a true/false value, not text', node);
      case 'list_comprehension':
      case 'set_comprehension':
      case 'dictionary_comprehension':
      case 'generator_expression': return dyn('built in a loop', node);
      case 'await': {
        const inner = node.namedChildren[0];
        const v = inner ? this.expr(inner, ctx) : null;
        if (v && v.k === 'coro') return v.av;
        return dyn('built by a function call', node);
      }
      case 'lambda': return { k: 'func', scope: this.mod(node).scopes.get(node.id), defCtx: ctx };
      case 'named_expression': return this.expr(node.childForFieldName('value'), ctx);
      case 'set': return dyn('a set, not text', node);
      default: return dyn('not text', node);
    }
  }

  /**
   * A string literal node, decoded exactly (cached per node). The f-string fields of the result
   * carry `ctx`, so a field whose expression is a constant can be read later (knownText).
   */
  stringLiteral(node, ctx) {
    const mod = this.mod(node);
    const key = 'str:' + node.startIndex + ':' + node.endIndex;
    let result = mod.cache.get(key);
    if (!result) {
      result = this.decodeStringNode(node, mod);
      mod.cache.set(key, result);
    }
    if (result.k !== 'str' || !result.val.some((a) => a.fieldNode)) return result;
    const c = ctx || rootCtx();
    const val = [];
    for (const a of result.val) {
      if (!a.fieldNode) { val.push(a); continue; }
      // {name} alone (no !r, :spec or =) inserts str(value) as it is
      val.push(...this.paramFieldAtoms({ ...a, ctx: c }, a.fieldNode, c, a.plainField));
    }
    return { k: 'str', val };
  }

  /**
   * A field (an f-string `{x}`, a `.format` field, a `%` field) whose value is a parameter of a
   * function: SPEC 5 wrappers and simple helpers.
   * - Without a value for the parameter, the placeholder names it, so its function is a wrapper
   *   candidate and each call of it is read with its own arguments.
   * - With the value a wrapper's or helper's caller gave it: a field that inserts the value as it is
   *   (`plain`: an f-string `{x}`, a `.format` field with no conversion, attribute or spec, a `%s`)
   *   becomes that text (str() of a str is the str itself); the caller's own parameter carries the
   *   chain on. A field that converts or formats the value keeps its placeholder (and the chain).
   * Anything else keeps the placeholder: its text is known only when the app runs.
   * @param {object} ph  the field's placeholder atom
   * @param {object} exprNode  the expression whose value the field inserts
   * @param {object} ctx
   * @param {boolean} plain  the field inserts str(value) unchanged
   * @returns {object[]} atoms
   */
  paramFieldAtoms(ph, exprNode, ctx, plain) {
    if (!exprNode || !this.rootIsParameter(exprNode)) return [ph];
    // the value without any caller's arguments (the same depth and cycle guard as the caller)
    const c = ctx || rootCtx();
    const free = this.expr(exprNode, { ...rootCtx(), depth: c.depth, stack: c.stack, windowEnds: c.windowEnds });
    if (free.k !== 'param') return [ph];
    const env = ctx && ctx.envs ? ctx.envs.get(free.fn) : null;
    if (!env || !env.vars.has(free.name)) return [withParam(ph, free)];
    const v = this.expr(exprNode, ctx);
    if (plain && v.k === 'str') return v.val;
    if (v.k === 'param') return plain ? this.toVal(v, exprNode, ctx) : [withParam(ph, v)];
    return [ph];
  }

  /**
   * The exact text of a value atom when the scanner knows it before the app runs: an f-string
   * field `{NAME}` (no conversion, format spec or `=`) whose expression is plain literal text.
   * Used only to decide whether a transform's result is exact; the atom stays a placeholder.
   * @param {object} atom
   * @returns {string|null}
   */
  knownText(atom) {
    if (!atom || atom.t !== 'ph' || atom.origin !== 'fstring' || !atom.fieldNode || !atom.plainField) return null;
    if (atom.knownValue !== undefined) return atom.knownValue;
    const ctx = atom.ctx || rootCtx();
    let text = null;
    if (ctx.depth < MAX_DEPTH) text = this.plainText(this.expr(atom.fieldNode, { ...ctx, depth: ctx.depth + 1 }));
    atom.knownValue = text;
    return text;
  }

  /** Options for values.js: how to read known values. */
  valueOpts() {
    return { known: (atom) => this.knownText(atom) };
  }

  decodeStringNode(node, mod) {
    const rs = readString(node, mod.text);
    if (!rs.ok) return dyn('a string Iris cannot read exactly (' + rs.reason + ')', node);
    const info = rs.info;
    if (info.flags.bytes) return dyn('bytes, not text', node);
    if (info.flags.t) return dyn('a t-string makes a Template object, not text', node);
    const kind = info.flags.f ? 'fstring-chunk' : 'string';
    const val = [];
    const readonly = mod.hasError ? 'this file has a syntax error near line ' + mod.errorLine + ', so its prompts are read-only until it is fixed' : null;
    for (const piece of info.pieces) {
      if (piece.kind === 'field') {
        const exprNode = piece.node.childForFieldName('expression');
        const expr = fieldText(piece.node, mod.text);
        // {name} alone (no !r, :spec or =) inserts str(value): its text is known when the value is
        const plainField = Boolean(exprNode) && !piece.node.childForFieldName('type_conversion')
          && !piece.node.childForFieldName('format_specifier') && expr.trim() === exprNode.text;
        val.push(V.phAtom({
          expr, label: labelForExpr(exprNode ? exprNode.text : expr), origin: 'fstring',
          src: { mod, start: piece.start, end: piece.end },
          fieldNode: exprNode || null, plainField,
        }));
        continue;
      }
      const d = decodePiece(mod.text, info, piece.start, piece.end);
      if (!d.ok) return dyn('a string Iris cannot read exactly (' + d.reason + ')', node);
      const chunk = V.makeChunk({ mod, info, kind, start: piece.start, end: piece.end, atEnd: piece.end === info.contentEnd });
      if (readonly) { chunk.editable = false; chunk.readonlyReason = readonly; }
      if (!d.holes.length) {
        val.push(V.textAtom(chunk, d.value, d.starts, d.ends));
        continue;
      }
      // unresolved \N{...}: the literal is read-only and each unknown character is dynamic
      let at = 0;
      let cut = piece.start;
      for (const h of d.holes) {
        const sub = V.subChunk(chunk, cut, h.start);
        sub.editable = false;
        sub.readonlyReason = 'this string has a named Unicode escape (\\N{' + h.name + '}) that Iris cannot read';
        if (h.at > at) val.push(V.textAtom(sub, d.value.slice(at, h.at), d.starts.slice(at, h.at), d.ends.slice(at, h.at)));
        val.push(V.dynAtom({ expr: '\\N{' + h.name + '}', reason: 'named Unicode escape', src: { mod, start: h.start, end: h.end } }));
        at = h.at;
        cut = h.end;
      }
      const tail = V.subChunk(chunk, cut, piece.end);
      tail.editable = false;
      tail.readonlyReason = 'this string has a named Unicode escape that Iris cannot read';
      if (at < d.value.length) val.push(V.textAtom(tail, d.value.slice(at), d.starts.slice(at), d.ends.slice(at)));
    }
    if (!info.pieces.length) {
      const chunk = V.makeChunk({ mod, info, kind, start: info.contentStart, end: info.contentEnd, atEnd: true });
      if (readonly) { chunk.editable = false; chunk.readonlyReason = readonly; }
      val.push(V.textAtom(chunk, '', new Int32Array(0), new Int32Array(0)));
    }
    return { k: 'str', val };
  }

  concatenated(node, ctx) {
    const val = [];
    for (const c of node.namedChildren) {
      if (c.type !== 'string') continue;
      const v = this.expr(c, ctx);
      val.push(...this.toVal(v, c, ctx));
    }
    return { k: 'str', val };
  }

  // -------------------------------------------------------------------------------------------
  // Names

  name(node, ctx) {
    return this.lookupName(node.text, node, this.scope(node), ctx);
  }

  lookupName(name, useNode, scope, ctx) {
    if (scope.kind !== 'module') {
      if (scope.globals.has(name)) return this.lookupIn(this.moduleScopeOf(scope), name, null, ctx, useNode);
      if (scope.nonlocals.has(name)) {
        for (let p = scope.parent; p; p = p.parent) {
          if ((p.kind === 'function' || p.kind === 'lambda') && p.get(name).length) return this.lookupIn(p, name, null, ctx, useNode);
        }
        return dyn('defined outside the files Iris read', useNode);
      }
    }
    if (scope.get(name).length) return this.lookupIn(scope, name, useNode, ctx, useNode);
    let use = useNode;
    let late = false;
    for (let s = scope; s.parent; s = s.parent) {
      if (s.kind === 'function' || s.kind === 'lambda') late = true;
      else if (!late) use = s.node;
      const p = s.parent;
      if (p.kind === 'class') continue;
      if (p.get(name).length) return this.lookupIn(p, name, late ? null : use, ctx, useNode);
    }
    const msc = this.moduleScopeOf(scope);
    const star = this.starValue(msc, name, useNode, ctx, useNode);
    if (star) return star;
    if (name === '__file__') return { k: 'path', anchor: 'abs', rel: this.modOfScope(scope).rel };
    return { k: 'ext', qual: 'builtins.' + name, builtin: true };
  }

  /**
   * The value node of the one unconditional assignment a local name refers to at `nameNode`
   * (`body = json.dumps(...)` for `body`), or null when there is no such single assignment in the
   * name's own scope.
   * @param {object|null} nameNode
   * @returns {object|null}
   */
  assignedNode(nameNode) {
    if (!nameNode || nameNode.type !== 'identifier') return null;
    const scope = this.scope(nameNode);
    if (scope.globals.has(nameNode.text) || scope.nonlocals.has(nameNode.text)) return null;
    const bs = scope.get(nameNode.text);
    if (!bs.length) return null;
    const pick = this.pickBinding(scope, bs, nameNode);
    if (pick.reason || pick.binding.kind !== 'assign' || !pick.binding.value || pick.binding.unpack) return null;
    if (scope.kind === 'module' && (this.globalWrites(scope).has(nameNode.text) || this.moduleWrites(scope, nameNode.text))) return null;
    return pick.binding.value;
  }

  lookupIn(scope, name, use, ctx, origUse) {
    const pick = this.pickBinding(scope, scope.get(name), use);
    if (pick.reason) return dyn(pick.reason, origUse);
    if (scope.kind === 'module') {
      const rebound = this.starRebinds(scope, name, pick.binding, use);
      if (rebound) return dyn(rebound, origUse);
      if (this.globalWrites(scope).has(name)) return dyn('assigned in more than one place', origUse);
      const w = this.moduleWrites(scope, name);
      if (w) return dyn(w, origUse);
    }
    const v = this.evalBinding(pick.binding, scope, ctx, origUse);
    // A list or dict is the same object under every name that holds it. The binding that made it
    // (its owner) checks every mention, including other names it is given to (mutation.js).
    if (!isContainer(v)) return v;
    if (v.owner) {
      // a parameter holding the caller's list: the function must not change it before the call
      if (pick.binding.kind === 'param' && v.owner !== pick.binding && !this.mut.nameReads(scope, name, null, 1, 'same')) {
        return dyn('changed by ' + (scope.name || 'the function') + '() before it is sent', origUse);
      }
      return v;
    }
    const readKey = v.k === 'dict' && ctx.dictRead && ctx.dictRead.nodeId === origUse.id ? ctx.dictRead.key : null;
    const r = this.mut.check(scope, name, pick.binding, use, ctx, readKey);
    if (!r.ok) return dyn(r.reason, origUse);
    return this.applyEvents({ ...v, owner: pick.binding, ownerScope: scope }, r.events, ctx, origUse);
  }

  /**
   * Applies the straight-line changes found by the mutation check, in order: x.append(item) and
   * x.extend([...]) on lists (SPEC 5 message lists).
   */
  applyEvents(v, events, ctx, use) {
    if (!events.length) return v;
    if (v.k !== 'list' || v.tuple) return dyn('changed after it was made', use);
    const items = v.items.map((it) => (it.av || it.dynItem || it.splat ? it : { ...it, ctx: it.ctx || v.ctx }));
    for (const e of events) {
      if (e.kind === 'append') { items.push({ node: e.arg, ctx }); continue; }
      if (e.kind === 'extend') {
        const x = this.expr(e.arg, ctx);
        if (x.k !== 'list' || x.items.some((it) => it.splat || it.dynItem)) return dyn('extended with a list built at runtime', use);
        for (const it of x.items) items.push(it.av ? it : { ...it, ctx: it.ctx || x.ctx });
        continue;
      }
      return dyn('changed after it was made', use);
    }
    return { ...v, items };
  }

  /** True when class `c` has `cls` among its project base classes (at any depth). */
  isSubclassOf(c, cls, seen = new Set()) {
    if (!c || !cls || seen.has(c)) return false;
    seen.add(c);
    for (const b of this.baseClasses(c)) {
      if (b.k !== 'class') continue;
      if (b.scope === cls || this.isSubclassOf(b.scope, cls, seen)) return true;
    }
    return false;
  }

  /**
   * SPEC 5 names: a single unconditional assignment before the use; straight-line `+=` in the
   * same block is followed. Anything conditional or reassigned is dynamic.
   * `use` null means the value once the scope has run (module globals from a function, class
   * attributes, closures).
   * @returns {{ binding: object } | { reason: string }}
   */
  pickBinding(scope, bs, use) {
    const real = bs.filter((b) => b.kind !== 'star');
    if (!real.length) return { reason: 'defined outside the files Iris read' };
    let bases = real.filter((b) => b.kind !== 'augassign');
    const augs = real.filter((b) => b.kind === 'augassign');
    if (bases.length > 1) bases = sameImport(bases, scope.node);
    if (bases.length > 1) return { reason: 'assigned in more than one place' };
    if (!bases.length) return { reason: 'changed before it is set' };
    const base = bases[0];
    const root = scope.node;
    const blk = innermostBlock(base.stmt, root);
    if (use) {
      if (base.pos > use.startIndex) return { reason: 'not set yet at this point' };
      if (blk.id !== root.id && !contains(blk, use)) return { reason: 'set inside a condition or a loop' };
    } else if (blk.id !== root.id && base.kind !== 'param') {
      // Read after the scope has run, a name set only under a condition is either that value or
      // unset (an error, so nothing is sent). Unless something else can supply the name: a base
      // class (class bodies), a star import or a builtin of the same name (modules).
      if (scope.kind === 'class') return { reason: 'set inside a condition in the class body' };
      if (scope.kind === 'module' && (scope.get('*').length || BUILTIN_NAMES.has(base.name))) {
        return { reason: 'set only under a condition' };
      }
    }
    let last = base;
    for (const a of augs) {
      if (innermostBlock(a.stmt, root).id !== blk.id) return { reason: 'changed inside a condition or a loop' };
      if (use && a.pos > use.startIndex) {
        // a later += in a loop around the use (but not around the assignment) reaches it next pass
        if (loopsAround(use, root).some((L) => contains(L, a.stmt) && !contains(L, base.stmt))) {
          return { reason: 'changed later in a loop' };
        }
        continue;
      }
      if (a.pos >= last.pos) last = a;
    }
    return { binding: last };
  }

  /** An assignment `<module>.name = ...` made to this module's global from any project file, or null. */
  moduleWrites(moduleScope, name) {
    const cache = moduleScope._moduleWrites || (moduleScope._moduleWrites = new Map());
    if (cache.has(name)) return cache.get(name);
    cache.set(name, null);
    const mod = this.modOfScope(moduleScope);
    // Every module asks about the same `obj.name = ...` targets: evaluate each object once.
    const memo = this._moduleOfObject || (this._moduleOfObject = new WeakMap());
    const w = this.mut.attributeAssignments(name, (obj) => {
      let byId = memo.get(obj.tree);
      if (!byId) memo.set(obj.tree, (byId = new Map()));
      let rel = byId.get(obj.id);
      if (rel === undefined) {
        const v = this.expr(obj, rootCtx());
        rel = v.k === 'module' ? v.rel : null;
        byId.set(obj.id, rel);
      }
      return rel === mod.rel;
    }, null);
    cache.set(name, w);
    return w;
  }

  /** Module-level names that some function rebinds through `global`. */
  globalWrites(moduleScope) {
    if (moduleScope._globalWrites) return moduleScope._globalWrites;
    const out = new Set();
    const stack = [...moduleScope.children];
    while (stack.length) {
      const s = stack.pop();
      for (const g of s.globals) if (s.get(g).length) out.add(g);
      stack.push(...s.children);
    }
    moduleScope._globalWrites = out;
    return out;
  }

  bindingKey(b, ctx) {
    const mod = this.mod(b.target);
    return (mod ? mod.rel : '?') + ':' + b.target.startIndex + ':' + b.kind + ':' + (ctx.envKey || '');
  }

  evalBinding(b, scope, ctx, use) {
    const key = this.bindingKey(b, ctx);
    if (ctx.stack.has(key)) return dyn('refers to itself', use);
    if (ctx.depth >= MAX_DEPTH) return dyn('too many steps to follow', use);
    const inner = { ...ctx, depth: ctx.depth + 1, stack: new Set(ctx.stack).add(key) };
    switch (b.kind) {
      case 'assign': {
        if (!b.value) return dyn('not set here', use);
        const v = this.expr(b.value, inner);
        return b.unpack ? this.unpackValue(v, b.unpack, use, inner) : v;
      }
      case 'augassign': {
        if (b.op !== '+=') return dyn('changed with ' + b.op, use);
        const prev = this.name(b.target, inner);
        const add = this.expr(b.value, inner);
        return this.plus([prev, add], [b.target, b.value], inner);
      }
      case 'param': return this.paramValue(b, scope, ctx, use);
      case 'def': return { k: 'func', scope: b.scopeNode, defCtx: ctx };
      case 'class': return { k: 'class', scope: b.scopeNode, defCtx: ctx };
      case 'import': return this.moduleValue(this.modOfScope(scope), b.imp.module, 0, b.imp.full);
      case 'importfrom': return this.importFromValue(b, scope, inner);
      case 'with': {
        const v = b.value ? this.expr(b.value, inner) : null;
        if (v && v.k === 'file') return v;
        if (v && this.followInit) return v; // tracing a client: `with Client() as c` gives that client
        return dyn('set by a with statement', use);
      }
      case 'walrus': return b.value ? this.expr(b.value, inner) : dyn('not text', use);
      case 'for': return dyn('set by a loop', use);
      case 'except': return dyn('set when an error is caught', use);
      case 'match': return dyn('set by a match statement', use);
      case 'del': return dyn('deleted before this point', use);
      case 'unpack-star': return dyn('unpacked from a value', use);
      default: return dyn('not text', use);
    }
  }

  unpackValue(v, path, use, ctx) {
    let cur = v;
    for (const step of path) {
      if (step === '*' || cur.k !== 'list') return dyn('unpacked from a value', use);
      if (cur.items.some((it) => it.splat || it.dynItem)) return dyn('unpacked from a value', use);
      const it = cur.items[step];
      if (!it) return dyn('unpacked from a value', use);
      cur = it.av || this.expr(it.node, it.ctx || cur.ctx);
    }
    return cur;
  }

  paramValue(b, scope, ctx, use) {
    const env = ctx.envs && ctx.envs.get(scope);
    if (env && env.vars.has(b.name)) {
      const e = env.vars.get(b.name);
      if (e.av) return e.av;
      return this.expr(e.node, e.ctx);
    }
    const info = b.param;
    if (scope.kind === 'function' && scope.parent && scope.parent.kind === 'class' && info.index === 0 && !info.star) {
      const decos = new Set(scope.decorators.map(decoratorName));
      if (!decos.has('staticmethod')) {
        if (decos.has('classmethod')) return { k: 'class', scope: scope.parent, defCtx: ctx };
        return { k: 'self', cls: scope.parent };
      }
    }
    if (this.sharedDefault(scope, info)) return dyn(SHARED_DEFAULT, use);
    return { k: 'param', fn: scope, name: b.name, path: '', info, node: use };
  }

  /**
   * True for a parameter whose default is a list, dict or set (made once, when the def runs, and
   * shared by every call) that the function changes: what it holds depends on earlier calls.
   * @param {object} scope  the function
   * @param {object} p  the parameter info
   * @returns {boolean}
   */
  sharedDefault(scope, p) {
    if (!p || !p.default || !isMutableDefault(p.default)) return false;
    if (!scope._sharedDefaults) scope._sharedDefaults = new Map();
    if (!scope._sharedDefaults.has(p.name)) {
      // Checking the reads evaluates them, and a read can lead back to this parameter
      // (self.f(x) inside f): while the check runs, count the default as shared (dynamic).
      scope._sharedDefaults.set(p.name, true);
      scope._sharedDefaults.set(p.name, !this.mut.nameReads(scope, p.name, null, 1, 'same'));
    }
    return scope._sharedDefaults.get(p.name);
  }

  // -------------------------------------------------------------------------------------------
  // Modules and imports

  moduleValue(fromMod, dotted, level, full) {
    const r = this.pp.resolveModule(fromMod, dotted, level);
    if (r.kind === 'project') return { k: 'module', name: dotted, rel: r.rel, full };
    if (r.kind === 'namespace') return { k: 'module', name: dotted, dir: r.dir, full };
    if (r.kind === 'ambiguous') return dyn('could come from more than one file (' + r.options.join(', ') + ')');
    if (r.kind === 'missing') return dyn('imported from a module Iris could not find (' + r.name + ')');
    return { k: 'ext', qual: r.name };
  }

  importFromValue(b, scope, ctx) {
    const fromMod = this.modOfScope(scope);
    const m = this.moduleValue(fromMod, b.imp.module, b.imp.level);
    if (m.k === 'ext') return { k: 'ext', qual: (b.imp.module ? b.imp.module + '.' : '') + b.imp.name };
    if (m.k === 'dyn') return { ...m, node: b.target };
    const sub = this.ownSubmodule(fromMod, m, b);
    if (sub) return sub;
    return this.getAttr(m, b.imp.name, b.target, ctx);
  }

  /**
   * `from . import tone` in a package's own __init__.py: Python looks for the attribute `tone` on
   * the package first, and imports the submodule pkg.tone when there is none. While __init__.py
   * runs, the attribute exists only if an earlier statement bound it, so with no earlier binding
   * this is the submodule. Null for any other import.
   * @param {object} fromMod  the importing module
   * @param {object} m  the module imported from
   * @param {object} b  the importfrom binding
   * @returns {object|null}
   */
  ownSubmodule(fromMod, m, b) {
    if (m.k !== 'module' || !m.rel || !fromMod || fromMod.rel !== m.rel || !fromMod.isPackage) return null;
    const earlier = fromMod.moduleScope.get(b.imp.name).filter((x) => x !== b && x.target.startIndex < b.target.startIndex);
    if (earlier.length) return null;
    const sub = this.pp.findModuleAt(joinRel(fromMod.dir, b.imp.name));
    if (!sub) return null;
    const name = (m.name ? m.name + '.' : '') + b.imp.name;
    return sub.kind === 'project' ? { k: 'module', name, rel: sub.rel } : { k: 'module', name, dir: sub.dir };
  }

  moduleAttr(m, attr, node, ctx) {
    if (m.rel) {
      const mod = this.pp.module(m.rel);
      if (!mod || mod.error) return dyn('could not read ' + m.rel, node);
      if (mod.moduleScope.get(attr).length) return this.lookupIn(mod.moduleScope, attr, null, ctx, node);
      // Python reads the module's attribute first (a star import may have bound it), then a submodule
      const binders = this.starBindersOf(mod.moduleScope, attr);
      const sub = mod.isPackage ? this.pp.findModuleAt(joinRel(mod.dir, attr)) : null;
      if (binders.some((x) => x.how === 'yes') || (binders.length && !sub)) return this.starValue(mod.moduleScope, attr, null, ctx, node);
      if (binders.length && sub) return dyn('may come from a star import', node);
      if (sub && sub.kind === 'project') return { k: 'module', name: m.name + '.' + attr, rel: sub.rel };
      if (sub) return { k: 'module', name: m.name + '.' + attr, dir: sub.dir };
      return dyn('not found in ' + m.rel, node);
    }
    if (m.dir !== undefined) {
      const sub = this.pp.findModuleAt(joinRel(m.dir, attr));
      if (sub && sub.kind === 'project') return { k: 'module', name: m.name + '.' + attr, rel: sub.rel };
      if (sub) return { k: 'module', name: m.name + '.' + attr, dir: sub.dir };
      return dyn('not found in ' + m.dir, node);
    }
    return dyn('not found', node);
  }

  /**
   * The star imports of a module scope that may bind `name`, in source order: how 'yes' when the
   * imported module exports it (bound there, or listed in its __all__), 'maybe' when it cannot be
   * told (a module outside the project, an __all__ built at runtime).
   * @param {object} moduleScope
   * @param {string} name
   * @param {Set<string>} [seen]  modules already being looked at (star import cycles)
   * @returns {Array<{b: object, how: 'yes'|'maybe', m: object, mod: object|null}>}
   */
  starBindersOf(moduleScope, name, seen = new Set()) {
    const stars = moduleScope.get('*');
    if (!stars.length) return [];
    const fromMod = this.modOfScope(moduleScope);
    const out = [];
    for (const b of stars) {
      const m = this.moduleValue(fromMod, b.imp.module, b.imp.level);
      let how = 'maybe';
      let mod = null;
      if (m.k === 'module' && m.rel) {
        mod = this.pp.module(m.rel);
        how = !mod || mod.error ? 'maybe' : this.starExports(mod, name, seen);
      } else if (m.k === 'module') {
        how = 'no';   // a namespace package folder: `import *` binds nothing from its files
      }
      if (how !== 'no') out.push({ b, how, m, mod });
    }
    return out;
  }

  /**
   * Whether `from <mod> import *` binds `name`: 'yes', 'no', or 'maybe'.
   * @param {object} mod
   * @param {string} name
   * @param {Set<string>} seen
   * @returns {'yes'|'no'|'maybe'}
   */
  starExports(mod, name, seen) {
    const key = mod.rel + '\0' + name;
    if (seen.has(key)) return 'no';
    seen.add(key);
    if (mod.moduleScope.get('__all__').length) {
      const v = this.lookupIn(mod.moduleScope, '__all__', null, rootCtx(), null);
      if (v.k !== 'list') return 'maybe';
      const names = v.items.map((it) => (it.node && it.node.type === 'string' ? this.plainText(this.expr(it.node, rootCtx())) : null));
      if (names.includes(name)) return 'yes';
      return names.some((x) => x === null) ? 'maybe' : 'no';
    }
    if (name.startsWith('_')) return 'no';
    if (mod.moduleScope.get(name).length) return 'yes';
    const inner = this.starBindersOf(mod.moduleScope, name, seen);
    if (inner.some((x) => x.how === 'yes')) return 'yes';
    return inner.length ? 'maybe' : 'no';
  }

  /**
   * The value of a name a module binds only through star imports, or null when none binds it.
   * Python keeps the last binding: one star import that exports the name is followed, two make it
   * "assigned in more than one place", and one that may bind it (a module outside the project)
   * after the one that does makes it dynamic.
   * @param {object} moduleScope
   * @param {string} name
   * @param {object|null} use  a use in this module's top-level code (stars after it do not count)
   * @param {object} ctx
   * @param {object} node
   * @returns {object|null}
   */
  starValue(moduleScope, name, use, ctx, node) {
    const before = (x) => !use || this.scope(use) !== moduleScope || x.b.pos < use.startIndex;
    const binders = this.starBindersOf(moduleScope, name).filter(before);
    if (!binders.length) return null;
    const sure = binders.filter((x) => x.how === 'yes');
    if (sure.length > 1) return dyn('assigned in more than one place', node);
    const last = binders[binders.length - 1];
    if (sure.length === 1) {
      if (last !== sure[0]) return dyn('may be replaced by ' + starText(last.b), node);
      const mod = sure[0].mod;
      if (mod.moduleScope.get(name).length) return this.lookupIn(mod.moduleScope, name, null, ctx, node);
      return this.starValue(mod.moduleScope, name, null, ctx, node) || dyn('not found in ' + mod.rel, node);
    }
    if (last.m.k === 'ext') return { k: 'ext', qual: last.m.qual + '.' + name, viaStar: true };
    return dyn('may come from ' + starText(last.b), node);
  }

  /**
   * Why a module-level binding may be replaced by a star import that runs after it (before the
   * use, for a use in the module's own top-level code), or null.
   * @param {object} moduleScope
   * @param {string} name
   * @param {object} binding  the binding pickBinding chose
   * @param {object|null} use
   * @returns {string|null}
   */
  starRebinds(moduleScope, name, binding, use) {
    const atTop = use && this.scope(use) === moduleScope;
    const later = this.starBindersOf(moduleScope, name).filter((x) => x.b.pos > binding.pos && (!atTop || x.b.pos < use.startIndex));
    if (!later.length) return null;
    if (later.some((x) => x.how === 'yes')) return 'assigned in more than one place';
    return 'may be replaced by ' + starText(later[later.length - 1].b);
  }

  // -------------------------------------------------------------------------------------------
  // Attributes and items

  attribute(node, ctx) {
    const objNode = node.childForFieldName('object');
    const attr = node.childForFieldName('attribute');
    if (!objNode || !attr) return dyn('not text', node);
    return this.getAttr(this.expr(objNode, ctx), attr.text, node, ctx);
  }

  getAttr(obj, attr, node, ctx) {
    switch (obj.k) {
      case 'module': return this.moduleAttr(obj, attr, node, ctx);
      case 'ext': return { k: 'ext', qual: obj.qual + '.' + attr, viaStar: obj.viaStar };
      case 'class': return this.classAttrRead(obj.scope, attr, node, ctx);
      case 'self': return this.instanceAttr(obj.cls, attr, node, ctx, null);
      case 'instance': return this.instanceAttr(obj.cls, attr, node, ctx, obj);
      case 'param': return { ...obj, path: obj.path + '.' + attr, node };
      case 'path': return attr === 'parent' ? this.pathParent(obj) : dyn('not text', node);
      case 'enum': return attr === 'value' ? obj.value : dyn('read from an Enum member', node);
      case 'dyn': return dyn(obj.reason === 'built by a function call' ? 'read from an object at runtime' : obj.reason, node);
      case 'call':
      case 'objattr':
        // an attribute of an object made at runtime: not text, but its origin is kept so the
        // analyzer can tell which client a method chain is called on
        return { k: 'objattr', base: obj.k === 'objattr' ? obj.base : obj, path: (obj.path || []).concat([attr]), node };
      default: return dyn('read from an object at runtime', node);
    }
  }

  baseClasses(cls) {
    if (cls._bases) return cls._bases;
    const out = [];
    const sup = cls.node.childForFieldName('superclasses');
    if (sup) {
      for (const c of sup.namedChildren) {
        if (c.type === 'keyword_argument' || c.type === 'comment') continue;
        const v = this.expr(c, rootCtx());
        out.push(v);
      }
    }
    cls._bases = out;
    return out;
  }

  classKind(cls) {
    if (cls._kind) return cls._kind;
    cls._kind = 'plain'; // provisional, guards against cyclic bases
    let kind = 'plain';
    let strBase = false;
    for (const base of this.baseClasses(cls)) {
      if (base.k === 'ext') {
        if (base.qual === 'builtins.str') strBase = true;
        if (/(^|\.)(Enum|IntEnum|Flag|IntFlag)$/.test(base.qual)) kind = 'enum';
        else if (/(^|\.)StrEnum$/.test(base.qual)) kind = 'strenum';
        else if (/(^|\.)BaseSettings$/.test(base.qual)) kind = 'settings';
        else if (/(^|\.)BaseModel$/.test(base.qual)) kind = 'model';
        else if (/(^|\.)NamedTuple$/.test(base.qual)) kind = 'opaque';
      } else if (base.k === 'class') {
        const k = this.classKind(base.scope);
        if (k !== 'plain') kind = k;
      }
    }
    for (const d of cls.decorators) {
      const q = this.decoratorQual(d);
      if (q === 'dataclasses.dataclass') { if (kind === 'plain') kind = 'dataclass'; continue; }
      if (q && SAFE_CLASS_DECORATORS.has(q)) continue;
      // attrs, pydantic dataclasses, a project decorator, a name that cannot be resolved: the
      // class (or how its objects are made) is what that code makes of it
      kind = 'opaque';
    }
    // a dataclass's __post_init__, or a pydantic model's validators, change the fields the
    // constructor was given
    if (kind === 'dataclass' && this.hasMethodInClasses(cls, (m) => m.name === '__post_init__')) kind = 'opaque';
    if (kind === 'model' && this.hasMethodInClasses(cls, (m) => ['__init__', 'model_post_init'].includes(m.name)
      || m.decorators.some((d) => /validator$/.test(decoratorName(d))))) kind = 'opaque';
    // class Tone(str, Enum): each member is a str holding its value (+ and join use that text;
    // str() and format() do not, so those stay values filled in at runtime)
    if (kind === 'enum' && strBase) kind = 'strmixin';
    cls._kind = kind;
    return kind;
  }

  /**
   * The qualified name a class decorator resolves to ('dataclasses.dataclass' for `@dc` after
   * `from dataclasses import dataclass as dc`, also when called with options), or null.
   * @param {object} d  a decorator node
   * @returns {string|null}
   */
  decoratorQual(d) {
    let e = d.namedChildren[0];
    if (e && e.type === 'call') e = e.childForFieldName('function');
    if (!e) return null;
    const v = this.expr(e, rootCtx());
    return v.k === 'ext' ? v.qual : null;
  }

  /**
   * True when a method of the class or of one of its project base classes matches.
   * @param {object} cls
   * @param {(m: object) => boolean} test
   * @param {Set<object>} [seen]
   * @returns {boolean}
   */
  hasMethodInClasses(cls, test, seen = new Set()) {
    if (!cls || seen.has(cls)) return false;
    seen.add(cls);
    if (cls.children.some((m) => m.kind === 'function' && test(m))) return true;
    return this.baseClasses(cls).some((b) => b.k === 'class' && this.hasMethodInClasses(b.scope, test, seen));
  }

  /**
   * True when a class gets an __init__ from code outside the project (a base class from a
   * package), which may set any attribute from the constructor's arguments.
   * @param {object} cls
   * @param {Set<object>} [seen]
   * @returns {boolean}
   */
  foreignInit(cls, seen = new Set()) {
    if (!cls || seen.has(cls)) return false;
    seen.add(cls);
    return this.baseClasses(cls).some((b) => (b.k === 'ext' ? !SAFE_BASES.has(b.qual) : b.k === 'class' ? this.foreignInit(b.scope, seen) : true));
  }

  /**
   * ClassName.X (or cls.X): the class attribute, unless code anywhere in the project assigns X on
   * the class object (`cls.X = ...` in a classmethod, `ClassName.X += ...`, setattr) after the
   * class body. Writes on instances (`self.X = ...`) do not change the class attribute.
   * @returns {object}
   */
  classAttrRead(cls, attr, node, ctx) {
    let v = this.classAttr(cls, attr, node, ctx, null);
    if (v.k === 'dyn' || this.followInit) return v;
    // a classmethod reached through its class gets that class as cls
    if (v.k === 'func' && isClassMethod(v.scope)) v = { ...v, bound: { k: 'class', scope: cls, defCtx: ctx } };
    const w = this.mut.attributeAssignments(attr, (obj) => this.mut.classObjectMayBe(obj, cls), null);
    return w ? dyn(w, node) : v;
  }

  classAttr(cls, attr, node, ctx, inst) {
    const kind = this.classKind(cls);
    if (cls.get(attr).length) {
      if (kind === 'settings') return dyn('can be set from the environment (pydantic settings)', node);
      const v = this.lookupIn(cls, attr, null, ctx, node);
      if (kind === 'enum' || kind === 'strmixin' || (kind === 'strenum' && v.k !== 'func')) return { k: 'enum', value: v, strEnum: kind === 'strenum', strMixin: kind === 'strmixin' };
      return v;
    }
    for (const base of this.baseClasses(cls)) {
      if (base.k !== 'class') continue;
      const v = this.classAttr(base.scope, attr, node, ctx, inst);
      if (!v.notFound) return v;
    }
    return dyn('not set in class ' + cls.name, node, { notFound: true });
  }

  /**
   * self.X = ... assignments in the methods of a class (also `self.a, self.b = ...` targets and
   * `+=`), as { method, stmt, target, value, aug, unpack, conditional }.
   */
  selfAssignments(cls) {
    if (cls._selfAssigns) return cls._selfAssigns;
    const out = new Map();
    const add = (name, rec) => {
      const list = out.get(name) || [];
      list.push(rec);
      out.set(name, list);
    };
    for (const method of cls.children) {
      if (method.kind !== 'function' || !method.paramOrder.length) continue;
      const selfName = method.paramOrder[0].name;
      const stack = [method.node.childForFieldName('body')];
      while (stack.length) {
        const n = stack.pop();
        if (!n) continue;
        if (n.type === 'function_definition' || n.type === 'class_definition' || n.type === 'lambda') continue;
        // setattr(self, "x", v) and object.__setattr__(self, "x", v) (frozen dataclasses); a name
        // computed at runtime may be any attribute ('*')
        const set = n.type === 'call' ? selfSetattr(n, selfName) : null;
        if (set) {
          add(set.name === null ? '*' : set.name, { method, stmt: n, target: n, value: null, aug: false, unpack: true, conditional: true });
        }
        if (n.type === 'assignment' || n.type === 'augmented_assignment' || n.type === 'for_statement' || n.type === 'delete_statement') {
          const targets = n.type === 'delete_statement' ? n.namedChildren : [n.childForFieldName('left')];
          for (const t of targets) {
            for (const a of selfTargets(t, selfName)) {
              const blk = innermostBlock(n, method.node);
              const direct = sameNodeAs(t, a) && n.type === 'assignment';
              add(a.childForFieldName('attribute').text, {
                method, stmt: n, target: a, value: direct ? n.childForFieldName('right') : null,
                aug: n.type === 'augmented_assignment', unpack: !direct && n.type !== 'augmented_assignment',
                conditional: blk.id !== method.node.id,
              });
            }
          }
        }
        for (const c of n.namedChildren) stack.push(c);
      }
    }
    cls._selfAssigns = out;
    return out;
  }

  /**
   * self.X / obj.X read on an instance of `cls`. SPEC 5 reads class attributes from the class
   * body; an attribute set on the object in a method (even __init__) is runtime state, so it is
   * dynamic. Only while tracing which client an object holds (followInit) is a single top-level
   * assignment in __init__ followed.
   */
  instanceAttr(cls, attr, node, ctx, inst) {
    const own = this.selfAssignments(cls);
    const assigns = [...(own.get(attr) || []), ...(own.get('*') || [])];
    if (assigns.length && !this.followInit) return dyn('set on the object when the code runs', node);
    if (!assigns.length) {
      const v = this.classAttr(cls, attr, node, ctx, inst);
      // self in a method may be an object of any subclass: a method one of them redefines may
      // run instead (an object made with a known class is looked up on that class)
      if (v.k === 'func' && !inst && !this.followInit && this.subclassesOf(cls).some((s) => s.get(attr).length)) {
        return dyn('may be replaced by a subclass method', node);
      }
      if (v.k === 'func' && isClassMethod(v.scope)) return { ...v, bound: { k: 'class', scope: (inst && inst.cls) || cls, defCtx: ctx } };
      if (v.k === 'func') return { ...v, bound: inst || { k: 'self', cls } };
      const kind = this.classKind(cls);
      const field = !v.notFound && v.k !== 'func';
      if (kind === 'opaque' && field && !this.followInit) return dyn('set when the object is created, by code Iris does not follow', node);
      // a base class from a package may set any attribute from the constructor's arguments
      if (inst && inst.ctor && kind === 'plain' && field && !this.followInit && this.foreignInit(cls)
        && (inst.ctor.args.positional.length || inst.ctor.args.keywords.size || inst.ctor.args.kwSplats.length)) {
        return dyn('may be set when the object is created', node);
      }
      if (inst && inst.ctor && (kind === 'dataclass' || kind === 'model') && !v.notFound && v.k !== 'func') {
        if (inst.ctor.args.positional.length || inst.ctor.args.kwSplats.length) return dyn('may be set when the object is created', node);
        const kw = inst.ctor.args.keywords.get(attr);
        if (kw) return this.expr(kw, inst.ctor.ctx);
      }
      if (!inst && (kind === 'dataclass' || kind === 'model') && !v.notFound && v.k !== 'func') {
        return dyn('may be set when the object is created', node);
      }
      if (v.k === 'dyn' || this.followInit) return v;
      if (this.subclassesOf(cls).some((s) => s.get(attr).length || (this.selfAssignments(s).get(attr) || []).length)) {
        return dyn('changed in a subclass', node);
      }
      // a class attribute can still be replaced on an object or on the class from elsewhere
      const w = this.mut.attributeAssignments(attr, (obj) => this.mut.objectMayBe(obj, cls), null);
      if (w) return dyn(w, node);
      return v;
    }
    // tracing a client: `self.client = OpenAI()` set once at the top level of __init__
    if (assigns.length > 1 || assigns.some((x) => x.aug || x.unpack || x.conditional) || assigns[0].method.name !== '__init__' || cls.get(attr).length) {
      return dyn('assigned in more than one place', node);
    }
    const a = assigns[0];
    const key = 'init:' + this.mod(cls.node).rel + ':' + a.stmt.startIndex + ':' + (ctx.envKey || '');
    if (ctx.stack.has(key)) return dyn('refers to itself', node);
    if (ctx.depth >= MAX_DEPTH) return dyn('too many steps to follow', node);
    let c = { ...ctx, depth: ctx.depth + 1, stack: new Set(ctx.stack).add(key) };
    if (inst && inst.ctor) {
      const env = this.bindArgs(a.method, inst.ctor.args, inst.ctor.ctx, inst, null);
      if (!env) return dyn('set from the arguments the object was created with', node);
      c = withEnv(c, a.method, env);
    }
    return this.expr(a.value, c);
  }

  /** Every project class that has `cls` among its bases (at any depth), in any project file. */
  subclassesOf(cls) {
    if (cls._subclasses) return cls._subclasses;
    cls._subclasses = [];
    const found = [];
    const names = [cls.name];
    const seenNames = new Set(names);
    for (let i = 0; i < names.length && i < 64; i++) {
      const re = new RegExp('\\b' + escapeRegExp(names[i]) + '\\b');
      for (const rel of this.pp.grep(re)) {
        if (!rel.endsWith('.py')) continue;
        const mod = this.pp.module(rel);
        if (!mod || mod.error) continue;
        for (const s of mod.scopes.values()) {
          if (s.kind !== 'class' || s === cls || found.includes(s)) continue;
          if (!this.isSubclassOf(s, cls)) continue;
          found.push(s);
          if (!seenNames.has(s.name)) { seenNames.add(s.name); names.push(s.name); }
        }
      }
    }
    cls._subclasses = found;
    return found;
  }

  subscript(node, ctx) {
    const valueNode = node.childForFieldName('value');
    const keyNode = node.childForFieldName('subscript');
    const obj = this.expr(valueNode, ctx);
    if (obj.k === 'param') return { ...obj, path: obj.path + '[' + (keyNode ? keyNode.text : '') + ']', node };
    if (obj.k === 'ext' && /^os\.environ$/.test(obj.qual)) return dyn('read from an environment variable', node);
    if (!keyNode || keyNode.type === 'slice') return dyn('read from data at runtime', node);
    const key = this.literalKey(keyNode, ctx);
    if (key === null) return dyn('looked up with a key known only at runtime', node);
    return this.getItem(obj, key, node, ctx);
  }

  /** A literal dict key / list index: { v } or null. */
  literalKey(keyNode, ctx) {
    if (!keyNode) return null;
    if (keyNode.type === 'integer') return { v: Number(keyNode.text) };
    const v = this.expr(keyNode, ctx);
    if (v.k === 'num' && /^-?\d+$/.test(v.text)) return { v: Number(v.text) };
    if (v.k === 'str' && V.isPlainText(v.val)) return { v: V.valText(v.val) };
    if (v.k === 'none') return { v: null };
    if (v.k === 'bool') return { v: v.v };
    return null;
  }

  getItem(obj, key, node, ctx) {
    if (obj.k === 'dict') {
      const r = this.findDictValue(obj, key, ctx);
      if (r.unknown) return dyn('the dictionary is built from other values at runtime', node);
      if (r.missing) return dyn('the key is not in the dictionary', node);
      return r.entry.av || this.expr(r.entry.valueNode, r.entry.ctx || r.dict.ctx);
    }
    if (obj.k === 'list') {
      if (obj.items.some((it) => it.splat || it.dynItem)) return dyn('read from a list built at runtime', node);
      if (typeof key.v !== 'number') return dyn('not a list index', node);
      const i = key.v < 0 ? obj.items.length + key.v : key.v;
      const it = obj.items[i];
      if (!it) return dyn('the index is outside the list', node);
      return it.av || this.expr(it.node, it.ctx || obj.ctx);
    }
    if (obj.k === 'dyn') return dyn(obj.reason, node);
    return dyn('read from data at runtime', node);
  }

  findDictValue(d, key, ctx) {
    let found = null;
    let unknown = false;
    for (const e of d.entries) {
      if (e.splat) {
        const inner = this.expr(e.splat, e.ctx || d.ctx);
        if (inner.k === 'dict') {
          const r = this.findDictValue(inner, key, ctx);
          if (r.entry) { found = r; unknown = false; } else if (r.unknown) unknown = true;
        } else unknown = true;
        continue;
      }
      let k;
      if (e.key !== undefined) k = { v: e.key };
      else k = this.literalKey(e.keyNode, e.ctx || d.ctx);
      if (k === null) { unknown = true; continue; }
      if (k.v === key.v) { found = { entry: e, dict: d }; unknown = false; }
    }
    if (unknown) return { unknown: true };
    return found || { missing: true };
  }

  // -------------------------------------------------------------------------------------------
  // Operators

  binary(node, ctx) {
    const op = node.childForFieldName('operator');
    const opText = op ? op.type : '';
    if (opText === '+') {
      const operands = [];
      const stack = [node];
      while (stack.length) {
        const n = stack.pop();
        const o = n.type === 'binary_operator' ? n.childForFieldName('operator') : null;
        if (o && o.type === '+') {
          stack.push(n.childForFieldName('right'));
          stack.push(n.childForFieldName('left'));
        } else operands.push(n);
      }
      return this.plus(operands.map((n) => this.expr(n, ctx)), operands, ctx);
    }
    if (opText === '%') {
      const left = this.expr(node.childForFieldName('left'), ctx);
      if (left.k !== 'str') return left.k === 'param' ? { ...left, path: left.path + ' % ...', node } : dyn('built with %', node);
      return this.percentFormat(left, node.childForFieldName('right'), node, ctx);
    }
    if (opText === '/') {
      const left = this.expr(node.childForFieldName('left'), ctx);
      if (left.k === 'path') return this.pathJoin(left, [node.childForFieldName('right')], ctx, node);
      return dyn('a number, not text', node);
    }
    if (opText === '*') {
      const left = this.expr(node.childForFieldName('left'), ctx);
      const right = this.expr(node.childForFieldName('right'), ctx);
      const str = left.k === 'str' ? left : right.k === 'str' ? right : null;
      const num = left.k === 'num' ? left : right.k === 'num' ? right : null;
      if (str && num && /^\d+$/.test(num.text) && Number(num.text) <= 1000) {
        const times = Number(num.text);
        const val = [];
        for (let i = 0; i < times; i++) {
          for (const a of str.val) {
            if (a.t !== 'text' || i === 0) { val.push(a); continue; }
            const copy = { ...a, chunk: { ...a.chunk, editable: false, readonlyReason: 'this text is repeated with *; edit its first copy' } };
            val.push(copy);
          }
        }
        return { k: 'str', val };
      }
      return dyn('built with *', node);
    }
    return dyn('built with ' + (opText || 'an operator'), node);
  }

  /** a + b + ...: text or list concatenation. */
  plus(avs, nodes, ctx) {
    if (avs.some((v) => v.k === 'list')) {
      const items = [];
      avs.forEach((v, i) => {
        if (v.k === 'list') {
          for (const it of v.items) items.push(it.av || it.dynItem || it.splat ? it : { ...it, ctx: it.ctx || v.ctx });
        } else if (v.k === 'param') items.push({ splat: nodes[i], av: v, paramList: true });
        else items.push({ dynItem: v.k === 'dyn' ? v.reason : 'added from a value known only at runtime', node: nodes[i] });
      });
      return { k: 'list', items, ctx, tuple: false };
    }
    const val = [];
    avs.forEach((v, i) => { val.push(...this.toVal(v, nodes[i], ctx)); });
    return { k: 'str', val };
  }

  // -------------------------------------------------------------------------------------------
  // Calls

  call(node, ctx) {
    const fnNode = node.childForFieldName('function');
    if (this.remote && fnNode) {
      const reason = this.remote(fnNode, node);
      if (reason) return dyn(reason, node);
    }
    const args = parseArgs(node.childForFieldName('arguments'));
    if (fnNode && fnNode.type === 'attribute') {
      const objNode = fnNode.childForFieldName('object');
      const method = fnNode.childForFieldName('attribute').text;
      const recv = this.expr(objNode, ctx);
      const r = this.methodCall(recv, method, node, args, ctx, objNode);
      if (r) return r;
      return this.callValue(this.getAttr(recv, method, fnNode, ctx), node, args, ctx);
    }
    return this.callValue(this.expr(fnNode, ctx), node, args, ctx);
  }

  methodCall(recv, method, node, args, ctx, objNode) {
    if (recv.k === 'str') return this.strMethod(recv, method, node, args, ctx);
    if (recv.k === 'param') {
      if (['format', 'format_map', 'strip', 'lstrip', 'rstrip', 'replace'].includes(method) || CASE_METHODS.has(method)) {
        return { ...recv, path: recv.path + '.' + method + '()', node };
      }
      return null;
    }
    if (recv.k === 'file') {
      if (method === 'read' && !args.positional.length) return this.fileContent(recv, node);
      return dyn('read from a file line by line', node);
    }
    if (recv.k === 'path') {
      if (method === 'read_text') return this.fileContent(this.fileFromArgs(recv, args, node, ctx, 'read_text'), node);
      if (method === 'open') return this.fileFromArgs(recv, args, node, ctx, 'path-open');
      if (method === 'joinpath') return this.pathJoin(recv, args.positional, ctx, node);
      if (['resolve', 'absolute', 'expanduser'].includes(method)) return recv;
      return dyn('not text', node);
    }
    if (recv.k === 'dict') {
      if (method === 'get' && args.positional.length >= 1) {
        const key = this.literalKey(args.positional[0], ctx);
        if (key === null) return dyn('looked up with a key known only at runtime', node);
        const r = this.findDictValue(recv, key, ctx);
        if (r.unknown) return dyn('the dictionary is built from other values at runtime', node);
        if (r.missing) return args.positional[1] ? this.expr(args.positional[1], ctx) : { k: 'none' };
        return r.entry.av || this.expr(r.entry.valueNode, r.entry.ctx || r.dict.ctx);
      }
      if (method === 'copy') return freshCopy(recv);
      return null;
    }
    if (recv.k === 'list' && method === 'copy') return freshCopy(recv);
    if (recv.k === 'ext' && /^os\.environ$/.test(recv.qual)) return dyn('read from an environment variable', node);
    if (recv.k === 'dyn' && (method === 'read' || method === 'read_text') && /file/.test(recv.reason)) return dyn(recv.reason, node);
    // a str method on text that is already unreadable: unreadable for the same reason (and it
    // still depends on the same parameters), e.g. textwrap.dedent(f"...{x}...").strip()
    if (recv.k === 'dyn' && DYN_STR_METHODS.has(method)) return { ...recv, node };
    return null;
  }

  strMethod(recv, method, node, args, ctx) {
    switch (method) {
      case 'format': return this.formatCall(recv, args, node, ctx, false);
      case 'format_map': return this.formatCall(recv, args, node, ctx, true);
      case 'strip':
      case 'lstrip':
      case 'rstrip': {
        let name = method;
        if (args.positional.length) {
          const chars = this.expr(args.positional[0], ctx);
          if (chars.k === 'none') name = method;
          else if (chars.k === 'str' && V.isPlainText(chars.val)) name = method + ':' + JSON.stringify(V.valText(chars.val));
          else return dyn('stripped of characters known only at runtime', node);
        }
        return this.transform(recv, name, node);
      }
      case 'join': return this.joinCall(recv, args, node, ctx);
      case 'replace': return this.replaceCall(recv, args, node, ctx);
      case 'encode': return dyn('bytes, not text', node);
      default:
        if (CASE_METHODS.has(method)) return dyn('changed by .' + method + '()', node);
        return dyn('built by .' + method + '()', node);
    }
  }

  transform(strAV, name, node) {
    const r = V.applyTransform(strAV.val, name, this.valueOpts());
    if (!r.ok) return dyn(r.reason, node, paramsExtra(strAV.val));
    return { k: 'str', val: r.val };
  }

  callValue(callee, node, args, ctx) {
    switch (callee.k) {
      case 'func': return this.helperCall(callee, node, args, ctx);
      case 'class': {
        const kind = this.classKind(callee.scope);
        if (kind === 'enum' || kind === 'strenum' || kind === 'strmixin') return dyn('an Enum member', node);
        return { k: 'instance', cls: callee.scope, ctor: { node, args, ctx } };
      }
      case 'ext': return this.externalCall(callee, node, args, ctx);
      case 'objattr': return { k: 'call', node, qual: null, args, ctx, recv: callee.base };
      case 'param': return dyn('built by a function passed in', node);
      case 'dyn': {
        // Only while tracing which client an object holds: `index.as_chat_engine(...)` on an index
        // a helper made still shows the method that made the object.
        const fn = node.childForFieldName('function');
        if (this.followInit && fn && fn.type === 'attribute') return { k: 'call', node, qual: null, args, ctx, recv: null };
        return dyn('built by a function call', node);
      }
      default: return dyn('built by a function call', node);
    }
  }

  externalCall(callee, node, args, ctx) {
    const q = callee.qual;
    const arg0 = args.positional[0] && !args.positional[0].splat ? args.positional[0] : null;
    switch (q) {
      case 'textwrap.dedent':
      case 'inspect.cleandoc': {
        const textNode = arg0 || args.keywords.get(q === 'textwrap.dedent' ? 'text' : 'doc');
        if (!textNode) return dyn('built by a function call', node);
        const v = this.expr(textNode, ctx);
        if (v.k === 'param') return { ...v, path: v.path + '|' + q, node };
        if (v.k === 'dyn') return dyn(v.reason, node, v.params ? { params: v.params } : undefined);
        if (v.k !== 'str') return dyn('not text', node);
        return this.transform(v, q === 'textwrap.dedent' ? 'dedent' : 'cleandoc', node);
      }
      case 'builtins.open':
      case 'io.open':
      case 'codecs.open': {
        const pathNode = arg0 || args.keywords.get('file') || args.keywords.get('filename');
        if (!pathNode) return dyn("read from a file Iris can't locate", node);
        return this.fileFromArgs(this.pathOf(pathNode, ctx), args, node, ctx, 'open');
      }
      case 'pathlib.Path':
      case 'pathlib.PurePath':
      case 'pathlib.PosixPath':
      case 'pathlib.WindowsPath':
      case 'pathlib.PurePosixPath':
      case 'pathlib.PureWindowsPath': {
        if (!args.positional.length) return { k: 'path', anchor: 'cwd', rel: '' };
        const first = this.pathOf(args.positional[0], ctx);
        return args.positional.length > 1 ? this.pathJoin(first, args.positional.slice(1), ctx, node) : first;
      }
      case 'os.path.join': {
        if (!args.positional.length) return dyn('not text', node);
        return this.pathJoin(this.pathOf(args.positional[0], ctx), args.positional.slice(1), ctx, node);
      }
      case 'os.path.dirname': return arg0 ? this.pathParent(this.pathOf(arg0, ctx)) : dyn('not text', node);
      case 'os.path.abspath':
      case 'os.path.realpath':
      case 'os.path.normpath':
      case 'os.path.expanduser':
        return arg0 ? this.pathOf(arg0, ctx) : dyn('not text', node);
      case 'os.getenv':
      case 'os.environ.get':
        return dyn('read from an environment variable', node);
      case 'builtins.str': {
        if (!arg0) return { k: 'str', val: [] };
        const v = this.expr(arg0, ctx);
        if (v.k === 'str' || v.k === 'param') return v;
        return this.concatPlaceholder(node);
      }
      case 'builtins.repr':
      case 'builtins.format':
      case 'json.dumps':
        return this.concatPlaceholder(node);
      case 'builtins.dict': {
        const entries = [];
        if (arg0) entries.push({ splat: arg0 });
        for (const s of args.kwSplats) entries.push({ splat: s });
        for (const [k, v] of args.keywords) entries.push({ key: k, valueNode: v, ctx });
        return { k: 'dict', node, entries, ctx };
      }
      case 'builtins.list':
      case 'builtins.tuple': {
        if (!arg0) return { k: 'list', items: [], ctx, tuple: q === 'builtins.tuple' };
        const v = this.expr(arg0, ctx);
        return v.k === 'list' ? { ...freshCopy(v), tuple: q === 'builtins.tuple' } : dyn('built in a loop', node);
      }
      default:
        return { k: 'call', node, qual: q, args, ctx, viaStar: callee.viaStar };
    }
  }

  concatPlaceholder(node) {
    return { k: 'concat', node };
  }

  /** Simple helper functions: one return expression, straight-line body. */
  helperCall(fn, node, args, ctx) {
    const scope = fn.scope;
    if (!scope) return dyn('built by a function call', node);
    if (ctx.depth >= MAX_DEPTH) return dyn('too many steps to follow', node);
    for (const d of scope.decorators) {
      if (!SAFE_DECORATORS.has(decoratorName(d))) return dyn('built by a decorated function', node);
    }
    let bodyExpr;
    if (scope.kind === 'lambda') {
      bodyExpr = scope.node.childForFieldName('body');
    } else {
      bodyExpr = this.simpleReturn(scope);
      if (!bodyExpr) return dyn('built by a function call', node);
    }
    const env = this.bindArgs(scope, args, ctx, fn.bound || null, fn.defCtx || null);
    if (!env) return dyn('built by a function call', node);
    const key = 'helper:' + this.mod(scope.node).rel + ':' + scope.node.startIndex;
    if (ctx.stack.has(key)) return dyn('refers to itself', node);
    const inner = withEnv({ ...ctx, depth: ctx.depth + 1, stack: new Set(ctx.stack).add(key) }, scope, env);
    if (fn.defCtx && fn.defCtx.envs) {
      for (const [s, e] of fn.defCtx.envs) if (!inner.envs.has(s)) inner.envs.set(s, e);
    }
    let v = this.expr(bodyExpr, inner);
    // a list or dict the helper made in a local of its own is a new object on every call
    if (isContainer(v) && v.owner && v.ownerScope === scope && v.owner.kind !== 'param') v = freshCopy(v);
    if (scope.isAsync) return { k: 'coro', av: v };
    return v;
  }

  /** The return expression of a function whose body is straight-line, or null. */
  simpleReturn(scope) {
    if (scope._simple !== undefined) return scope._simple;
    let result = null;
    const body = scope.node.childForFieldName('body');
    if (body) {
      const stmts = body.namedChildren.filter((c) => c.type !== 'comment');
      let ok = stmts.length > 0;
      let ret = null;
      stmts.forEach((s, i) => {
        if (!ok) return;
        if (i === stmts.length - 1 && s.type === 'return_statement') { ret = s.namedChildren[0] || null; return; }
        if (s.type === 'pass_statement') return;
        if (s.type === 'expression_statement') {
          const e = s.namedChildren[0];
          if (!e) return;
          if (i === 0 && e.type === 'string') return; // docstring
          if (e.type === 'assignment' || e.type === 'augmented_assignment') {
            const left = e.childForFieldName('left');
            if (left && (left.type === 'identifier' || left.type === 'pattern_list')) return;
          }
          if (e.type === 'call') {
            const f = e.childForFieldName('function');
            const m = f && f.type === 'attribute' ? f.childForFieldName('attribute') : null;
            if (m && (m.text === 'append' || m.text === 'extend')) return;
          }
        }
        ok = false;
      });
      if (ok && ret) result = ret;
      if (ok && ret && this.hasYield(body)) result = null;
    }
    scope._simple = result;
    return result;
  }

  hasYield(node) {
    const stack = [node];
    while (stack.length) {
      const n = stack.pop();
      if (n.type === 'yield') return true;
      if (n.type === 'function_definition' || n.type === 'lambda' || n.type === 'class_definition') continue;
      for (const c of n.namedChildren) stack.push(c);
    }
    return false;
  }

  /**
   * Binds call arguments to a function's parameters: name -> { node, ctx } | { av }.
   * Returns null when the call cannot be matched to the signature.
   */
  bindArgs(scope, args, callCtx, boundSelf, defCtx) {
    const env = new Map();
    const params = scope.paramOrder;
    let positional = params.filter((p) => !p.star && !p.kwOnly);
    const starParam = params.find((p) => p.star === '*');
    const kwParam = params.find((p) => p.star === '**');
    const isStatic = scope.decorators.some((d) => decoratorName(d) === 'staticmethod');
    if (boundSelf && positional.length && !isStatic && scope.kind === 'function' && scope.parent && scope.parent.kind === 'class') {
      env.set(positional[0].name, { av: boundSelf });
      positional = positional.slice(1);
    }
    const extra = [];
    let unknownPositional = false;
    let i = 0;
    for (const a of args.positional) {
      if (a && a.splat) { unknownPositional = true; continue; }
      if (unknownPositional) { extra.push(a); continue; }
      if (i < positional.length) env.set(positional[i].name, { node: a, ctx: callCtx });
      else if (starParam) extra.push(a);
      else return null;
      i++;
    }
    const extraKw = new Map();
    for (const [name, valueNode] of args.keywords) {
      const p = scope.params.get(name);
      if (p && !p.star) {
        if (env.has(name)) return null;
        env.set(name, { node: valueNode, ctx: callCtx });
      } else if (kwParam) extraKw.set(name, valueNode);
      else return null;
    }
    const unknownKw = args.kwSplats.length > 0;
    for (const p of params) {
      if (p.star || env.has(p.name)) continue;
      if (unknownPositional || unknownKw) { env.set(p.name, { av: dyn('passed in with *args or **kwargs') }); continue; }
      if (p.default && this.sharedDefault(scope, p)) env.set(p.name, { av: dyn(SHARED_DEFAULT) });
      else if (p.default) env.set(p.name, { node: p.default, ctx: defCtx || rootCtx() });
      else env.set(p.name, { av: dyn('missing argument') });
    }
    if (starParam) {
      env.set(starParam.name, unknownPositional
        ? { av: dyn('passed in with *args') }
        : { av: { k: 'list', items: extra.map((n) => ({ node: n, ctx: callCtx })), ctx: callCtx, tuple: true } });
    }
    if (kwParam) {
      const entries = [...extraKw].map(([key, valueNode]) => ({ key, valueNode, ctx: callCtx }));
      for (const s of args.kwSplats) entries.push({ splat: s, ctx: callCtx });
      env.set(kwParam.name, { av: { k: 'dict', entries, ctx: callCtx } });
    }
    return env;
  }

  // -------------------------------------------------------------------------------------------
  // Formatting

  formatCall(recv, args, node, ctx, isMap) {
    let auto = 0;
    let explicit = false;
    // str.format numbers {} fields from 0, also inside a format spec ("{:{}}" takes two)
    const next = (name) => {
      if (name === '') return auto++;
      if (/^\d+$/.test(name)) { explicit = true; return Number(name); }
      return name;
    };
    const r = V.splitFields(recv.val, 'format', (field, src) => {
      let argNode = null;
      const key = isMap ? null : next(field.arg);
      for (const inner of field.nested) {
        const m = /^[^.[!:]*/.exec(inner);
        if (!isMap) next(m ? m[0] : '');
      }
      if (typeof key === 'number') argNode = args.positional[key] || null;
      else if (typeof key === 'string') argNode = args.keywords.get(key) || null;
      if (argNode && argNode.splat) argNode = null;
      const suffix = (field.conversion !== null ? '!' + field.conversion : '') + (field.spec !== null ? ':' + field.spec : '');
      const base = argNode ? argNode.text + field.rest : field.arg + field.rest;
      const ph = V.phAtom({
        expr: argNode ? base + suffix : field.text,
        label: labelForExpr(base || field.text),
        origin: 'format',
        src: { mod: src.chunk.mod, start: src.start, end: src.end },
      });
      // {name} with no conversion, attribute, index or spec inserts str(value) as it is
      const plain = field.conversion === null && field.spec === null && field.rest === '';
      return argNode ? this.paramFieldAtoms(ph, argNode, ctx, plain) : [ph];
    }, this.valueOpts());
    if (explicit && auto) return dyn('a format string that mixes {} and {0}', node);
    if (!r.ok) return dyn('a format string Iris cannot read (' + r.reason + ')', node, paramsExtra(recv.val));
    return { k: 'str', val: r.val };
  }

  percentFormat(left, rightNode, node, ctx) {
    let positional = null;
    let mapping = null;
    let single = null;
    const right = rightNode;
    // with no %(key)s field, a dict on the right is one value, not a mapping
    const keyed = /%\(/.test(V.valText(left.val).replace(/%%/g, ''));
    if (right.type === 'tuple') positional = listItems(right).map((it) => it.node || null);
    else if (right.type === 'dictionary' && keyed) mapping = this.expr(right, ctx);
    else {
      const v = this.expr(right, ctx);
      if (v.k === 'list' && v.tuple && v.items.every((it) => it.node)) positional = v.items.map((it) => it.node);
      else if (v.k === 'dict' && keyed) mapping = v;
      else single = right;
    }
    let index = 0;
    const r = V.splitFields(left.val, 'percent', (field, src) => {
      let expr = field.text;
      let labelSrc = field.key || field.text;
      let valueNode = null;
      let valueCtx = ctx;
      if (field.key !== null && mapping) {
        const entry = mapping.entries.find((e) => (e.key !== undefined ? e.key === field.key : this.plainText(this.expr(e.keyNode, mapping.ctx)) === field.key));
        if (entry && entry.valueNode) {
          expr = entry.valueNode.text;
          labelSrc = expr;
          valueNode = entry.valueNode;
          valueCtx = entry.ctx || mapping.ctx;
        }
      } else if (field.key === null && positional) {
        const n = positional[index++];
        if (n) { expr = n.text; labelSrc = expr; valueNode = n; }
      } else if (field.key === null && single) {
        expr = single.text;
        labelSrc = expr;
        valueNode = single;
        index++;
      }
      const ph = V.phAtom({ expr, label: labelForExpr(labelSrc), origin: 'percent', src: { mod: src.chunk.mod, start: src.start, end: src.end } });
      // a bare %s (no flags, width or precision) inserts str(value) as it is
      const plain = /^%(?:\([^)]*\))?s$/.test(field.text);
      return valueNode ? this.paramFieldAtoms(ph, valueNode, valueCtx, plain) : [ph];
    }, this.valueOpts());
    if (!r.ok) return dyn('a % format Iris cannot read (' + r.reason + ')', node, paramsExtra(left.val));
    if (single && index > 1) return dyn('a % format with more fields than values', node);
    return { k: 'str', val: r.val };
  }

  joinCall(sep, args, node, ctx) {
    const argNode = args.positional[0];
    if (!argNode || argNode.splat) return dyn('joined from a list built at runtime', node);
    const list = this.expr(argNode, ctx);
    if (list.k !== 'list') return dyn(list.k === 'dyn' && list.reason === 'built in a loop' ? 'joined from a list built in a loop' : 'joined from a list built at runtime', node);
    if (list.items.some((it) => it.splat || it.dynItem)) return dyn('joined from a list built at runtime', node);
    const val = [];
    list.items.forEach((it, i) => {
      if (i > 0) {
        for (const a of sep.val) {
          if (a.t === 'text' && i > 1) val.push({ ...a, chunk: { ...a.chunk, editable: false, readonlyReason: 'this is the same separator as above; edit that one' } });
          else val.push(a);
        }
      }
      const v = it.av || this.expr(it.node, it.ctx || list.ctx);
      val.push(...this.toVal(v, it.node || argNode, it.ctx || list.ctx));
    });
    return { k: 'str', val };
  }

  replaceCall(recv, args, node, ctx) {
    // replace(old, new) only: a count (positional, or count= on 3.13+) replaces fewer matches
    if (args.positional.length !== 2 || args.keywords.size || args.kwSplats.length || args.positional.some((a) => a.splat)) return dyn('changed by .replace()', node);
    const oldV = this.expr(args.positional[0], ctx);
    if (oldV.k !== 'str' || !V.isPlainText(oldV.val) || !V.valText(oldV.val)) return dyn('changed by .replace()', node);
    const search = V.valText(oldV.val);
    const newNode = args.positional[1];
    const newV = this.expr(newNode, ctx);
    const name = 'replace:' + JSON.stringify(search);
    let uses = 0;
    const r = V.splitFields(recv.val, name, (field, src) => {
      uses++;
      if (newV.k === 'str') {
        if (uses === 1) return newV.val;
        // the same replacement text again: only its first copy is editable
        return newV.val.map((a) => (a.t === 'text' ? { ...a, chunk: { ...a.chunk, editable: false, readonlyReason: 'this is the same replacement text as above; edit that one' } } : a));
      }
      const ph = V.phAtom({ expr: newNode.text, label: labelForExpr(newNode.text), origin: 'format', src: { mod: src.chunk.mod, start: src.start, end: src.end } });
      // a parameter as the replacement makes the function a wrapper candidate (SPEC 5)
      return [newV.k === 'param' ? withParam(ph, newV) : ph];
    });
    if (!r.ok) return dyn('changed by .replace(): ' + r.reason, node, paramsExtra(recv.val));
    return { k: 'str', val: r.val };
  }

  // -------------------------------------------------------------------------------------------
  // Paths and text files

  pathOf(node, ctx) {
    const v = this.expr(node, ctx);
    if (v.k === 'path') return v;
    if (v.k === 'str' && V.isPlainText(v.val)) {
      const raw = V.valText(v.val).replace(/\\/g, '/');
      if (/^([A-Za-z]:)?\//.test(raw) || raw.startsWith('~')) return { k: 'path', anchor: 'outside', rel: raw };
      return { k: 'path', anchor: 'cwd', rel: raw };
    }
    return dyn("read from a file Iris can't locate", node);
  }

  pathJoin(base, partNodes, ctx, node) {
    if (base.k !== 'path') return base.k === 'dyn' ? base : dyn("read from a file Iris can't locate", node);
    let cur = base;
    for (const p of partNodes) {
      if (!p || p.splat) return dyn("read from a file Iris can't locate", node);
      const v = this.pathOf(p, ctx);
      if (v.k !== 'path') return v;
      if (v.anchor === 'outside') { cur = v; continue; }
      if (v.anchor === 'abs') { cur = v; continue; }
      cur = { k: 'path', anchor: cur.anchor, rel: cur.rel ? cur.rel + '/' + v.rel : v.rel };
    }
    return cur;
  }

  pathParent(p) {
    if (p.k !== 'path') return p;
    if (p.anchor === 'outside') return p;
    const norm = joinRel(p.rel);
    if (norm === '' || norm === '.') return { k: 'path', anchor: p.anchor, rel: '..' };
    if (norm.endsWith('..')) return { k: 'path', anchor: p.anchor, rel: norm + '/..' };
    return { k: 'path', anchor: p.anchor, rel: posixDir(norm) };
  }

  /**
   * A file object from open(path, ...), Path.open(...) or the arguments of Path.read_text(...).
   * @param {'open'|'path-open'|'read_text'} how  which signature the arguments follow
   */
  fileFromArgs(pathAV, args, node, ctx, how) {
    if (pathAV.k !== 'path') return pathAV.k === 'dyn' ? pathAV : dyn("read from a file Iris can't locate", node);
    if (args.starArgs.length || args.kwSplats.length) return dyn('opened with arguments known only at runtime', node);
    const positions = {
      open: { mode: 1, encoding: 3, newline: 5 },
      'path-open': { mode: 0, encoding: 2, newline: 4 },
      read_text: { mode: -1, encoding: 0, newline: 2 },
    }[how];
    const pick = (name) => {
      const pos = positions[name];
      const n = (pos >= 0 ? args.positional[pos] : null) || args.keywords.get(name);
      if (!n) return { absent: true };
      const v = this.expr(n, ctx);
      if (v.k === 'none') return { absent: true };
      if (v.k === 'str' && V.isPlainText(v.val)) return { value: V.valText(v.val) };
      return { unknown: true };
    };
    const mode = how === 'read_text' ? { value: 'r' } : pick('mode');
    return { k: 'file', path: pathAV, mode, encoding: pick('encoding'), newline: pick('newline'), node, fromMod: this.mod(node) };
  }

  fileContent(file, node) {
    if (file.k !== 'file') return file.k === 'dyn' ? file : dyn("read from a file Iris can't locate", node);
    if (file.mode.unknown || (file.mode.value && /b/.test(file.mode.value))) return dyn('read as bytes, not text', node);
    if (file.encoding.unknown) return dyn('read with an encoding known only at runtime', node);
    const enc = file.encoding.value ? file.encoding.value.toLowerCase().replace(/_/g, '-') : null;
    if (enc && !['utf-8', 'utf8', 'utf-8-sig', 'utf8-sig'].includes(enc)) return dyn('read with the ' + file.encoding.value + ' encoding', node);
    if (file.newline.unknown || (file.newline.value !== undefined && file.newline.value !== '')) return dyn('read with a newline setting Iris does not apply', node);
    const p = file.path;
    if (p.anchor === 'outside') return dyn("read from a file Iris can't locate (outside the project)", node);
    const candidates = new Set();
    if (p.anchor === 'abs') candidates.add(joinRel(p.rel));
    else {
      candidates.add(joinRel(p.rel));
      if (file.fromMod && file.fromMod.dir) candidates.add(joinRel(file.fromMod.dir, p.rel));
    }
    const found = [...candidates].map((rel) => this.pp.readTextFile(rel)).filter((r) => r.ok);
    if (!found.length) return dyn("read from a file Iris can't locate", node);
    if (found.length > 1) return dyn('read from a file that could be one of several (' + found.map((f) => f.rel).join(', ') + '), depending on the folder the app runs in', node);
    return this.fileText(found[0], file, enc, node);
  }

  textModule(f) {
    if (this.textMods.has(f.rel)) return this.textMods.get(f.rel);
    const tm = { rel: f.rel, text: f.text, offsets: new OffsetMap(f.text, f.bom), newline: f.newline, bom: f.bom, isTextFile: true, byteLength: f.bytes.length };
    this.textMods.set(f.rel, tm);
    return tm;
  }

  fileText(f, file, enc, node) {
    // without encoding=, Python decodes with the locale's encoding (cp1252 on most Windows PCs,
    // UTF-8 elsewhere): a file with any non-ASCII byte (a BOM too) reads differently per machine
    if (!enc && f.bytes && f.bytes.some((b) => b >= 0x80)) {
      return dyn('read without encoding="utf-8", so its text depends on the computer the app runs on', node);
    }
    const tm = this.textModule(f);
    const keepNewlines = file.newline.value === '';
    let value = '';
    const starts = [];
    const ends = [];
    const t = f.text;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (!keepNewlines && c === 13) {
        const e = t.charCodeAt(i + 1) === 10 ? i + 2 : i + 1;
        value += '\n';
        starts.push(i);
        ends.push(e);
        i = e - 1;
        continue;
      }
      value += t[i];
      starts.push(i);
      ends.push(i + 1);
    }
    const chunk = V.makeChunk({ mod: tm, info: null, kind: 'file', start: 0, end: t.length, atEnd: true });
    if (keepNewlines) { chunk.editable = false; chunk.readonlyReason = "opened with newline='', so its line endings are sent as they are"; }
    // eslint-disable-next-line no-control-regex
    if (!enc && /[^\x00-\x7f]/.test(t)) {
      chunk.editable = false;
      chunk.readonlyReason = 'opened without encoding="utf-8", so its non-English characters depend on the computer the app runs on';
    }
    const val = [];
    if (f.bom && enc !== 'utf-8-sig' && enc !== 'utf8-sig') {
      val.push(V.dynAtom({ expr: 'BOM', reason: 'an invisible byte order mark at the start of the file, which Python reads as text', src: { mod: tm, start: 0, end: 0 } }));
      chunk.editable = false;
      chunk.readonlyReason = 'the file starts with a byte order mark that Python reads as text';
    }
    val.push(V.textAtom(chunk, value, Int32Array.from(starts), Int32Array.from(ends)));
    return { k: 'str', val };
  }

  // -------------------------------------------------------------------------------------------
  // Conversions

  /**
   * Converts an AV to text atoms for a text position (`node` is the expression there).
   * Placeholders and dynamic pieces show the expression where reading stopped: a parameter
   * that a wrapper's caller passed on shows the caller's argument, a name assigned twice shows
   * the name, a constant built by a call shows that call.
   */
  toVal(av, node, ctx) {
    const at = (n) => ({ expr: n.text, src: srcOf(this.mod(n), n) });
    switch (av.k) {
      case 'str': return av.val;
      case 'param': {
        const p = at(av.node || node);
        return [V.phAtom({ ...p, label: labelForExpr(p.expr), origin: 'param', param: { fn: av.fn, name: av.name, path: av.path } })];
      }
      case 'concat': {
        const p = at(av.node);
        return [V.phAtom({ ...p, label: labelForExpr(p.expr), origin: 'concat' })];
      }
      case 'enum':
        if ((av.strEnum || av.strMixin) && av.value && av.value.k === 'str') return av.value.val;
        return [V.dynAtom({ ...at(node), reason: 'an Enum member, not its text' })];
      case 'dyn': {
        const atom = V.dynAtom({ ...at(av.node && this.mod(av.node) ? av.node : node), reason: av.reason });
        return [Array.isArray(av.params) && av.params.length ? { ...atom, params: av.params } : atom];
      }
      default: return [V.dynAtom({ ...at(node), reason: reasonFor(av) })];
    }
  }

  /**
   * True when an expression is rooted at a name that a function parameter binds where it is used
   * (q, q.name, q["k"], q.strip()): the only fields that can depend on a wrapper's argument.
   * @param {object} node
   * @returns {boolean}
   */
  rootIsParameter(node) {
    let n = node;
    for (;;) {
      if (n.type === 'attribute') n = n.childForFieldName('object');
      else if (n.type === 'subscript') n = n.childForFieldName('value');
      else if (n.type === 'call' && n.childForFieldName('function') && n.childForFieldName('function').type === 'attribute') n = n.childForFieldName('function');
      else if (n.type === 'parenthesized_expression' && n.namedChildren.length === 1) n = n.namedChildren[0];
      else break;
      if (!n) return false;
    }
    if (n.type !== 'identifier') return false;
    const first = this.scope(n);
    for (let s = first; s; s = s.parent) {
      if (s.kind === 'class' && s !== first) continue;
      const bs = s.get(n.text);
      if (bs.length) return bs.some((b) => b.kind === 'param');
    }
    return false;
  }

  /** Text of a plain literal AV, else null. */
  plainText(av) {
    return av && av.k === 'str' && V.isPlainText(av.val) ? V.valText(av.val) : null;
  }
}

function reasonFor(av) {
  switch (av.k) {
    case 'call': return 'built by a function call';
    case 'objattr': return 'read from an object at runtime';
    case 'coro': return 'built by a function call';
    case 'list': return 'a list, not text';
    case 'dict': return 'a dictionary, not text';
    case 'num': return 'a number, not text';
    case 'bool': return 'a true/false value, not text';
    case 'none': return 'None, not text';
    case 'ext': return av.builtin ? 'defined outside the files Iris read' : 'comes from the ' + av.qual.split('.')[0] + ' package';
    case 'module': return 'a module, not text';
    case 'func': return 'a function, not text';
    case 'class': return 'a class, not text';
    case 'self':
    case 'instance': return 'an object, not text';
    case 'file': return 'a file, not text';
    case 'path': return 'a path, not text';
    default: return 'not text';
  }
}

/** The `<selfName>.X` attribute nodes inside an assignment target (tuple targets included). */
function selfTargets(target, selfName) {
  const out = [];
  if (!target) return out;
  const stack = [target];
  while (stack.length) {
    const n = stack.pop();
    if (n.type === 'attribute') {
      const obj = n.childForFieldName('object');
      if (obj && obj.type === 'identifier' && obj.text === selfName) out.push(n);
      continue;
    }
    if (['pattern_list', 'tuple_pattern', 'list_pattern', 'parenthesized_expression', 'expression_list', 'tuple', 'list', 'list_splat_pattern'].includes(n.type)) {
      for (const c of n.namedChildren) stack.push(c);
    }
  }
  return out;
}

function sameNodeAs(a, b) {
  return Boolean(a && b) && a.startIndex === b.startIndex && a.endIndex === b.endIndex && a.type === b.type;
}

/** Lists, tuples and dicts: values whose contents can change after they are made. */
function isContainer(av) {
  return Boolean(av) && (av.k === 'list' || av.k === 'dict');
}

/** A new container with the same items (x.copy(), list(x)): no name owns it yet. */
function freshCopy(av) {
  const out = { ...av };
  delete out.owner;
  delete out.ownerScope;
  return out;
}

/**
 * A ctx in which `scope`'s reading window ends at `node`: the call that sends the prompt (or the
 * wrapper call that leads to it). Changes made to a list before that point still count.
 * @param {object} ctx
 * @param {object} scope
 * @param {object} node
 */
function withWindow(ctx, scope, node) {
  const windowEnds = new Map(ctx.windowEnds || []);
  windowEnds.set(scope, node);
  return { ...ctx, windowEnds };
}

/**
 * Several imports that bind a name to the same module object count as one binding: Python's
 * `import urllib.error` and `import urllib.request` both bind `urllib` to the urllib package, and
 * `from x import y` written twice binds the same `y`. Returns the bindings unchanged when they
 * differ in any way, or the earliest unconditional one (else the earliest) when they agree.
 * @param {object[]} bases
 * @param {object} root  the scope's node
 * @returns {object[]}
 */
function sameImport(bases, root) {
  const key = (b) => {
    if (b.kind === 'import') return 'import:' + b.imp.module;
    if (b.kind === 'importfrom') return 'from:' + b.imp.level + ':' + b.imp.module + ':' + b.imp.name;
    return null;
  };
  const first = key(bases[0]);
  if (first === null || !bases.every((b) => key(b) === first)) return bases;
  const sorted = [...bases].sort((a, b) => a.pos - b.pos);
  return [sorted.find((b) => innermostBlock(b.stmt, root).id === root.id) || sorted[0]];
}

module.exports = { Evaluator, parseArgs, dictEntries, listItems, withEnv, withWindow, rootCtx, dyn, decoratorName, isContainer };
