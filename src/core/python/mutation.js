'use strict';

// Can a list or dict change between the moment it is made and the moment a prompt is sent?
// SPEC 5 reads "a list built by appends/pushes in straight-line code before the call" and calls
// everything else dynamic. A container bound to a name is read only when every other mention of
// that name (in its own scope, nested functions, and other project files that import it) is one of:
//   - a read: len(x), print(x), x[0] in an expression, f"{x}", `if x:`, passing it to an AI call,
//     to code outside the project (assumed not to change what it is given), or to a project
//     function that only reads that parameter;
//   - x.append(item) / x.extend(list) written as a statement in straight-line code before the
//     call (applied in order); a reassigned item (x[key] = value) is 'assigned in more than one
//     place', as SPEC 5 says;
//   - another name for it (y = x), a copy (y = x.copy(), list(x), x + [...]) or a loop over it,
//     when nothing changes it through that name.
// Anything else (a change in a loop, inside a condition, by another function, through an item,
// after being stored somewhere else...) makes the container dynamic, with a plain reason.
//
// Alias modes, for a name y that holds something of the container x:
//   'same'  y is x                       any change through y changes x
//   'copy'  y holds x's items (a copy)    only changes inside y's items change x
//   'item'  y is one of x's items        any change through y changes x

const { innermostBlock, loopsAround, contains, scopeOfNode } = require('./scopes');
const { escapeRegExp } = require('./util');

const MUTATORS = new Set([
  'append', 'extend', 'insert', 'pop', 'remove', 'clear', 'sort', 'reverse',
  'update', 'setdefault', 'popitem', 'add', 'discard',
  'difference_update', 'intersection_update', 'symmetric_difference_update',
  '__setitem__', '__delitem__', '__iadd__', '__imul__', '__ior__',
]);
const ITEM_GETTERS = new Set(['get', '__getitem__', 'values', 'items']);
const CONTAINER_READS = new Set(['count', 'index', 'keys', '__len__', '__contains__']);
const LOG_METHODS = new Set(['debug', 'info', 'warning', 'warn', 'error', 'exception', 'critical', 'log']);
// str methods that only read their arguments: ' '.join(parts), '{}'.format(x)
const STRING_READERS = new Set(['join', 'format', 'format_map']);
const READ_BUILTINS = new Set([
  'print', 'len', 'str', 'repr', 'ascii', 'format', 'isinstance', 'issubclass', 'type', 'id', 'bool',
  'hash', 'any', 'all', 'sum', 'min', 'max', 'callable', 'hasattr', 'getattr', 'vars', 'dir',
]);
const COPY_BUILTINS = new Set(['list', 'tuple', 'dict', 'set', 'frozenset', 'sorted', 'reversed', 'enumerate', 'zip', 'iter', 'filter', 'map']);
const MUTATING_EXTERNALS = new Set([
  'random.shuffle', 'heapq.heappush', 'heapq.heappop', 'heapq.heapify', 'heapq.heapreplace',
  'heapq.heappushpop', 'bisect.insort', 'bisect.insort_left', 'bisect.insort_right',
  'operator.setitem', 'operator.delitem', 'operator.iadd', 'operator.iconcat',
]);
const COPY_EXTERNALS = new Set(['copy.copy']);
const PASS_THROUGH = new Set(['parenthesized_expression', 'boolean_operator', 'conditional_expression']);
const CONTAINER_LITERALS = new Set(['list', 'tuple', 'set', 'dictionary', 'pair', 'expression_list']);
const MAX_ALIAS_DEPTH = 4;
const CANNOT_FOLLOW = 'used in a way Iris cannot follow';

/** The mode of z relative to x, when y has mode m1 relative to x and z has mode m2 relative to y. */
function compose(m1, m2) {
  return m2 === 'same' ? m1 : m2;
}

/**
 * Finds and classifies the mentions of container names. One instance per scan.
 */
class MutationAnalyzer {
  /**
   * @param {import('./resolve').Evaluator} ev
   */
  constructor(ev) {
    this.ev = ev;
    this.mentionCache = new Map();
    this.lateCache = new Map();
    this.active = new Set();
  }

  // -------------------------------------------------------------------------------------------
  // Mentions

  /**
   * Every identifier in `scope` (and the scopes nested in it) that refers to the binding of
   * `name` in `scope`, in document order.
   * @param {object} scope
   * @param {string} name
   * @returns {object[]}
   */
  mentionsIn(scope, name) {
    const mod = this.ev.modOfScope(scope);
    const key = mod.rel + ':' + scope.node.startIndex + ':' + scope.node.endIndex + ':' + name;
    if (this.mentionCache.has(key)) return this.mentionCache.get(key);
    const out = [];
    const root = scope.node.type === 'module' ? scope.node : scope.node.childForFieldName('body') || scope.node;
    const stack = [root];
    while (stack.length) {
      const n = stack.pop();
      if (n.type === 'identifier' && n.text === name && isReference(n)) {
        const s = scopeOfNode(n, mod.scopes) || mod.moduleScope;
        if (resolvesTo(s, name, scope)) out.push(n);
      }
      const kids = n.namedChildren;
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    this.mentionCache.set(key, out);
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // Classification of one mention

  /**
   * What one mention does to the container it names.
   * @param {object} mention  an identifier, or an attribute node for obj.NAME mentions
   * @param {number} [depth]  alias depth
   * @returns {{ kind: string, at?: number, reason?: string, arg?: object, keyNode?: object, valueNode?: object, target?: object, mode?: string, stmt?: object }}
   *   kind: 'read' | 'append' | 'extend' | 'setitem' | 'mutate' | 'escape' | 'rebind' | 'alias';
   *   `at` is how deep inside the container a change happens (0: the container itself).
   */
  classify(mention, depth = 0) {
    let cur = mention;
    const path = [];
    for (;;) {
      const p = cur.parent;
      if (!p) return { kind: 'read' };
      if (p.type === 'subscript' && sameNode(p.childForFieldName('value'), cur)) { path.push('item'); cur = p; continue; }
      if (p.type === 'attribute' && sameNode(p.childForFieldName('object'), cur)) {
        const name = p.childForFieldName('attribute').text;
        const g = p.parent;
        if (g && g.type === 'call' && sameNode(g.childForFieldName('function'), p)) {
          const m = this.method(path, name, g);
          if (m.next === 'item') { path.push('item'); cur = g; continue; }
          if (m.next === 'copy') return this.flowOf(g, 'copy', depth);
          return m;
        }
        path.push('attr');
        cur = p;
        continue;
      }
      if (p.type === 'parenthesized_expression') { cur = p; continue; }
      break;
    }
    return this.context(cur, path, depth);
  }

  /** A method called on the container (path empty) or on something inside it. */
  method(path, name, call) {
    const at = path.length;
    if (at === 0) {
      if ((name === 'append' || name === 'extend') && isStatement(call)) {
        const args = callArgs(call);
        if (args.length === 1 && args[0].type !== 'list_splat' && args[0].type !== 'keyword_argument' && args[0].type !== 'dictionary_splat') {
          return { kind: name, at, arg: args[0], stmt: statementOf(call) };
        }
      }
      if (MUTATORS.has(name)) return { kind: 'mutate', at, reason: 'changed with .' + name + '()' };
      if (name === 'copy') return { next: 'copy' };
      if (ITEM_GETTERS.has(name)) return { next: 'item' };
      if (CONTAINER_READS.has(name)) return { kind: 'read' };
      return { kind: 'escape', reason: 'used with .' + name + '()' };
    }
    if (MUTATORS.has(name)) return { kind: 'mutate', at, reason: 'a part of it is changed with .' + name + '()' };
    if (ITEM_GETTERS.has(name)) return { next: 'item' };
    return { kind: 'read' };
  }

  /** The context of the outermost expression of an access chain. */
  context(cur, path, depth) {
    const p = cur.parent;
    const at = path.length;
    switch (p.type) {
      case 'assignment': {
        const left = p.childForFieldName('left');
        const right = p.childForFieldName('right');
        if (left && within(cur, left)) {
          if (!at) return { kind: 'rebind' };
          if (sameNode(left, cur) && at === 1 && cur.type === 'subscript' && right) {
            return { kind: 'setitem', at: 0, keyNode: cur.childForFieldName('subscript'), valueNode: right, stmt: statementOf(p) };
          }
          return { kind: 'mutate', at: at - 1, reason: (at > 1 ? 'a part of it is changed' : 'changed') + ' by an assignment' };
        }
        if (right && sameNode(right, cur)) return this.storedIn(left, at ? 'item' : 'same');
        return { kind: 'escape', reason: CANNOT_FOLLOW };
      }
      case 'augmented_assignment': {
        const left = p.childForFieldName('left');
        if (left && within(cur, left)) return at ? { kind: 'mutate', at: at - 1, reason: 'changed with +=' } : { kind: 'rebind' };
        return { kind: 'escape', reason: 'added to another list' };
      }
      case 'delete_statement':
        return at ? { kind: 'mutate', at: at - 1, reason: 'a part of it is deleted' } : { kind: 'rebind' };
      case 'expression_list':
        if (p.parent && p.parent.type === 'delete_statement') return at ? { kind: 'mutate', at: at - 1, reason: 'a part of it is deleted' } : { kind: 'rebind' };
        return this.flowOf(cur, at ? 'item' : 'same', depth, true);
      case 'keyword_argument':
      case 'argument_list':
        return this.callArgument(cur, at, depth);
      case 'list_splat':
      case 'dictionary_splat':
        if (p.parent && p.parent.type === 'argument_list') return this.callArgument(cur, at, depth);
        return this.flowOf(p, at ? 'item' : 'copy', depth, true);
      case 'interpolation':
      case 'expression_statement':
      case 'comparison_operator':
      case 'not_operator':
      case 'if_statement':
      case 'elif_clause':
      case 'while_statement':
      case 'assert_statement':
      case 'unary_operator':
      case 'subscript': // used as a key: y[x]
      case 'call': // called: x(...)
      case 'global_statement':
      case 'nonlocal_statement':
        return { kind: 'read' };
      case 'binary_operator': {
        const op = p.childForFieldName('operator');
        if (op && op.type === '+') return this.flowOf(p, at ? 'item' : 'copy', depth);
        return { kind: 'read' };
      }
      case 'boolean_operator':
      case 'conditional_expression': {
        const cond = p.type === 'conditional_expression' ? p.namedChildren[1] : null;
        if (cond && sameNode(cond, cur)) return { kind: 'read' };
        return this.context(p, path, depth); // the value flows on
      }
      case 'for_statement':
      case 'for_in_clause': {
        const right = p.childForFieldName('right');
        if (right && sameNode(right, cur)) return this.loopOver(p);
        return { kind: 'rebind' };
      }
      case 'list':
      case 'tuple':
      case 'set':
      case 'dictionary':
      case 'pair':
        return this.flowOf(cur, at ? 'item' : 'same', depth, true);
      case 'named_expression':
        return this.storedIn(p.childForFieldName('name'), at ? 'item' : 'same');
      case 'return_statement':
        return { kind: 'escape', reason: 'returned to other code' };
      case 'yield':
        return { kind: 'escape', reason: 'yielded to other code' };
      default:
        return { kind: 'escape', reason: CANNOT_FOLLOW };
    }
  }

  /** `target = <the container or something of it>`. */
  storedIn(target, mode) {
    const assignment = target && target.parent;
    if (assignment && assignment.type === 'assignment' && assignment.parent && assignment.parent.type === 'assignment') {
      return { kind: 'escape', reason: 'given to several names at once' };
    }
    if (target && target.type === 'identifier') return { kind: 'alias', target, mode };
    return { kind: 'escape', reason: 'stored on an object or unpacked' };
  }

  /** for item in x: the loop variable is each item in turn. */
  loopOver(loop) {
    const left = loop.childForFieldName('left');
    if (left && left.type === 'identifier') return { kind: 'alias', target: left, mode: 'item' };
    return { kind: 'escape', reason: 'unpacked in a loop' };
  }

  /**
   * Where a value that holds the container (or its items) goes. `mode` is that value's relation
   * to the container; `stored` says the value was placed inside a new list or dict literal, which
   * then holds the container as an item.
   */
  flowOf(node, mode, depth, stored = false) {
    let cur = node;
    let m = mode;
    if (stored) {
      // the new list or dict holds the container (or its items) as items
      while (cur.parent && (CONTAINER_LITERALS.has(cur.parent.type) || PASS_THROUGH.has(cur.parent.type))) cur = cur.parent;
      m = 'copy';
    }
    while (cur.parent && PASS_THROUGH.has(cur.parent.type)) cur = cur.parent;
    const p = cur.parent;
    if (!p) return { kind: 'read' };
    switch (p.type) {
      case 'assignment': {
        const right = p.childForFieldName('right');
        if (right && sameNode(right, cur)) return this.storedIn(p.childForFieldName('left'), m);
        return { kind: 'escape', reason: CANNOT_FOLLOW };
      }
      case 'named_expression':
        return this.storedIn(p.childForFieldName('name'), m);
      case 'keyword_argument':
      case 'argument_list':
        return this.callArgument(cur, m === 'same' ? 0 : 1, depth);
      case 'for_statement':
      case 'for_in_clause': {
        const right = p.childForFieldName('right');
        if (right && sameNode(right, cur)) return this.loopOver(p);
        return { kind: 'escape', reason: CANNOT_FOLLOW };
      }
      case 'return_statement':
        return { kind: 'escape', reason: 'returned to other code' };
      case 'yield':
        return { kind: 'escape', reason: 'yielded to other code' };
      case 'expression_statement':
      case 'interpolation':
      case 'comparison_operator':
      case 'if_statement':
      case 'while_statement':
        return { kind: 'read' };
      case 'binary_operator':
        return this.flowOf(p, m, depth);
      default:
        if (CONTAINER_LITERALS.has(p.type) || p.type === 'list_splat' || p.type === 'dictionary_splat') return this.flowOf(cur, m, depth, true);
        return { kind: 'escape', reason: CANNOT_FOLLOW };
    }
  }

  /**
   * The container (or a part of it) is an argument of a call. `at` > 0 when what is passed is
   * inside the container (an item, or a new list holding its items).
   */
  callArgument(cur, at, depth) {
    const { call, position, keyword, splat } = argumentPlace(cur);
    if (!call) return { kind: 'escape', reason: CANNOT_FOLLOW };
    const fn = call.childForFieldName('function');
    if (!fn) return { kind: 'escape', reason: 'passed to code Iris cannot follow' };
    if (fn.type === 'attribute') {
      const method = fn.childForFieldName('attribute').text;
      if (LOG_METHODS.has(method)) return { kind: 'read' };
      if (STRING_READERS.has(method) && this.isStringValue(fn.childForFieldName('object'))) return { kind: 'read' };
      // other.append(x) / other.extend(x): the list `other` now holds it (or its items)
      const obj = fn.childForFieldName('object');
      if ((method === 'append' || method === 'extend' || method === 'insert') && obj && obj.type === 'identifier') {
        return { kind: 'alias', target: obj, mode: 'copy' };
      }
    }
    const label = fn.text.length > 40 ? fn.text.slice(0, 40) + '...' : fn.text;
    const callee = this.ev.expr(fn, this.ev.rootCtx());
    if (callee.k === 'func') {
      return this.functionReads(callee, position, keyword, splat, depth, at ? 'item' : 'same')
        ? { kind: 'read' } : { kind: 'escape', reason: 'passed to ' + label + '(), which may change it' };
    }
    if (callee.k === 'class') {
      const init = this.initOf(callee.scope);
      if (!init) return { kind: 'read' };
      return this.functionReads({ k: 'func', scope: init, bound: { k: 'self', cls: callee.scope } }, position, keyword, splat, depth, at ? 'item' : 'same')
        ? { kind: 'read' } : { kind: 'escape', reason: 'passed to ' + label + '(), which may keep or change it' };
    }
    if (this.ev.isAiCall && this.ev.isAiCall(call)) return { kind: 'read' };
    switch (callee.k) {
      case 'ext': {
        const q = callee.qual;
        if (callee.builtin) {
          const b = q.slice('builtins.'.length);
          if (READ_BUILTINS.has(b)) return { kind: 'read' };
          if (COPY_BUILTINS.has(b)) return this.flowOf(call, at ? 'item' : 'copy', depth);
          return { kind: 'escape', reason: 'passed to ' + label + '()' };
        }
        if (MUTATING_EXTERNALS.has(q)) return { kind: 'mutate', at, reason: 'changed by ' + label + '()' };
        if (COPY_EXTERNALS.has(q)) return this.flowOf(call, at ? 'item' : 'copy', depth);
        return { kind: 'read' };
      }
      case 'call':
      case 'objattr':
        return this.externalRoot(callee) ? { kind: 'read' } : { kind: 'escape', reason: 'passed to ' + label + '()' };
      default:
        return { kind: 'escape', reason: 'passed to ' + label + '()' };
    }
  }

  /** True when an expression is a str: a string literal, or a value the evaluator reads as text. */
  isStringValue(node) {
    if (!node) return false;
    if (node.type === 'string' || node.type === 'concatenated_string') return true;
    return this.ev.expr(node, this.ev.rootCtx()).k === 'str';
  }

  /** True when a value made at runtime comes from code outside the project (an SDK client...). */
  externalRoot(av) {
    let cur = av;
    for (let i = 0; cur && i < 16; i++) {
      if (cur.k === 'ext') return !cur.builtin;
      if (cur.k === 'objattr') { cur = cur.base; continue; }
      if (cur.k === 'call') {
        if (cur.qual) return !cur.qual.startsWith('builtins.');
        cur = cur.recv || null;
        continue;
      }
      return false;
    }
    return false;
  }

  initOf(cls) {
    for (const s of cls.children) if (s.kind === 'function' && s.name === '__init__') return s;
    return null;
  }

  /**
   * A project function only reads the parameter that receives the value (passed with `mode`
   * relative to the container).
   */
  functionReads(fn, position, keyword, splat, depth, mode) {
    if (splat || depth >= MAX_ALIAS_DEPTH) return false;
    const scope = fn.scope;
    if (!scope || scope.kind !== 'function') return false;
    let param = null;
    if (keyword) param = scope.params.get(keyword) || null;
    else if (position >= 0) {
      const positional = scope.paramOrder.filter((p) => !p.star && !p.kwOnly);
      const offset = fn.bound && scope.parent && scope.parent.kind === 'class' && !isStatic(scope) ? 1 : 0;
      param = positional[position + offset] || null;
    }
    if (!param || param.star) return false;
    if (scope.get(param.name).length !== 1) return false; // the parameter is reassigned
    return this.nameReads(scope, param.name, null, depth + 1, mode);
  }

  /**
   * True when nothing changes the container through the name `name` of scope `owner`, which
   * holds it with `mode` (see the alias modes above). `except` is a node to skip (its binding).
   */
  nameReads(owner, name, except, depth, mode) {
    if (depth >= MAX_ALIAS_DEPTH) return false;
    for (const m of this.mentionsIn(owner, name)) {
      if (except && sameNode(m, except)) continue;
      const c = this.classify(m, depth);
      if (c.kind === 'read' || c.kind === 'rebind') continue;
      if (c.kind === 'alias') {
        if (this.aliasReads(c.target, depth + 1, compose(mode, c.mode))) continue;
        return false;
      }
      // in a copy, changes to the copy itself (not to its items) leave the original alone
      if (mode === 'copy' && c.at === 0 && (c.kind === 'append' || c.kind === 'extend' || c.kind === 'setitem' || c.kind === 'mutate')) continue;
      return false;
    }
    return true;
  }

  /** True when nothing changes the container through the alias `target` (an identifier). */
  aliasReads(target, depth, mode) {
    if (depth >= MAX_ALIAS_DEPTH) return false;
    const mod = this.ev.mod(target);
    const scope = scopeOfNode(target, mod.scopes) || mod.moduleScope;
    const owner = bindingScope(scope, target.text);
    if (!owner) return false;
    if (mode !== 'copy' && owner.get(target.text).some((b) => b.kind === 'augassign')) return false;
    return this.nameReads(owner, target.text, target, depth, mode);
  }

  // -------------------------------------------------------------------------------------------
  // Checks

  /**
   * Checks the container bound to `name` in `scope` by `binding`, read at `use` (null: after the
   * scope has run). Returns the straight-line changes to apply, in order, or why it is dynamic.
   * @param {object} scope
   * @param {string} name
   * @param {object} binding
   * @param {object|null} use  the identifier being read
   * @param {object} ctx  evaluation context (ctx.windowEnds: scope -> the call that sends the prompt)
   * @returns {{ ok: true, events: object[] } | { ok: false, reason: string }}
   */
  check(scope, name, binding, use, ctx, readKey = null) {
    const mod = this.ev.modOfScope(scope);
    const key = mod.rel + ':' + binding.target.startIndex + ':' + binding.kind + ':' + name + ':' + (use ? use.startIndex : 'late') + ':' + JSON.stringify(readKey);
    if (this.active.has(key)) return { ok: false, reason: 'refers to itself' };
    this.active.add(key);
    try {
      return use ? this.checkAt(scope, name, binding, use, ctx, readKey) : this.checkLate(scope, name, binding, mod, ctx, readKey);
    } finally {
      this.active.delete(key);
    }
  }

  checkAt(scope, name, binding, use, ctx, readKey = null) {
    const root = scope.node;
    const end = ctx && ctx.windowEnds ? ctx.windowEnds.get(scope) : null;
    const anchor = end && end.endIndex > use.endIndex ? end : use;
    const limit = anchor.endIndex;
    const events = [];
    let aliased = false;
    for (const m of this.mentionsIn(scope, name)) {
      if (within(m, use)) continue;
      if (m.startIndex < binding.pos) continue;
      const c = this.classify(m);
      if (c.kind === 'read' || c.kind === 'rebind') continue;
      if (this.writesOtherKey(c, readKey, ctx)) continue;
      if (c.kind === 'alias') {
        aliased = true;
        if (!this.aliasReads(c.target, 1, c.mode)) return { ok: false, reason: 'changed through another name' };
        continue;
      }
      if (m.startIndex >= limit) {
        // after the call: it matters only through a loop around the call but not the binding
        if (loopsAround(anchor, root).some((L) => contains(L, m) && !contains(L, binding.stmt))) {
          return { ok: false, reason: (c.reason || 'changed') + ' later in a loop' };
        }
        continue;
      }
      if (innerScope(m, scope, this.ev)) return { ok: false, reason: (c.reason || 'changed') + ' in a nested function' };
      if (c.kind === 'setitem') return { ok: false, reason: 'assigned in more than one place' };
      if (c.kind === 'append' || c.kind === 'extend') {
        const blk = innermostBlock(c.stmt, root);
        if (loopsAround(c.stmt, root).some((L) => !contains(L, binding.stmt))) return { ok: false, reason: 'built in a loop' };
        if (blk.id !== root.id && !contains(blk, anchor)) return { ok: false, reason: 'changed inside a condition' };
        events.push(c);
        continue;
      }
      return { ok: false, reason: c.reason || 'changed elsewhere in the code' };
    }
    if (aliased && scope.get(name).some((b) => b.kind === 'augassign')) {
      return { ok: false, reason: 'changed with += while another name holds it' };
    }
    return { ok: true, events };
  }

  /**
   * The container once its scope has run (module or class globals read from a function): only
   * top-level straight-line changes count, and nothing else in the project may change it.
   */
  checkLate(scope, name, binding, mod, ctx, readKey = null) {
    const key = mod.rel + ':' + binding.target.startIndex + ':' + name + ':' + JSON.stringify(readKey);
    if (this.lateCache.has(key)) return this.lateCache.get(key);
    const result = this.checkLateNow(scope, name, binding, mod, ctx, readKey);
    this.lateCache.set(key, result);
    return result;
  }

  checkLateNow(scope, name, binding, mod, ctx, readKey = null) {
    const root = scope.node;
    const events = [];
    // A module or class body has run completely before its functions are called. A function's
    // local read by a nested function (a closure) may be read at any point of the function.
    const finished = scope.kind === 'module' || scope.kind === 'class';
    for (const m of this.mentionsIn(scope, name)) {
      if (m.startIndex < binding.pos && !innerScope(m, scope, this.ev)) continue;
      const c = this.classify(m);
      if (c.kind === 'read' || c.kind === 'rebind') continue;
      if (this.writesOtherKey(c, readKey, ctx)) continue;
      if (c.kind === 'alias') {
        if (!this.aliasReads(c.target, 1, c.mode)) return { ok: false, reason: 'changed through another name' };
        continue;
      }
      const top = !innerScope(m, scope, this.ev);
      if (c.kind === 'setitem') return { ok: false, reason: 'assigned in more than one place' };
      if (!finished && (c.kind === 'append' || c.kind === 'extend')) return { ok: false, reason: 'changed while the function runs' };
      if (top && (c.kind === 'append' || c.kind === 'extend')
        && innermostBlock(c.stmt, root).id === root.id && !loopsAround(c.stmt, root).length) {
        events.push(c);
        continue;
      }
      return { ok: false, reason: (c.reason || 'changed') + (top ? '' : ' in a function') };
    }
    if (scope.kind === 'module') {
      const other = this.otherModules(mod, name);
      if (other) return { ok: false, reason: other };
    }
    if (scope.kind === 'class') {
      const attr = this.attributeWrites(name, scope);
      if (attr) return { ok: false, reason: attr };
    }
    return { ok: true, events };
  }

  /** A direct write to a different, exactly known dictionary key cannot replace this field. */
  writesOtherKey(change, readKey, ctx) {
    if (readKey === null || change.kind !== 'setitem' || !change.keyNode) return false;
    const key = this.ev.literalKey(change.keyNode, ctx);
    return key !== null && key.v !== readKey;
  }

  /** A change made to module `mod`'s global `name` from another project file, or null. */
  otherModules(mod, name) {
    const re = new RegExp('\\b' + escapeRegExp(name) + '\\b');
    for (const rel of this.ev.pp.grep(re)) {
      if (rel === mod.rel || !rel.endsWith('.py')) continue;
      const other = this.ev.pp.module(rel);
      if (!other || other.error) continue;
      // names bound by `from <mod> import name [as alias]` (in any scope), and `from <mod> import *`
      for (const s of other.scopes.values()) {
        for (const [local, list] of s.bindings) {
          for (const b of list) {
            const hit = (b.kind === 'importfrom' && b.imp.name === name) || (b.kind === 'star' && !s.get(name).length);
            if (!hit) continue;
            const m = this.ev.moduleValue(other, b.imp.module, b.imp.level);
            if (m.k !== 'module' || m.rel !== mod.rel) continue;
            const alias = b.kind === 'star' ? name : local;
            if (!this.nameReads(s, alias, b.kind === 'star' ? null : b.target, 1, 'same')) return 'changed in ' + rel;
          }
        }
      }
      // <module>.name, where the object is this module
      const stack = [other.root];
      while (stack.length) {
        const n = stack.pop();
        if (n.type === 'attribute' && n.childForFieldName('attribute').text === name) {
          const obj = this.ev.expr(n.childForFieldName('object'), this.ev.rootCtx());
          if (obj.k === 'module' && obj.rel === mod.rel) {
            const c = this.classify(n, 1);
            const fine = c.kind === 'read' || (c.kind === 'alias' && this.aliasReads(c.target, 2, c.mode));
            if (!fine) return (c.reason || 'changed') + ' in ' + rel;
          }
        }
        for (const c of n.namedChildren) stack.push(c);
      }
    }
    return null;
  }

  /** A change to the class attribute `name` made through an attribute (self.name.append()), or null. */
  attributeWrites(name, cls) {
    const re = new RegExp('\\.' + escapeRegExp(name) + '\\b');
    for (const rel of this.ev.pp.grep(re)) {
      if (!rel.endsWith('.py')) continue;
      const m = this.ev.pp.module(rel);
      if (!m || m.error) continue;
      const stack = [m.root];
      while (stack.length) {
        const n = stack.pop();
        if (n.type === 'attribute' && n.childForFieldName('attribute').text === name) {
          const c = this.classify(n, 1);
          const fine = c.kind === 'read' || (c.kind === 'alias' && this.aliasReads(c.target, 2, c.mode));
          if (!fine && this.attributeMayBe(n, cls)) return (c.reason || 'changed') + ' through .' + name + ' in ' + rel;
        }
        for (const c of n.namedChildren) stack.push(c);
      }
    }
    return null;
  }

  /**
   * An assignment to `<obj>.name` anywhere in the project (obj.name = ..., obj.name += ...,
   * del obj.name, a tuple target, setattr()/delattr() with that name or a computed one, or a
   * change through obj.__dict__) whose object `isRelated(objectNode)` may be the one being read.
   * @param {string} name
   * @param {(objectNode: object) => boolean} isRelated
   * @param {object|null} except  the attribute node of the one assignment that is allowed
   * @returns {string|null}  the reason, or null when there is none
   */
  attributeAssignments(name, isRelated, except) {
    const idx = this.ev.pp.attributeIndex();
    const files = new Set([...(idx.byName.get(name) || []), ...idx.dynamic]);
    for (const rel of [...files].sort()) {
      const mod = this.ev.pp.module(rel);
      if (!mod || mod.error) continue;
      // Only these nodes can answer, in the order a walk of the whole tree meets them.
      for (const site of attributeSites(mod, name)) {
        const n = site.node;
        if (site.kind === 'attr') {
          const obj = n.childForFieldName('object');
          if (!sameNode(n, except) && isAssignTarget(n) && isRelated(obj)) {
            return 'assigned in more than one place (' + rel + ', line ' + (mod.offsets.line(n.startIndex)) + ')';
          }
        } else if (site.kind === 'dict') {
          if (isRelated(n.childForFieldName('object'))) {
            const c = this.classify(n, 1);
            if (c.kind !== 'read') return 'may be changed through __dict__ (' + rel + ')';
          }
        } else {
          const fn = n.childForFieldName('function');
          const callee = this.ev.expr(fn, this.ev.rootCtx());
          const args = callArgs(n);
          if (callee.k === 'ext' && callee.builtin && args.length >= 2 && args[0].type !== 'keyword_argument') {
            const key = this.ev.plainText(this.ev.expr(args[1], this.ev.rootCtx()));
            if ((key === null || key === name) && isRelated(args[0])) {
              return 'may be set with ' + fn.text + '() (' + rel + ', line ' + mod.offsets.line(n.startIndex) + ')';
            }
          }
        }
      }
    }
    return null;
  }

  /** Could the object of attribute node `n` be class `cls` or one of its instances? */
  attributeMayBe(n, cls) {
    return this.objectMayBe(n.childForFieldName('object'), cls);
  }

  /** Could the value of expression `objNode` be class `cls` (or a related class) itself? */
  classObjectMayBe(objNode, cls) {
    // the class object itself, not an instance: `self.X = ...` sets the object's own attribute
    // and leaves ClassName.X as it was
    if (!objNode) return true;
    const obj = this.ev.expr(objNode, this.ev.rootCtx());
    if (obj.k === 'self' || obj.k === 'instance') return false;
    return this.objectMayBe(objNode, cls);
  }

  /** Could the value of expression `objNode` be class `cls` or one of its instances? */
  objectMayBe(objNode, cls) {
    if (!objNode) return true;
    const obj = this.ev.expr(objNode, this.ev.rootCtx());
    const related = (c) => c === cls || this.ev.isSubclassOf(c, cls) || this.ev.isSubclassOf(cls, c);
    if (obj.k === 'self' || obj.k === 'instance') return related(obj.cls);
    if (obj.k === 'class') return related(obj.scope);
    if (['module', 'ext', 'str', 'list', 'dict', 'num', 'bool', 'none', 'path', 'file', 'func'].includes(obj.k)) return false;
    return true;
  }
}

/** True when an attribute node is (part of) the target of an assignment, `+=`, `del` or `for`. */
// Per parsed module: the nodes attributeAssignments() looks at, found by one walk of the tree
// instead of a walk per name (reading tree-sitter nodes is slow, and big projects ask for
// thousands of names).
const SITE_CACHE = new WeakMap();
const KIND_ORDER = { attr: 0, dict: 1, call: 2 };

/**
 * The attribute nodes named `name`, the `__dict__` attributes and the setattr()/delattr() calls of
 * a module, in the order a depth-first walk with a stack meets them (the order the checks run in).
 * @param {object} mod
 * @param {string} name
 * @returns {Array<{kind: 'attr'|'dict'|'call', node: object, at: number}>}
 */
function attributeSites(mod, name) {
  let idx = SITE_CACHE.get(mod);
  if (!idx) {
    idx = { byName: new Map(), dicts: [], calls: [] };
    const stack = [mod.root];
    let at = 0;
    while (stack.length) {
      const n = stack.pop();
      const type = n.type;
      if (type === 'attribute') {
        const attr = n.childForFieldName('attribute').text;
        let list = idx.byName.get(attr);
        if (!list) idx.byName.set(attr, (list = []));
        list.push({ kind: 'attr', node: n, at });
        if (attr === '__dict__') idx.dicts.push({ kind: 'dict', node: n, at });
      } else if (type === 'call') {
        const fn = n.childForFieldName('function');
        if (fn && fn.type === 'identifier' && (fn.text === 'setattr' || fn.text === 'delattr')) idx.calls.push({ kind: 'call', node: n, at });
      }
      at++;
      for (const c of n.namedChildren) stack.push(c);
    }
    SITE_CACHE.set(mod, idx);
  }
  const named = idx.byName.get(name) || [];
  if (!idx.dicts.length && !idx.calls.length) return named;
  return [...named, ...idx.dicts, ...idx.calls].sort((a, b) => a.at - b.at || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

function isAssignTarget(n) {
  let cur = n;
  for (;;) {
    const p = cur.parent;
    if (!p) return false;
    switch (p.type) {
      case 'pattern_list':
      case 'tuple_pattern':
      case 'list_pattern':
      case 'parenthesized_expression':
      case 'expression_list':
      case 'tuple':
      case 'list':
      case 'list_splat_pattern':
        cur = p;
        continue;
      case 'assignment':
      case 'augmented_assignment':
        return sameNode(p.childForFieldName('left'), cur);
      case 'for_statement':
      case 'for_in_clause':
        return sameNode(p.childForFieldName('left'), cur);
      case 'delete_statement':
        return true;
      case 'as_pattern_target':
        return true;
      default:
        return false;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Tree helpers

/** True when two tree-sitter nodes are the same node (same range and type). */
function sameNode(a, b) {
  return Boolean(a && b) && a.startIndex === b.startIndex && a.endIndex === b.endIndex && a.type === b.type;
}

function within(node, outer) {
  return outer.startIndex <= node.startIndex && node.endIndex <= outer.endIndex;
}

/** False for identifiers that name something rather than refer to a value. */
function isReference(n) {
  const p = n.parent;
  if (!p) return false;
  switch (p.type) {
    case 'attribute': return !sameNode(p.childForFieldName('attribute'), n);
    case 'keyword_argument': return !sameNode(p.childForFieldName('name'), n);
    case 'function_definition':
    case 'class_definition': return !sameNode(p.childForFieldName('name'), n);
    case 'default_parameter':
    case 'typed_default_parameter': return !sameNode(p.childForFieldName('name'), n);
    case 'parameters':
    case 'lambda_parameters':
    case 'typed_parameter':
    case 'list_splat_pattern':
    case 'dictionary_splat_pattern':
    case 'dotted_name':
    case 'aliased_import':
    case 'import_statement':
    case 'import_from_statement':
    case 'keyword_pattern':
      return false;
    default: return true;
  }
}

/** Does a name used in scope `s` resolve to the binding of that name in scope `target`? */
function resolvesTo(s, name, target) {
  if (s === target) return !s.globals.has(name) && !s.nonlocals.has(name);
  if (s.globals.has(name)) return target.kind === 'module';
  if (s.nonlocals.has(name)) {
    for (let p = s.parent; p; p = p.parent) {
      if (p.kind === 'class') continue;
      if (p.get(name).length) return p === target;
    }
    return false;
  }
  if (s.get(name).length) return false;
  for (let p = s.parent; p; p = p.parent) {
    if (p === target) return true;
    if (p.kind === 'class') continue; // class bodies are not visible from nested scopes
    if (p.get(name).length) return false;
  }
  return false;
}

/** The scope whose binding a name used in scope `s` refers to, or null. */
function bindingScope(s, name) {
  if (s.globals.has(name)) {
    let m = s;
    while (m.parent) m = m.parent;
    return m;
  }
  if (s.get(name).length && !s.nonlocals.has(name)) return s;
  for (let p = s.parent; p; p = p.parent) {
    if (p.kind === 'class') continue;
    if (p.get(name).length) return p;
  }
  return null;
}

/** True when node `m` sits in a scope nested inside `scope` (a closure, lambda or comprehension). */
function innerScope(m, scope, ev) {
  const mod = ev.mod(m);
  const s = scopeOfNode(m, mod.scopes) || mod.moduleScope;
  return s !== scope;
}

function isStatement(call) {
  return Boolean(call.parent && call.parent.type === 'expression_statement');
}

function statementOf(node) {
  let n = node;
  while (n.parent && n.parent.type !== 'block' && n.parent.type !== 'module') n = n.parent;
  return n;
}

function callArgs(call) {
  const a = call.childForFieldName('arguments');
  return a ? a.namedChildren.filter((c) => c.type !== 'comment') : [];
}

/** Where an argument sits in its call: { call, position, keyword, splat }. */
function argumentPlace(cur) {
  let p = cur.parent;
  let keyword = null;
  let splat = false;
  let node = cur;
  if (p.type === 'keyword_argument') { keyword = p.childForFieldName('name').text; node = p; p = p.parent; }
  else if (p.type === 'list_splat' || p.type === 'dictionary_splat') { splat = true; node = p; p = p.parent; }
  if (!p || p.type !== 'argument_list') return { call: null };
  const call = p.parent;
  if (!call || call.type !== 'call') return { call: null };
  let position = -1;
  if (!keyword && !splat) {
    let i = 0;
    for (const c of p.namedChildren) {
      if (c.type === 'comment') continue;
      if (c.type === 'list_splat') return { call, position: -1, keyword: null, splat: true };
      if (sameNode(c, node)) { position = i; break; }
      if (c.type !== 'keyword_argument' && c.type !== 'dictionary_splat') i++;
    }
  }
  return { call, position, keyword, splat };
}

function isStatic(scope) {
  return scope.decorators.some((d) => {
    const e = d.namedChildren[0];
    return e && e.text === 'staticmethod';
  });
}

module.exports = { MutationAnalyzer, isReference, resolvesTo, bindingScope, sameNode, compose };
