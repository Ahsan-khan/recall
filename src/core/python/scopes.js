'use strict';

// Python scopes and bindings for one module, with what name resolution needs: where each
// binding takes effect, which block it sits in (for "unconditional and before the use"),
// and the loops around it.

const SCOPE_TYPES = new Set([
  'module', 'function_definition', 'class_definition', 'lambda',
  'list_comprehension', 'set_comprehension', 'dictionary_comprehension', 'generator_expression',
]);
const COMPREHENSIONS = new Set(['list_comprehension', 'set_comprehension', 'dictionary_comprehension', 'generator_expression']);
const LOOPS = new Set(['for_statement', 'while_statement']);

class Scope {
  constructor(kind, node, parent, name) {
    this.kind = kind; // module | class | function | lambda | comprehension
    this.node = node;
    this.parent = parent;
    this.name = name;
    this.bindings = new Map();
    this.params = new Map();
    this.paramOrder = [];
    this.globals = new Set();
    this.nonlocals = new Set();
    this.children = [];
    this.decorators = [];
    this.isAsync = false;
    this.qualname = '';
    if (parent) parent.children.push(this);
  }

  /** @param {string} name */
  get(name) {
    return this.bindings.get(name) || [];
  }

  add(binding) {
    const list = this.bindings.get(binding.name);
    if (list) list.push(binding);
    else this.bindings.set(binding.name, [binding]);
  }
}

/**
 * Builds the scope tree of a parsed module.
 * @param {object} root  tree-sitter module node
 * @param {string} text
 * @param {string} moduleName  shown as the module scope's name
 * @returns {{ moduleScope: Scope, scopes: Map<number, Scope> }}
 */
function buildScopes(root, text, moduleName) {
  const scopes = new Map();
  const moduleScope = new Scope('module', root, null, moduleName);
  scopes.set(root.id, moduleScope);
  const stack = [[root, moduleScope]];
  while (stack.length) {
    const [node, scope] = stack.pop();
    const children = visitNode(node, scope, text, scopes);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  for (const s of scopes.values()) s.qualname = qualnameOf(s);
  return { moduleScope, scopes };
}

function qualnameOf(scope) {
  const names = [];
  for (let s = scope; s && s.kind !== 'module'; s = s.parent) {
    if (s.kind === 'function' || s.kind === 'class') names.push(s.name);
  }
  return names.reverse().join('.');
}

function nonComprehension(scope) {
  let s = scope;
  while (s.kind === 'comprehension' && s.parent) s = s.parent;
  return s;
}

/** Handles one node; returns [child, scope] pairs still to visit. */
function visitNode(node, scope, text, scopes) {
  const t = node.type;
  const next = [];
  const pushAll = (n, s) => { for (const c of n.namedChildren) next.push([c, s]); };
  switch (t) {
    case 'function_definition': {
      const nameNode = node.childForFieldName('name');
      const fn = new Scope('function', node, scope, nameNode ? nameNode.text : '<function>');
      fn.isAsync = node.child(0) && node.child(0).type === 'async';
      scopes.set(node.id, fn);
      if (node.parent && node.parent.type === 'decorated_definition') {
        fn.decorators = node.parent.namedChildren.filter((c) => c.type === 'decorator');
      }
      if (nameNode) scope.add({ kind: 'def', name: nameNode.text, target: nameNode, stmt: node, value: node, pos: node.endIndex, scopeNode: fn });
      const params = node.childForFieldName('parameters');
      if (params) addParams(params, fn, scope, next);
      const ret = node.childForFieldName('return_type');
      if (ret) next.push([ret, scope]);
      const body = node.childForFieldName('body');
      if (body) next.push([body, fn]);
      return next;
    }
    case 'lambda': {
      const fn = new Scope('lambda', node, scope, '<lambda>');
      scopes.set(node.id, fn);
      const params = node.childForFieldName('parameters');
      if (params) addParams(params, fn, scope, next);
      const body = node.childForFieldName('body');
      if (body) next.push([body, fn]);
      return next;
    }
    case 'class_definition': {
      const nameNode = node.childForFieldName('name');
      const cls = new Scope('class', node, scope, nameNode ? nameNode.text : '<class>');
      scopes.set(node.id, cls);
      if (node.parent && node.parent.type === 'decorated_definition') {
        cls.decorators = node.parent.namedChildren.filter((c) => c.type === 'decorator');
      }
      if (nameNode) scope.add({ kind: 'class', name: nameNode.text, target: nameNode, stmt: node, value: node, pos: node.endIndex, scopeNode: cls });
      const sup = node.childForFieldName('superclasses');
      if (sup) next.push([sup, scope]);
      const body = node.childForFieldName('body');
      if (body) next.push([body, cls]);
      return next;
    }
    case 'list_comprehension':
    case 'set_comprehension':
    case 'dictionary_comprehension':
    case 'generator_expression': {
      const comp = new Scope('comprehension', node, scope, '<comprehension>');
      scopes.set(node.id, comp);
      pushAll(node, comp);
      return next;
    }
    case 'for_in_clause': {
      const left = node.childForFieldName('left');
      if (left) bindTargets(left, scope, { kind: 'for', stmt: node, pos: node.startIndex, value: null }, next);
      const right = node.childForFieldName('right');
      if (right) next.push([right, scope]);
      return next;
    }
    case 'assignment': {
      handleAssignment(node, scope, next);
      return next;
    }
    case 'augmented_assignment': {
      const left = node.childForFieldName('left');
      const right = node.childForFieldName('right');
      const op = node.childForFieldName('operator');
      if (left && left.type === 'identifier') {
        scope.add({ kind: 'augassign', name: left.text, target: left, stmt: stmtOf(node), value: right, op: op ? op.type : '', pos: node.endIndex });
      } else if (left) next.push([left, scope]);
      if (right) next.push([right, scope]);
      return next;
    }
    case 'named_expression': {
      const name = node.childForFieldName('name');
      const value = node.childForFieldName('value');
      if (name) nonComprehension(scope).add({ kind: 'walrus', name: name.text, target: name, stmt: node, value, pos: node.endIndex });
      if (value) next.push([value, scope]);
      return next;
    }
    case 'for_statement': {
      const left = node.childForFieldName('left');
      const right = node.childForFieldName('right');
      const body = node.childForFieldName('body');
      if (left) bindTargets(left, scope, { kind: 'for', stmt: node, pos: body ? body.startIndex : node.startIndex, value: null }, next);
      if (right) next.push([right, scope]);
      if (body) next.push([body, scope]);
      const alt = node.childForFieldName('alternative');
      if (alt) next.push([alt, scope]);
      return next;
    }
    case 'with_item': {
      const value = node.childForFieldName('value');
      if (value && value.type === 'as_pattern') {
        const expr = value.namedChildren.find((c) => c.type !== 'as_pattern_target');
        const alias = value.childForFieldName('alias');
        const withStmt = ancestorOfType(node, 'with_statement');
        const body = withStmt ? withStmt.childForFieldName('body') : null;
        if (alias) {
          bindTargets(alias, scope, { kind: 'with', stmt: withStmt || node, pos: body ? body.startIndex : node.endIndex, value: expr }, next);
        }
        if (expr) next.push([expr, scope]);
      } else if (value) next.push([value, scope]);
      return next;
    }
    case 'except_clause': {
      const value = node.childForFieldName('value');
      const alias = node.childForFieldName('alias');
      if (value && value.type === 'as_pattern') {
        const target = value.childForFieldName('alias');
        if (target) bindTargets(target, scope, { kind: 'except', stmt: node, pos: node.startIndex, value: null }, next);
        for (const c of value.namedChildren) if (c.type !== 'as_pattern_target') next.push([c, scope]);
      } else if (value) next.push([value, scope]);
      if (alias) bindTargets(alias, scope, { kind: 'except', stmt: node, pos: node.startIndex, value: null }, next);
      for (const c of node.namedChildren) if (c.type === 'block') next.push([c, scope]);
      return next;
    }
    case 'import_statement':
    case 'future_import_statement':
    case 'import_from_statement': {
      handleImport(node, scope);
      return next;
    }
    case 'global_statement':
      for (const c of node.namedChildren) if (c.type === 'identifier') scope.globals.add(c.text);
      return next;
    case 'nonlocal_statement':
      for (const c of node.namedChildren) if (c.type === 'identifier') scope.nonlocals.add(c.text);
      return next;
    case 'delete_statement': {
      for (const c of node.namedChildren) {
        const targets = c.type === 'expression_list' ? c.namedChildren : [c];
        for (const tgt of targets) {
          if (tgt.type === 'identifier') scope.add({ kind: 'del', name: tgt.text, target: tgt, stmt: node, value: null, pos: node.endIndex });
          else next.push([tgt, scope]);
        }
      }
      return next;
    }
    case 'case_clause': {
      for (const c of node.namedChildren) {
        if (c.type === 'case_pattern') bindCaptures(c, scope, node);
        else next.push([c, scope]);
      }
      return next;
    }
    case 'type_alias_statement': {
      const left = node.childForFieldName('left');
      const id = left && (left.type === 'identifier' ? left : left.namedChildren.find((c) => c.type === 'identifier'));
      if (id) scope.add({ kind: 'type', name: id.text, target: id, stmt: node, value: null, pos: node.endIndex });
      return next;
    }
    default:
      pushAll(node, scope);
      return next;
  }
}

function addParams(params, fn, outer, next) {
  let kwOnly = false;
  let index = 0;
  for (const p of params.namedChildren) {
    let nameNode = null;
    let star = '';
    let def = null;
    switch (p.type) {
      case 'identifier': nameNode = p; break;
      case 'default_parameter':
      case 'typed_default_parameter':
        nameNode = p.childForFieldName('name');
        def = p.childForFieldName('value');
        break;
      case 'typed_parameter': {
        const inner = p.namedChildren.find((c) => c.type !== 'type');
        if (inner && inner.type === 'identifier') nameNode = inner;
        else if (inner && inner.type === 'list_splat_pattern') { star = '*'; nameNode = inner.namedChildren[0]; }
        else if (inner && inner.type === 'dictionary_splat_pattern') { star = '**'; nameNode = inner.namedChildren[0]; }
        break;
      }
      case 'list_splat_pattern': star = '*'; nameNode = p.namedChildren[0]; break;
      case 'dictionary_splat_pattern': star = '**'; nameNode = p.namedChildren[0]; break;
      case 'keyword_separator': kwOnly = true; continue;
      case 'positional_separator': continue;
      default: break;
    }
    if (def) next.push([def, outer]);
    for (const c of p.namedChildren) if (c.type === 'type') next.push([c, outer]);
    if (!nameNode || nameNode.type !== 'identifier') { index++; continue; }
    const info = { name: nameNode.text, node: nameNode, index, star, kwOnly: kwOnly && !star, default: def };
    if (star === '*') kwOnly = true;
    fn.params.set(info.name, info);
    fn.paramOrder.push(info);
    fn.add({ kind: 'param', name: info.name, target: nameNode, stmt: p, value: null, pos: fn.node.startIndex, param: info });
    index++;
  }
}

function stmtOf(node) {
  let n = node;
  while (n.parent && n.parent.type !== 'block' && n.parent.type !== 'module') n = n.parent;
  return n;
}

function ancestorOfType(node, type) {
  for (let n = node.parent; n; n = n.parent) if (n.type === type) return n;
  return null;
}

function handleAssignment(node, scope, next) {
  // a = b = value: every left side gets the innermost right side
  const lefts = [];
  let cur = node;
  let annotated = false;
  while (cur && cur.type === 'assignment') {
    const left = cur.childForFieldName('left');
    if (left) lefts.push(left);
    if (cur.childForFieldName('type')) annotated = true;
    const right = cur.childForFieldName('right');
    if (right && right.type === 'assignment') { cur = right; continue; }
    cur = right;
    break;
  }
  const value = cur && cur.type !== 'assignment' ? cur : null;
  const typeNode = node.childForFieldName('type');
  if (typeNode) next.push([typeNode, scope]);
  if (!value && annotated) {
    // `x: int` without a value is not a binding
    for (const left of lefts) if (left.type !== 'identifier') next.push([left, scope]);
    return;
  }
  const stmt = stmtOf(node);
  for (const left of lefts) {
    bindTargets(left, scope, { kind: 'assign', stmt, pos: node.endIndex, value }, next, value);
  }
  if (value) next.push([value, scope]);
}

/**
 * Binds every name in an assignment target. Tuple targets record their element path so a
 * literal right side can still be read ("a, b = 'x', 'y'").
 */
function bindTargets(target, scope, base, next, value = null, path = []) {
  switch (target.type) {
    case 'identifier':
      scope.add({ ...base, name: target.text, target, unpack: path.length ? path : null, unpackOf: path.length ? value : null });
      return;
    case 'as_pattern_target':
    case 'parenthesized_expression':
      for (const c of target.namedChildren) bindTargets(c, scope, base, next, value, path);
      return;
    case 'pattern_list':
    case 'tuple_pattern':
    case 'list_pattern':
    case 'expression_list':
    case 'tuple':
    case 'list': {
      let i = 0;
      for (const c of target.namedChildren) {
        if (c.type === 'list_splat_pattern' || c.type === 'list_splat') {
          for (const g of c.namedChildren) bindTargets(g, scope, { ...base, kind: base.kind === 'assign' ? 'unpack-star' : base.kind }, next, value, path.concat(['*']));
        } else {
          bindTargets(c, scope, base, next, value, path.concat([i]));
        }
        i++;
      }
      return;
    }
    case 'list_splat_pattern':
      for (const c of target.namedChildren) bindTargets(c, scope, { ...base, kind: 'unpack-star' }, next, value, path.concat(['*']));
      return;
    case 'attribute':
    case 'subscript':
      // a mutation of an object, not a name binding; still visit its parts
      next.push([target, scope]);
      return;
    default:
      next.push([target, scope]);
  }
}

function bindCaptures(pattern, scope, clause) {
  const stack = [pattern];
  while (stack.length) {
    const n = stack.pop();
    if (n.type === 'identifier') {
      const p = n.parent;
      // a capture is a bare name pattern (not a dotted constant, not a keyword name)
      const isDotted = p && p.type === 'dotted_name' && p.namedChildCount > 1;
      const isKeyword = p && p.type === 'keyword_pattern' && p.namedChild(0) && p.namedChild(0).id === n.id;
      if (!isDotted && !isKeyword && n.text !== '_') {
        scope.add({ kind: 'match', name: n.text, target: n, stmt: clause, value: null, pos: clause.startIndex });
      }
      continue;
    }
    for (const c of n.namedChildren) stack.push(c);
  }
}

function dottedText(node) {
  return node.namedChildren.filter((c) => c.type === 'identifier').map((c) => c.text).join('.');
}

function handleImport(node, scope) {
  const pos = node.endIndex;
  const stmt = node;
  if (node.type === 'import_statement') {
    for (const c of node.namedChildren) {
      if (c.type === 'dotted_name') {
        const full = dottedText(c);
        const first = full.split('.')[0];
        scope.add({ kind: 'import', name: first, target: c, stmt, value: null, pos, imp: { module: first, full, name: null, level: 0 } });
      } else if (c.type === 'aliased_import') {
        const nameNode = c.childForFieldName('name');
        const alias = c.childForFieldName('alias');
        if (nameNode && alias) {
          scope.add({ kind: 'import', name: alias.text, target: alias, stmt, value: null, pos, imp: { module: dottedText(nameNode), full: dottedText(nameNode), name: null, level: 0 } });
        }
      }
    }
    return;
  }
  if (node.type === 'future_import_statement') return;
  const modNode = node.childForFieldName('module_name');
  let level = 0;
  let module = '';
  if (modNode && modNode.type === 'relative_import') {
    for (const c of modNode.namedChildren) {
      if (c.type === 'import_prefix') level = c.text.length;
      else if (c.type === 'dotted_name') module = dottedText(c);
    }
  } else if (modNode) {
    module = dottedText(modNode);
  }
  const names = node.childrenForFieldName('name');
  const wildcard = node.namedChildren.find((c) => c.type === 'wildcard_import');
  if (wildcard) {
    scope.add({ kind: 'star', name: '*', target: wildcard, stmt, value: null, pos, imp: { module, name: '*', level } });
    return;
  }
  for (const n of names) {
    if (n.type === 'dotted_name') {
      const name = dottedText(n);
      scope.add({ kind: 'importfrom', name, target: n, stmt, value: null, pos, imp: { module, name, level } });
    } else if (n.type === 'aliased_import') {
      const nameNode = n.childForFieldName('name');
      const alias = n.childForFieldName('alias');
      if (nameNode && alias) scope.add({ kind: 'importfrom', name: alias.text, target: alias, stmt, value: null, pos, imp: { module, name: dottedText(nameNode), level } });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Blocks and loops

/** Is this `block` (or clause body) a straight-line part of its parent for dominance? */
function isTransparentBlock(block) {
  const p = block.parent;
  if (!p) return false;
  if (p.type === 'with_statement') return true;
  if (p.type === 'finally_clause') return true;
  return false;
}

/**
 * The innermost non-transparent block (or the scope node itself) that contains `node`,
 * stopping at `scopeNode`.
 */
function innermostBlock(node, scopeNode) {
  for (let n = node.parent; n; n = n.parent) {
    if (n.id === scopeNode.id) return scopeNode;
    if (SCOPE_TYPES.has(n.type)) return n;
    if (n.type === 'block' && !isTransparentBlock(n)) {
      // the body of the scope's own def/class is the scope root
      if (n.parent && n.parent.id === scopeNode.id) return scopeNode;
      return n;
    }
  }
  return scopeNode;
}

function contains(outer, node) {
  return outer.startIndex <= node.startIndex && node.endIndex <= outer.endIndex;
}

/** Loops (for/while) around `node` inside `scopeNode`. */
function loopsAround(node, scopeNode) {
  const loops = [];
  for (let n = node.parent; n && n.id !== scopeNode.id; n = n.parent) {
    if (SCOPE_TYPES.has(n.type)) break;
    if (LOOPS.has(n.type)) loops.push(n);
  }
  return loops;
}

/**
 * Finds the scope a node's names resolve in: decorators, defaults and base classes belong to
 * the enclosing scope, not to the function or class they decorate.
 * @param {object} node
 * @param {Map<number, Scope>} scopes
 */
function scopeOfNode(node, scopes) {
  let child = node;
  for (let n = node.parent; n; child = n, n = n.parent) {
    if (!SCOPE_TYPES.has(n.type)) continue;
    if (n.type === 'module') return scopes.get(n.id);
    if (n.type === 'function_definition' || n.type === 'class_definition' || n.type === 'lambda') {
      const body = n.childForFieldName('body');
      if (body && body.id === child.id) return scopes.get(n.id);
      continue;
    }
    if (COMPREHENSIONS.has(n.type)) return scopes.get(n.id);
  }
  return null;
}

module.exports = {
  Scope,
  buildScopes,
  innermostBlock,
  loopsAround,
  contains,
  scopeOfNode,
  stmtOf,
  dottedText,
  SCOPE_TYPES,
  COMPREHENSIONS,
  LOOPS,
};
