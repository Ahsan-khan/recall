'use strict';

/**
 * Names of functions and the enclosing scope of a call site (CallSite.enclosing, SPEC 2).
 */

const { ts } = require('./parse');
const scope = require('./scope');
const modules = require('./modules');

/**
 * The name a function is known by: its own name, the variable or property it is assigned to,
 * or the exports.X it is stored in. Null for an anonymous callback.
 * @param {import('typescript').Node} fn
 * @returns {string|null}
 */
function functionName(fn) {
  if (ts.isConstructorDeclaration(fn)) return fn.parent && fn.parent.name ? fn.parent.name.text : 'constructor';
  if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name) return fn.name.text;
  if (ts.isMethodDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn)) return modules.propName(fn.name);
  let p = fn.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p))) p = p.parent;
  if (!p) return null;
  if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.name) return modules.propName(p.name);
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const left = p.left;
    if (ts.isIdentifier(left)) return left.text;
    if (ts.isPropertyAccessExpression(left)) return left.name.text;
  }
  if (ts.isExportAssignment(p)) return 'default';
  return null;
}

/**
 * True for methods, constructors, accessors, and arrow functions held in class fields.
 * @param {import('typescript').Node} fn
 * @returns {boolean}
 */
function isMethodLike(fn) {
  if (ts.isMethodDeclaration(fn) || ts.isConstructorDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn)) return true;
  const p = fn.parent;
  return Boolean(p && ts.isPropertyDeclaration(p) && p.initializer === fn);
}

/**
 * The enclosing { kind, name, qualname } of a node: the innermost named function or method, its
 * class, and the functions around it (anonymous ones as "<anonymous>").
 * @param {import('typescript').Node} node
 * @param {object} fi
 * @returns {{kind: 'function'|'method'|'class'|'module', name: string, qualname: string}}
 */
function enclosingOf(node, fi) {
  const names = [];
  let innermost = null;
  let innerClass = null;
  for (let n = node.parent; n; n = n.parent) {
    if (scope.isFunctionLike(n)) {
      if (!innermost) innermost = n;
      // a constructor is named after its class, which is already in the chain
      names.unshift(ts.isConstructorDeclaration(n) ? 'constructor' : functionName(n) || '<anonymous>');
    } else if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      if (!innermost && !innerClass) innerClass = n;
      names.unshift(n.name ? n.name.text : '<anonymous class>');
    } else if (ts.isPropertyDeclaration(n) && !innermost && !innerClass) {
      // a class field initializer: the class encloses it
    }
  }
  if (!innermost && !innerClass) return { kind: 'module', name: '', qualname: '' };
  if (!innermost) return { kind: 'class', name: innerClass.name ? innerClass.name.text : '<anonymous class>', qualname: names.join('.') };
  const name = functionName(innermost) || '<anonymous>';
  const kind = isMethodLike(innermost) ? 'method' : 'function';
  return { kind, name, qualname: names.join('.') };
}

module.exports = { functionName, enclosingOf, isMethodLike };
