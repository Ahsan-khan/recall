'use strict';

/**
 * The building blocks of the JS/TS analyzer: the TypeScript loader (one dialect per extension),
 * syntax error counts for edit checks, lexical scopes, module resolution and export tables, and
 * the enclosing-function names of CallSite.enclosing.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');

const parse = require('../../src/core/js/parse');
const scope = require('../../src/core/js/scope');
const modules = require('../../src/core/js/modules');
const naming = require('../../src/core/js/naming');
const { Workspace, normalizeRel } = require('../../src/core/js/workspace');

// ---------------------------------------------------------------------------------------------
// parse.js

test('parseJs picks the dialect from the extension, for all eight, and accepts either argument order', () => {
  const kinds = {
    'a.js': ts.ScriptKind.JS, 'a.jsx': ts.ScriptKind.JSX, 'a.mjs': ts.ScriptKind.JS, 'a.cjs': ts.ScriptKind.JS,
    'a.ts': ts.ScriptKind.TS, 'a.tsx': ts.ScriptKind.TSX, 'a.mts': ts.ScriptKind.TS, 'a.cts': ts.ScriptKind.TS,
  };
  for (const [name, kind] of Object.entries(kinds)) {
    assert.equal(parse.parseJs('const x = 1;', name).scriptKind, kind, name);
    assert.equal(parse.parseJs(name, 'const x = 1;').scriptKind, kind, `${name}, swapped`);
    assert.equal(parse.isJsFile(name), true);
  }
  assert.equal(parse.parseJs('x', 'DIR.D/a.TS').scriptKind, ts.ScriptKind.TS, 'case-insensitive');
  assert.throws(() => parse.parseJs('x', 'a.py'), /not a \.js/);
  assert.equal(parse.isJsFile('a.d'), false);
  assert.equal(parse.isJsFile('dir.ts/file'), false, 'a dot in a folder name is no extension');
  assert.equal(parse.languageOf('a.mts'), 'typescript');
  assert.equal(parse.languageOf('a.jsx'), 'javascript');
});

test('JSX parses in .js .jsx .tsx and is a syntax error in .ts', () => {
  const src = 'const e = <div title="x">hi</div>;';
  for (const f of ['a.js', 'a.jsx', 'a.tsx']) assert.equal(parse.countJsErrors(parse.parseJs(src, f)), 0, f);
  assert.ok(parse.countJsErrors(parse.parseJs(src, 'a.ts')) > 0);
});

test('legacy octal escapes count as parse diagnostics; syntaxErrors leaves them out', () => {
  const sf = parse.parseJs("const a = '\\101'; const b = '\\8';", 'a.js');
  assert.equal(parse.countJsErrors(sf), 2, 'compare counts before and after an edit, not against zero');
  assert.deepEqual(parse.syntaxErrors(sf), []);
  const broken = parse.parseJs('const a = (;', 'a.ts');
  assert.equal(parse.syntaxErrors(broken).length > 0, true);
  assert.equal(typeof parse.syntaxErrors(broken)[0].message, 'string');
  assert.equal(parse.countJsErrors(parse.parseJs("const z = '\\0';", 'a.js')), 0, '\\0 alone is fine');
});

test('kindName gives the first name of a SyntaxKind, never a marker alias', () => {
  assert.equal(parse.kindName(ts.SyntaxKind.NoSubstitutionTemplateLiteral), 'NoSubstitutionTemplateLiteral');
  assert.equal(parse.kindName(ts.SyntaxKind.TemplateHead), 'TemplateHead');
});

// ---------------------------------------------------------------------------------------------
// scope.js

/**
 * The identifiers named `name` in source order.
 * @param {import('typescript').SourceFile} sf
 * @param {string} name
 * @returns {import('typescript').Identifier[]}
 */
function idents(sf, name) {
  const out = [];
  const visit = (n) => { if (ts.isIdentifier(n) && n.text === name) out.push(n); ts.forEachChild(n, visit); };
  visit(sf);
  return out;
}

test('lookup: block scopes, shadowing, hoisted var and function declarations, parameters', () => {
  const sf = parse.parseJs([
    "const a = 'outer';",
    "function f(p) { if (p) { const a = 'inner'; use(a); } use(a); use(h); var h = 1; return p; }",
    'use(g); function g() {}',
    "for (const a of []) { use(a); }",
  ].join('\n'), 'a.ts');
  const a = idents(sf, 'a');
  assert.equal(scope.lookup(a[2], 'a').init.text, 'inner');
  assert.equal(scope.lookup(a[3], 'a').init.text, 'outer');
  assert.equal(scope.lookup(a[5], 'a').loop.kind, ts.SyntaxKind.ForOfStatement);
  assert.equal(scope.lookup(idents(sf, 'h')[0], 'h').kind, 'var', 'a var is hoisted to its function');
  assert.equal(scope.lookup(idents(sf, 'g')[0], 'g').kind, 'function');
  assert.equal(scope.lookup(idents(sf, 'p')[2], 'p').kind, 'param');
  assert.equal(scope.lookup(idents(sf, 'use')[0], 'use'), null, 'a global');
});

test('lookup: a parameter default cannot see the body; imports and destructuring are bindings', () => {
  const sf = parse.parseJs([
    "import def, { named as alias } from './m';", "import * as ns from './n';",
    "const x = 'outer';", 'function f(p = x) { const x = 1; return p; }',
    "const { k: renamed, deep: { d } = {} } = obj;",
  ].join('\n'), 'a.ts');
  assert.equal(scope.lookup(idents(sf, 'x')[1], 'x').init.text, 'outer');
  assert.deepEqual(['def', 'alias', 'ns'].map((n) => scope.lookup(idents(sf, n)[0], n).imported), ['default', 'named', '*']);
  const r = scope.lookup(idents(sf, 'renamed')[0], 'renamed');
  assert.deepEqual(r.path.map((s) => s.key), ['k']);
  assert.deepEqual(scope.lookup(idents(sf, 'd')[0], 'd').path.map((s) => s.key), ['deep', 'd']);
});

test('writesTo finds every kind of write, and only to that binding', () => {
  const sf = parse.parseJs([
    'let a = 1;', 'a = 2;', 'a += 3;', 'a++;', '[a] = [4];', '({ a } = { a: 5 });', 'for (a of []) {}',
    'function shadow() { let a = 0; a = 9; }',
  ].join('\n'), 'a.ts');
  const d = scope.lookup(idents(sf, 'a')[1], 'a');
  assert.deepEqual(scope.writesTo(d).map((w) => w.op), ['=', '+=', '++', 'destructure', 'destructure', 'for']);
});

test('controlFlowAround names the loop, branch or function a statement sits in', () => {
  const sf = parse.parseJs('for (;;) { if (x) { a.push(1); } }\nwhile (y) a.push(2);\nconst f = () => a.push(3);\na.push(4);', 'a.ts');
  const pushes = idents(sf, 'push').map((p) => p.parent.parent);
  // the innermost construct is named: the if inside the loop
  assert.deepEqual(pushes.map((c) => scope.controlFlowAround(c, sf)), ['added only in some cases', 'built in a loop', 'changed inside a function', null]);
});

// ---------------------------------------------------------------------------------------------
// modules.js and workspace.js

/**
 * A Workspace over in-memory files.
 * @param {Record<string, string>} files
 * @returns {Workspace}
 */
function workspace(files) {
  return new Workspace({
    list: () => Object.keys(files).filter((f) => parse.isJsFile(f)),
    read: (rel) => {
      if (!(rel in files)) throw new Error(`missing ${rel}`);
      return { text: files[rel], bytes: Buffer.from(files[rel]) };
    },
  });
}

test('normalizeRel keeps paths inside the project and refuses the rest', () => {
  assert.equal(normalizeRel('./a/../b\\c.ts'), 'b/c.ts');
  assert.equal(normalizeRel('.'), '');
  assert.equal(normalizeRel('../outside.ts'), null);
  assert.equal(normalizeRel('/abs.ts'), null);
});

test('resolveModule: relative files, extensions, index files, .js for .ts, queries, packages, outside the root', () => {
  const ws = workspace({ 'src/a.ts': '', 'src/b.ts': '', 'src/lib/index.tsx': '', 'src/c.mts': '', 'src/p.md': 'x' });
  const r = (spec, from = 'src/a.ts') => modules.resolveModule(ws, from, spec);
  assert.deepEqual(r('./b'), { kind: 'file', rel: 'src/b.ts', query: '' });
  assert.deepEqual(r('./b.js'), { kind: 'file', rel: 'src/b.ts', query: '' });
  assert.deepEqual(r('./lib'), { kind: 'file', rel: 'src/lib/index.tsx', query: '' });
  assert.deepEqual(r('./c.mjs'), { kind: 'file', rel: 'src/c.mts', query: '' });
  assert.deepEqual(r('./p.md?raw'), { kind: 'file', rel: 'src/p.md', query: 'raw' });
  assert.equal(r('./nope').kind, 'missing');
  assert.equal(r('../../up').outside, true);
  assert.deepEqual(r('@scope/pkg/sub/path'), { kind: 'package', name: '@scope/pkg', spec: '@scope/pkg/sub/path' });
  assert.deepEqual(r('node:fs'), { kind: 'package', name: 'node:fs', spec: 'node:fs' });
});

test('resolveModule: tsconfig and jsconfig paths (longest prefix wins, exact first), baseUrl, extends', () => {
  const ws = workspace({
    'tsconfig.json': JSON.stringify({ extends: './base.json', compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'], '@/special': ['other/special.ts'], '@/deep/*': ['deep/*'] } } }),
    'base.json': JSON.stringify({ compilerOptions: { baseUrl: 'ignored' } }),
    'src/x.ts': '', 'other/special.ts': '', 'deep/y.ts': '', 'src/deep/y.ts': '', 'app/a.ts': '',
    'web/jsconfig.json': '{ "compilerOptions": { "paths": { "~/*": ["./*"] } } }', 'web/w.js': '', 'web/page.js': '',
  });
  assert.equal(modules.resolveModule(ws, 'app/a.ts', '@/x').rel, 'src/x.ts');
  assert.equal(modules.resolveModule(ws, 'app/a.ts', '@/special').rel, 'other/special.ts');
  assert.equal(modules.resolveModule(ws, 'app/a.ts', '@/deep/y').rel, 'deep/y.ts', 'the longer prefix');
  assert.equal(modules.resolveModule(ws, 'app/a.ts', 'src/x').rel, 'src/x.ts', 'baseUrl');
  assert.equal(modules.resolveModule(ws, 'web/page.js', '~/w').rel, 'web/w.js', 'paths without baseUrl are relative to the config');
});

test('exportsOf: ESM declarations, re-exports, defaults, CommonJS writes and the ones that cannot be followed', () => {
  const ws = workspace({
    'esm.ts': "export const A = 'a';\nexport function f() {}\nexport { A as B };\nexport { C } from './c';\nexport * from './d';\nexport * as ns from './e';\nexport default A;\nexport type { T } from './t';\n",
    'cjs.js': "exports.x = 1;\nmodule.exports = { y: 2 };\nexports.lost = 3;\nmodule.exports.z = 4;\nif (a) module.exports.z = 5;\nObject.defineProperty(exports, '__esModule', { value: true });\n",
    'any.js': 'Object.assign(module.exports, { q: 1 });\n',
  });
  const esm = modules.exportsOf(ws.file('esm.ts'));
  assert.deepEqual([...esm.named.keys()], ['A', 'f', 'B', 'C', 'ns']);
  assert.deepEqual(esm.named.get('B'), { kind: 'local', local: 'A' });
  assert.deepEqual(esm.named.get('C'), { kind: 'reexport', module: './c', name: 'C' });
  assert.deepEqual(esm.stars, ['./d']);
  assert.equal(esm.default.kind, 'expr');
  const cjs = modules.exportsOf(ws.file('cjs.js'));
  assert.equal(cjs.cjs.replaced.getText(), '{ y: 2 }');
  assert.deepEqual([...cjs.cjs.members.keys()], ['z'], 'writes before module.exports = are dropped; exports.lost is not exported');
  assert.deepEqual([...cjs.cjs.dynamic], ['z'], 'the write under an if');
  assert.equal(cjs.cjs.dynamicAll, false, 'the __esModule flag is no export');
  assert.equal(modules.exportsOf(ws.file('any.js')).cjs.dynamicAll, true);
});

// ---------------------------------------------------------------------------------------------
// naming.js

test('enclosingOf and functionName: functions, methods, arrows held in variables and properties, classes, modules', () => {
  const sf = parse.parseJs([
    'call(0);', 'function top() { call(1); }', 'const arrow = () => call(2);',
    'class K { m() { call(3); } f = () => call(4); static s = call(5); constructor() { call(6); } }',
    'const obj = { prop: function () { call(7); } };', 'exports.cjs = () => call(8);', '[1].map(() => call(9));',
  ].join('\n'), 'a.ts');
  const calls = idents(sf, 'call').map((id) => id.parent);
  const got = calls.map((c) => naming.enclosingOf(c, { sf }));
  assert.deepEqual(got.map((e) => [e.kind, e.name, e.qualname]), [
    ['module', '', ''], ['function', 'top', 'top'], ['function', 'arrow', 'arrow'], ['method', 'm', 'K.m'], ['method', 'f', 'K.f'],
    ['class', 'K', 'K'], ['method', 'K', 'K.constructor'], ['function', 'prop', 'prop'], ['function', 'cjs', 'cjs'],
    ['function', '<anonymous>', '<anonymous>'],
  ]);
});
