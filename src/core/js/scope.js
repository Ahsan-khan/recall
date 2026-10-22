'use strict';

/**
 * Lexical scopes for the JS/TS analyzer: which declaration an identifier refers to, and every
 * place a binding is written. No type checker is used; this follows ECMAScript scoping
 * (var is function-scoped and hoisted, let/const/class are block-scoped).
 */

const { ts } = require('./parse');

const declCache = new WeakMap();
const lookupCache = new WeakMap();

/**
 * True for nodes that start a function scope.
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function isFunctionLike(node) {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)
    || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isGetAccessorDeclaration(node)
    || ts.isSetAccessorDeclaration(node);
}

/**
 * True for nodes that can declare names.
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function isScope(node) {
  return ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseBlock(node)
    || isFunctionLike(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)
    || ts.isCatchClause(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node);
}

/**
 * Adds every name a binding pattern declares, with the property path from the declared value.
 * @param {import('typescript').BindingName} name
 * @param {Array<object>} path
 * @param {(n: string, d: object) => void} add
 * @param {object} base  fields shared by the declarations
 */
function addBindingNames(name, path, add, base) {
  if (ts.isIdentifier(name)) {
    add(name.text, { ...base, nameNode: name, path });
    return;
  }
  if (ts.isObjectBindingPattern(name)) {
    for (const el of name.elements) {
      if (el.dotDotDotToken) {
        addBindingNames(el.name, path.concat([{ rest: true }]), add, base);
        continue;
      }
      const prop = el.propertyName || el.name;
      let key = null;
      if (ts.isIdentifier(prop) || ts.isStringLiteral(prop) || ts.isNumericLiteral(prop)) key = prop.text;
      const step = key === null ? { computed: prop } : { key };
      if (el.initializer) step.defaultValue = el.initializer;
      addBindingNames(el.name, path.concat([step]), add, base);
    }
    return;
  }
  if (ts.isArrayBindingPattern(name)) {
    name.elements.forEach((el, index) => {
      if (ts.isOmittedExpression(el)) return;
      if (el.dotDotDotToken) {
        addBindingNames(el.name, path.concat([{ rest: true, index }]), add, base);
        return;
      }
      const step = { index };
      if (el.initializer) step.defaultValue = el.initializer;
      addBindingNames(el.name, path.concat([step]), add, base);
    });
  }
}

/**
 * Collects var declarations hoisted to a function or file scope from nested blocks.
 * @param {import('typescript').Node} node
 * @param {(n: string, d: object) => void} add
 */
function collectHoistedVars(node, add) {
  const visit = (n) => {
    if (isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    if (ts.isVariableDeclarationList(n) && !(n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | ts.NodeFlags.Using))) {
      for (const d of n.declarations) addBindingNames(d.name, [], add, { kind: 'var', decl: d, init: d.initializer });
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
}

/**
 * The let/const/class/function/import/enum declarations made directly by a list of statements.
 * @param {readonly import('typescript').Statement[]} statements
 * @param {(n: string, d: object) => void} add
 */
function collectLexical(statements, add) {
  for (const st of statements) {
    if (ts.isVariableStatement(st)) {
      const list = st.declarationList;
      const kind = list.flags & ts.NodeFlags.Const ? 'const' : list.flags & ts.NodeFlags.Let ? 'let'
        : list.flags & (ts.NodeFlags.Using | ts.NodeFlags.AwaitUsing) ? 'const' : null;
      if (kind) for (const d of list.declarations) addBindingNames(d.name, [], add, { kind, decl: d, init: d.initializer });
    } else if (ts.isFunctionDeclaration(st) && st.name) {
      add(st.name.text, { kind: 'function', decl: st, nameNode: st.name, path: [] });
    } else if (ts.isClassDeclaration(st) && st.name) {
      add(st.name.text, { kind: 'class', decl: st, nameNode: st.name, path: [] });
    } else if (ts.isEnumDeclaration(st)) {
      add(st.name.text, { kind: 'enum', decl: st, nameNode: st.name, path: [] });
    } else if (ts.isImportDeclaration(st) && st.importClause && !st.importClause.isTypeOnly) {
      const clause = st.importClause;
      const module = ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
      const attrs = importAttributes(st);
      if (clause.name) add(clause.name.text, { kind: 'import', decl: st, nameNode: clause.name, module, imported: 'default', attrs, path: [] });
      const nb = clause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) add(nb.name.text, { kind: 'import', decl: st, nameNode: nb.name, module, imported: '*', attrs, path: [] });
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          if (el.isTypeOnly) continue;
          const imported = el.propertyName ? el.propertyName.text : el.name.text;
          add(el.name.text, { kind: 'import', decl: el, nameNode: el.name, module, imported, attrs, path: [] });
        }
      }
    } else if (ts.isImportEqualsDeclaration(st) && !st.isTypeOnly) {
      const ref = st.moduleReference;
      if (ts.isExternalModuleReference(ref) && ts.isStringLiteral(ref.expression)) {
        add(st.name.text, { kind: 'import', decl: st, nameNode: st.name, module: ref.expression.text, imported: '=', path: [] });
      }
    }
  }
}

/**
 * `with { type: 'text' }` style import attributes as a plain object.
 * @param {import('typescript').ImportDeclaration} st
 * @returns {Record<string, string>}
 */
function importAttributes(st) {
  const out = {};
  const attrs = st.attributes || st.assertClause;
  if (!attrs || !attrs.elements) return out;
  for (const el of attrs.elements) {
    const key = ts.isIdentifier(el.name) || ts.isStringLiteral(el.name) ? el.name.text : null;
    if (key && ts.isStringLiteral(el.value)) out[key] = el.value.text;
  }
  return out;
}

/**
 * The names a scope node declares: Map name → declaration record.
 * @param {import('typescript').Node} scope
 * @returns {Map<string, object>}
 */
function declarationsOf(scope) {
  let map = declCache.get(scope);
  if (map) return map;
  map = new Map();
  const add = (name, d) => {
    const old = map.get(name);
    if (!old) { map.set(name, { ...d, name, scope, ...(d.kind === 'enum' ? { decls: [d.decl] } : {}) }); return; }
    // TS overloads: keep the signature that has a body
    if (old.kind === 'function' && d.kind === 'function' && !old.decl.body && d.decl.body) { map.set(name, { ...d, name, scope }); return; }
    if (old.kind === 'function' && d.kind === 'function' && old.decl.body && d.decl.body) {
      // function f() {} function f() {}: in a script or a function body the last declaration is
      // the one that runs (both are hoisted). In an ES module (strict) it is a SyntaxError.
      if (isModuleFile(scope)) old.redeclared = true;
      else map.set(name, { ...d, name, scope });
      return;
    }
    // TypeScript merges enum declarations of one name: members may come from any of them
    if (old.kind === 'enum' && d.kind === 'enum') { old.decls.push(d.decl); return; }
    // var x = 1; var x = 2;  (or a var and a function of the same name) is a reassignment
    if (old.kind === 'var' || d.kind === 'var') old.redeclared = true;
  };
  if (ts.isSourceFile(scope)) {
    collectLexical(scope.statements, add);
    collectHoistedVars(scope, add);
  } else if (ts.isBlock(scope) || ts.isModuleBlock(scope)) {
    collectLexical(scope.statements, add);
  } else if (ts.isCaseBlock(scope)) {
    for (const clause of scope.clauses) collectLexical(clause.statements, add);
  } else if (isFunctionLike(scope)) {
    scope.parameters.forEach((p, index) => addBindingNames(p.name, [], add, { kind: 'param', decl: p, fn: scope, index }));
    if ((ts.isFunctionExpression(scope)) && scope.name) add(scope.name.text, { kind: 'function', decl: scope, nameNode: scope.name, path: [] });
    if (scope.body && ts.isBlock(scope.body)) {
      collectLexical(scope.body.statements, add);
      collectHoistedVars(scope.body, add);
    }
  } else if (ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) {
    const init = scope.initializer;
    if (init && ts.isVariableDeclarationList(init) && init.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) {
      const kind = init.flags & ts.NodeFlags.Const ? 'const' : 'let';
      for (const d of init.declarations) addBindingNames(d.name, [], add, { kind, decl: d, init: d.initializer, loop: scope });
    }
  } else if (ts.isCatchClause(scope)) {
    if (scope.variableDeclaration) addBindingNames(scope.variableDeclaration.name, [], add, { kind: 'catch', decl: scope.variableDeclaration });
  } else if ((ts.isClassDeclaration(scope) || ts.isClassExpression(scope)) && scope.name) {
    add(scope.name.text, { kind: 'class', decl: scope, nameNode: scope.name, path: [] });
  }
  declCache.set(scope, map);
  return map;
}

/**
 * True when a node sits in an ES module (a file with import or export statements, or a .mjs file)
 * or in a TypeScript file. There a function declared twice is an error: TypeScript rejects a
 * duplicate implementation, and module code is strict with lexical top-level declarations.
 * @param {import('typescript').Node} node
 * @returns {boolean}
 */
function isModuleFile(node) {
  const sf = node.getSourceFile ? node.getSourceFile() : null;
  if (!sf) return false;
  if (sf._isModule !== undefined) return sf._isModule;
  const ext = String(sf.fileName).toLowerCase();
  sf._isModule = /\.(mjs|mts|ts|tsx|cts)$/.test(ext) || sf.statements.some((st) => ts.isImportDeclaration(st) || ts.isExportDeclaration(st)
    || ts.isExportAssignment(st) || (ts.canHaveModifiers(st) && (ts.getModifiers(st) || []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)));
  return sf._isModule;
}

/**
 * The declaration `name` refers to at `node`, or null for a global or undeclared name.
 * A function's own body block shares the function's scope, so the walk skips it.
 * @param {import('typescript').Node} node
 * @param {string} name
 * @returns {object|null}
 */
function lookup(node, name) {
  let perNode = lookupCache.get(node);
  if (perNode && perNode.has(name)) return perNode.get(name);
  let found = null;
  for (let n = node; n; n = n.parent) {
    if (ts.isBlock(n) && n.parent && isFunctionLike(n.parent) && n.parent.body === n) continue;
    if (!isScope(n)) continue;
    const d = declarationsOf(n).get(name);
    if (d) {
      // a parameter's default value cannot see the function body's declarations
      if (d.kind !== 'param' && isFunctionLike(n) && isInsideParameters(node, n)) continue;
      found = d;
      break;
    }
  }
  if (!perNode) { perNode = new Map(); lookupCache.set(node, perNode); }
  perNode.set(name, found);
  return found;
}

/**
 * @param {import('typescript').Node} node
 * @param {import('typescript').Node} outer
 * @returns {boolean}
 */
function isInside(node, outer) {
  for (let n = node; n; n = n.parent) if (n === outer) return true;
  return false;
}

/**
 * @param {import('typescript').Node} node
 * @param {import('typescript').Node} fn
 * @returns {boolean}
 */
function isInsideParameters(node, fn) {
  for (let n = node; n && n !== fn; n = n.parent) {
    if (ts.isParameter(n) && n.parent === fn) return true;
  }
  return false;
}

/**
 * The innermost function-like node around `node` (null at module level).
 * @param {import('typescript').Node} node
 * @returns {import('typescript').Node|null}
 */
function enclosingFunction(node) {
  for (let n = node.parent; n; n = n.parent) if (isFunctionLike(n)) return n;
  return null;
}

/**
 * True when an identifier node is written to (assignment target, ++/--, for-in/of target,
 * destructuring assignment target).
 * @param {import('typescript').Identifier} id
 * @returns {{write: true, op: string, node: import('typescript').Node}|null}
 */
function writeAt(id) {
  const direct = id.parent;
  if (!direct) return null;
  if (ts.isBinaryExpression(direct) && direct.left === id && isAssignmentOperator(direct.operatorToken.kind)) {
    return { write: true, op: ts.tokenToString(direct.operatorToken.kind), node: direct };
  }
  if ((ts.isPrefixUnaryExpression(direct) || ts.isPostfixUnaryExpression(direct))
    && (direct.operator === ts.SyntaxKind.PlusPlusToken || direct.operator === ts.SyntaxKind.MinusMinusToken)) {
    return { write: true, op: '++', node: direct };
  }
  if ((ts.isForInStatement(direct) || ts.isForOfStatement(direct)) && direct.initializer === id) return { write: true, op: 'for', node: direct };
  // climb out of a destructuring assignment pattern: [a, b] = x, ({ a, b: c, ...d } = x), [a = 1] = x
  let child = id;
  let p = direct;
  for (;;) {
    if (ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p)
      || ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) {
      child = p; p = p.parent; continue;
    }
    if (ts.isShorthandPropertyAssignment(p) && p.name === child) { child = p; p = p.parent; continue; }
    if (ts.isPropertyAssignment(p) && p.initializer === child) { child = p; p = p.parent; continue; }
    if (ts.isBinaryExpression(p) && p.left === child && p.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && p.parent && (ts.isArrayLiteralExpression(p.parent) || ts.isPropertyAssignment(p.parent))) {
      child = p; p = p.parent; continue;   // a default value inside a pattern: [a = 1] = x
    }
    break;
  }
  if (child === id || !p) return null;
  if (ts.isBinaryExpression(p) && p.left === child && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    return { write: true, op: 'destructure', node: p };
  }
  if ((ts.isForInStatement(p) || ts.isForOfStatement(p)) && p.initializer === child) return { write: true, op: 'for', node: p };
  return null;
}

/**
 * @param {number} kind
 * @returns {boolean}
 */
function isAssignmentOperator(kind) {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

/**
 * Every write to a binding in its scope, in source order (the declaration itself excluded).
 * @param {object} decl  from lookup()
 * @returns {Array<{op: string, node: import('typescript').Node, id: import('typescript').Identifier}>}
 */
function writesTo(decl) {
  if (decl._writes) return decl._writes;
  const writes = [];
  const root = decl.kind === 'var' || decl.kind === 'param' ? (decl.fn || functionScopeOf(decl.scope)) : decl.scope;
  const visit = (n) => {
    if (ts.isIdentifier(n) && n.text === decl.name && n !== decl.nameNode) {
      const w = writeAt(n);
      if (w && lookup(n, decl.name) === decl) writes.push({ ...w, id: n });
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  decl._writes = writes;
  return writes;
}

/**
 * The function (or source file) a scope belongs to.
 * @param {import('typescript').Node} scope
 * @returns {import('typescript').Node}
 */
function functionScopeOf(scope) {
  for (let n = scope; n; n = n.parent) if (isFunctionLike(n) || ts.isSourceFile(n)) return n;
  return scope;
}

/**
 * Every identifier in `root` that refers to `decl`, excluding the declaration name.
 * @param {object} decl
 * @param {import('typescript').Node} [root]
 * @returns {import('typescript').Identifier[]}
 */
function referencesTo(decl, root) {
  const out = [];
  const start = root || (decl.kind === 'var' || decl.kind === 'param' ? (decl.fn || functionScopeOf(decl.scope)) : decl.scope);
  const visit = (n) => {
    if (ts.isIdentifier(n) && n.text === decl.name && n !== decl.nameNode && !isPropertyNamePosition(n)
      && lookup(n, decl.name) === decl) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(start);
  return out;
}

/**
 * True when an identifier is a property name rather than a reference (obj.name, { name: 1 }, class members).
 * @param {import('typescript').Identifier} id
 * @returns {boolean}
 */
function isPropertyNamePosition(id) {
  const p = id.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p)
    || ts.isSetAccessorDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isEnumMember(p)) && p.name === id) return true;
  if (ts.isBindingElement(p) && p.propertyName === id) return true;
  if ((ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) && p.propertyName === id) return true;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return true;
  if (ts.isJsxAttribute(p) && p.name === id) return true;
  if (ts.isQualifiedName(p) && p.right === id) return true;
  return false;
}

/**
 * The statement in `block` that contains `node`, or null.
 * @param {import('typescript').Node} block  a Block, SourceFile, ModuleBlock or CaseClause
 * @param {import('typescript').Node} node
 * @returns {import('typescript').Statement|null}
 */
function statementIn(block, node) {
  for (let n = node; n && n !== block; n = n.parent) {
    if (n.parent === block) return n;
  }
  return null;
}

/**
 * True when `node` sits inside a loop, a conditional, a try, or a nested function that is
 * itself inside `outer` (so it may run zero or many times relative to outer's straight line).
 * @param {import('typescript').Node} node
 * @param {import('typescript').Node} outer
 * @returns {string|null}  a plain reason, or null when node runs exactly once in outer's flow
 */
function controlFlowAround(node, outer) {
  for (let n = node.parent; n && n !== outer; n = n.parent) {
    if (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) return 'built in a loop';
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n) || ts.isSwitchStatement(n) || ts.isCaseClause(n)) return 'added only in some cases';
    const shortCircuit = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken];
    if (ts.isBinaryExpression(n) && shortCircuit.includes(n.operatorToken.kind)) return 'added only in some cases';
    if (ts.isTryStatement(n) || ts.isCatchClause(n)) return 'added only in some cases';
    if (isFunctionLike(n)) return 'changed inside a function';
  }
  return null;
}

module.exports = {
  isFunctionLike,
  isScope,
  declarationsOf,
  lookup,
  enclosingFunction,
  writeAt,
  writesTo,
  referencesTo,
  isPropertyNamePosition,
  statementIn,
  controlFlowAround,
  functionScopeOf,
  isInside,
  isModuleFile,
};
