'use strict';

// This is a narrow executable check of a proposed method, not an AI vote. Source
// programs are parsed as data and are never imported, evaluated or executed.
const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const { ts, parseJs, isJsFile } = require('../core/js/parse');
const { parsePython, countPythonErrors } = require('../core/python/parse');
const { groundDiscoveries } = require('../core/discovery-source');

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 256 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function hash(text) { return crypto.createHash('sha256').update(text).digest('hex'); }
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  return value;
}
function proposalHash(proposal) { return hash(JSON.stringify(canonical(proposal))); }
function plain(x) { return Boolean(x && typeof x === 'object' && !Array.isArray(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x))); }
function str(x, max = 2000) { return typeof x === 'string' && x.trim().length > 0 && x.length <= max && !x.includes('\0'); }
function keys(x, allowed) { return plain(x) && Object.keys(x).every((k) => allowed.includes(k)); }
function safeFile(x) {
  return str(x, 160) && !x.includes('\\') && !x.includes(':') && !path.posix.isAbsolute(x)
    && path.posix.normalize(x) === x && !x.split('/').some((p) => p === '..' || p === '.' || !p || UNSAFE_KEYS.has(p));
}

function fixtureErrors(fixture, language) {
  const errors = [];
  if (!keys(fixture, ['name', 'synthetic', 'polarity', 'files', 'expected']) || fixture.synthetic !== true || !str(fixture.name, 120)
    || !['positive', 'negative'].includes(fixture.polarity)) return ['Fixture must be a bounded, explicitly synthetic positive or negative example.'];
  if (!plain(fixture.files) || Object.keys(fixture.files).length < 1 || Object.keys(fixture.files).length > 12) return ['Fixture needs 1 to 12 source files.'];
  let bytes = 0;
  for (const [file, source] of Object.entries(fixture.files)) {
    if (!safeFile(file) || !(language === 'python' ? /\.py$/.test(file) : isJsFile(file))) errors.push('Fixture has an unsupported or unsafe file path.');
    if (typeof source !== 'string' || source.includes('\0')) errors.push('Fixture source must be text without NUL bytes.');
    else bytes += Buffer.byteLength(source);
  }
  if (bytes > MAX_BYTES) errors.push('Fixture exceeds the source-size limit.');
  if (!Array.isArray(fixture.expected) || fixture.expected.length > 100) errors.push('Fixture expected matches must be a bounded array.');
  else {
    if (fixture.polarity === 'positive' && fixture.expected.length === 0) errors.push('A positive fixture needs expected matches.');
    if (fixture.polarity === 'negative' && fixture.expected.length !== 0) errors.push('A negative fixture must expect no matches.');
    for (const item of fixture.expected) if (!keys(item, ['file', 'line', 'expression']) || !safeFile(item.file)
      || !Object.hasOwn(fixture.files, item.file) || !Number.isSafeInteger(item.line) || item.line < 1 || !str(item.expression, 32000)) errors.push('Fixture has an invalid expected source expression.');
  }
  return errors;
}

function proposalErrors(p) {
  const errors = [];
  if (!keys(p, ['title', 'claim', 'language', 'scope', 'selector', 'guidance', 'limitations', 'evidence', 'fixtures'])) return ['Proposal has invalid or unknown fields.'];
  for (const [k, max] of [['title', 160], ['claim', 2000], ['guidance', 4000]]) if (!str(p[k], max)) errors.push(`Proposal ${k} is missing or too long.`);
  if (!['javascript', 'typescript', 'python'].includes(p.language)) errors.push('Proposal language is unsupported.');
  if (!keys(p.scope, ['package', 'version', 'api']) || !['package', 'version', 'api'].every((k) => str(p.scope[k], 200))) errors.push('Proposal needs an explicit package, version and API scope.');
  else if (/^(?:latest|all|any|unknown|main|master)$/i.test(p.scope.version) || /[<>*^~]|(?:^|\.)x(?:\.|$)/i.test(p.scope.version)) errors.push('Proposal scope must name a fixed version rather than a moving version or range.');
  if (!keys(p.selector, ['importModule', 'symbol', 'callee', 'fieldPath']) || !str(p.selector.importModule, 200)
    || !(p.selector.symbol === '*' || p.selector.symbol === 'default' || IDENT.test(p.selector.symbol || ''))
    || !str(p.selector.callee, 200) || !p.selector.callee.split('.').every((s) => IDENT.test(s) && !UNSAFE_KEYS.has(s))
    || !Array.isArray(p.selector.fieldPath) || !p.selector.fieldPath.length || p.selector.fieldPath.length > 8
    || !p.selector.fieldPath.every((s) => typeof s === 'string' && IDENT.test(s) && !UNSAFE_KEYS.has(s))) errors.push('Proposal selector is unsupported.');
  if (!Array.isArray(p.limitations) || p.limitations.length < 1 || p.limitations.length > 12 || !p.limitations.every((x) => str(x, 1000))) errors.push('Proposal must document bounded limitations.');
  if (!Array.isArray(p.evidence) || p.evidence.length < 1 || p.evidence.length > 12) errors.push('Proposal needs bounded source evidence.');
  else if (p.evidence.some((ref) => !keys(ref, ['sourceId', 'quote']) || !str(ref.sourceId, 160) || !str(ref.quote, 4000))) errors.push('Proposal evidence references are malformed.');
  if (!Array.isArray(p.fixtures) || p.fixtures.length < 4 || p.fixtures.length > 20) errors.push('Proposal needs 4 to 20 synthetic fixtures.');
  else {
    for (const f of p.fixtures) errors.push(...fixtureErrors(f, p.language));
    if (p.fixtures.filter((f) => f && f.polarity === 'positive').length < 2 || p.fixtures.filter((f) => f && f.polarity === 'negative').length < 2) errors.push('Proposal needs at least two positive and two negative fixtures.');
    if (new Set(p.fixtures.map((f) => f && f.name)).size !== p.fixtures.length) errors.push('Fixture names must be unique.');
    if (new Set(p.fixtures.map((f) => JSON.stringify(canonical(f && f.files)))).size !== p.fixtures.length) errors.push('Fixtures must use distinct source examples.');
  }
  return errors;
}

function jsChain(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isPropertyAccessExpression(node) && !node.questionDotToken) { const base = jsChain(node.expression); return base && base.concat(node.name.text); }
  return null;
}
function jsRoot(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return jsRoot(node.expression);
  return null;
}
function jsName(node) { return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null; }
function jsWalk(node, fn) { fn(node); ts.forEachChild(node, (child) => jsWalk(child, fn)); }
function jsBindings(sf, selector) {
  const bindings = new Map();
  const declarations = new Map();
  const remember = (local, canonicalName, declaration) => { if (local) { bindings.set(local, canonicalName); declarations.set(local, declaration); } };
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== selector.importModule || !st.importClause || st.importClause.isTypeOnly) continue;
    const clause = st.importClause;
    if (clause.name && selector.symbol === 'default') remember(clause.name.text, 'default', clause.name);
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named) && selector.symbol === '*') remember(named.name.text, '', named.name);
    if (named && ts.isNamedImports(named)) for (const item of named.elements) {
      const exported = (item.propertyName || item.name).text;
      if (!item.isTypeOnly && exported === selector.symbol) remember(item.name.text, exported, item.name);
    }
  }
  // Receiver support is deliberately limited to a top-level const initialized by
  // the imported constructor. Factory returns and copied aliases are not inferred.
  for (const st of sf.statements) if (ts.isVariableStatement(st) && st.declarationList.flags & ts.NodeFlags.Const) for (const d of st.declarationList.declarations) {
    if (!ts.isIdentifier(d.name) || !d.initializer || !ts.isNewExpression(d.initializer)) continue;
    const chain = jsChain(d.initializer.expression);
    if (chain && bindings.has(chain[0])) remember(d.name.text, [bindings.get(chain[0]), ...chain.slice(1)].filter(Boolean).join('.'), d.name);
  }
  const unsafe = new Set();
  jsWalk(sf, (n) => {
    if (ts.isIdentifier(n) && bindings.has(n.text)) {
      const p = n.parent;
      const binding = (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p)
        || ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isBindingElement(p) || ts.isImportSpecifier(p)
        || ts.isImportClause(p) || ts.isNamespaceImport(p)) && p.name === n;
      if (binding && declarations.get(n.text) !== n) unsafe.add(n.text);
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      const root = jsRoot(n.left); if (root && bindings.has(root)) unsafe.add(root);
    }
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(n.operator)) {
      const root = jsRoot(n.operand); if (root && bindings.has(root)) unsafe.add(root);
    }
    if (ts.isDeleteExpression(n)) { const root = jsRoot(n.expression); if (root && bindings.has(root)) unsafe.add(root); }
  });
  for (const name of unsafe) bindings.delete(name);
  return bindings;
}

function jsField(node, fieldPath) {
  let current = node;
  for (const field of fieldPath) {
    if (!current || !ts.isObjectLiteralExpression(current)) return null;
    if (current.properties.some((p) => !ts.isPropertyAssignment(p) || !jsName(p.name))) return null;
    const found = current.properties.filter((p) => jsName(p.name) === field);
    if (found.length !== 1) return null;
    current = found[0].initializer;
  }
  return current;
}

function jsMatches(source, file, selector) {
  const sf = parseJs(source, file);
  if (sf.parseDiagnostics.length) throw new Error('Synthetic source contains a syntax error.');
  const bindings = jsBindings(sf, selector);
  const matches = [];
  let nearMiss = false;
  jsWalk(sf, (node) => {
    if (!ts.isCallExpression(node)) return;
    const chain = jsChain(node.expression);
    if (chain && chain.at(-1) === selector.callee.split('.').at(-1)) nearMiss = true;
    if (node.questionDotToken) return;
    if (!chain || !bindings.has(chain[0])) return;
    const callee = [bindings.get(chain[0]), ...chain.slice(1)].filter(Boolean).join('.');
    if (callee !== selector.callee || !node.arguments.length) return;
    const value = jsField(node.arguments[0], selector.fieldPath);
    if (!value) return;
    matches.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      expression: value.getText(sf), inputLine: sf.getLineAndCharacterOfPosition(value.getStart(sf)).line + 1 });
  });
  return { matches, nearMiss };
}

function pyWalk(node, fn) { fn(node); for (const c of node.namedChildren) pyWalk(c, fn); }
function pyChain(node) {
  if (!node) return null;
  if (node.type === 'identifier' || node.type === 'dotted_name') return node.text.split('.');
  if (node.type === 'attribute') { const base = pyChain(node.childForFieldName('object')); const attr = node.childForFieldName('attribute'); return base && attr && base.concat(attr.text); }
  return null;
}
function pyBindings(root, selector) {
  const bindings = new Map();
  const declarations = new Map();
  const remember = (local, name, node) => { bindings.set(local, name); declarations.set(local, node.startIndex); };
  for (const st of root.namedChildren) {
    if (st.type === 'import_from_statement') {
      const module = st.childForFieldName('module_name');
      if (!module || module.text !== selector.importModule) continue;
      for (const n of st.namedChildren.filter((n) => n.id !== module.id)) {
        const name = n.type === 'aliased_import' ? n.childForFieldName('name') : n;
        const alias = n.type === 'aliased_import' ? n.childForFieldName('alias') : n;
        if (name && alias && name.text === selector.symbol) remember(alias.text, name.text, alias);
      }
    }
    if (st.type === 'import_statement' && selector.symbol === '*') for (const n of st.namedChildren) {
      const name = n.type === 'aliased_import' ? n.childForFieldName('name') : n;
      const alias = n.type === 'aliased_import' ? n.childForFieldName('alias') : n;
      if (name && alias && name.text === selector.importModule && !name.text.includes('.')) remember(alias.text, '', alias);
    }
  }
  for (const st of root.namedChildren) {
    const assignment = st.type === 'expression_statement' && st.namedChildren[0];
    if (!assignment || assignment.type !== 'assignment') continue;
    const left = assignment.childForFieldName('left');
    const right = assignment.childForFieldName('right');
    const chain = right && right.type === 'call' && pyChain(right.childForFieldName('function'));
    if (left && left.type === 'identifier' && chain && bindings.has(chain[0])) remember(left.text, [bindings.get(chain[0]), ...chain.slice(1)].filter(Boolean).join('.'), left);
  }
  const unsafe = new Set();
  const markTarget = (node) => {
    if (!node) return;
    const chain = pyChain(node);
    if (chain && bindings.has(chain[0]) && declarations.get(chain[0]) !== node.startIndex) unsafe.add(chain[0]);
    if (!chain) for (const child of node.namedChildren) markTarget(child);
  };
  pyWalk(root, (n) => {
    const binding = ['assignment', 'augmented_assignment', 'named_expression', 'for_statement'].includes(n.type) ? n.childForFieldName('left')
      : ['function_definition', 'class_definition'].includes(n.type) ? n.childForFieldName('name') : null;
    markTarget(binding);
    if (n.type === 'delete_statement') for (const target of n.namedChildren) markTarget(target);
    if (n.type === 'as_pattern') markTarget(n.childForFieldName('alias'));
    if (n.type === 'import_from_statement' || n.type === 'import_statement') {
      const module = n.childForFieldName('module_name');
      for (const name of n.namedChildren.filter((child) => !module || child.id !== module.id)) {
        const local = name.type === 'aliased_import' ? name.childForFieldName('alias') : name;
        if (local && bindings.has(local.text.split('.')[0]) && declarations.get(local.text.split('.')[0]) !== local.startIndex) unsafe.add(local.text.split('.')[0]);
      }
    }
    if (n.type === 'parameters') for (const p of n.namedChildren) {
      const parameter = p.type === 'identifier' ? p : p.childForFieldName('name');
      if (parameter && bindings.has(parameter.text)) unsafe.add(parameter.text);
    }
  });
  for (const name of unsafe) bindings.delete(name);
  return bindings;
}

function pyKey(node) {
  if (!node || node.type !== 'string' || node.namedChildren.some((n) => !['string_start', 'string_content', 'string_end'].includes(n.type))) return null;
  const start = node.namedChildren.find((n) => n.type === 'string_start');
  const end = node.namedChildren.find((n) => n.type === 'string_end');
  if (!start || !end || !['"', "'"].includes(start.text) || end.text !== start.text) return null;
  const key = node.text.slice(1, -1);
  return IDENT.test(key) ? key : null;
}

function pyField(args, fields) {
  if (!args || args.namedChildren.some((n) => ['dictionary_splat', 'list_splat'].includes(n.type))) return null;
  const found = args.namedChildren.filter((n) => n.type === 'keyword_argument' && n.childForFieldName('name').text === fields[0]);
  if (found.length !== 1) return null;
  let current = found[0].childForFieldName('value');
  for (const field of fields.slice(1)) {
    if (!current || current.type !== 'dictionary' || current.namedChildren.some((p) => p.type !== 'pair' || !pyKey(p.childForFieldName('key')))) return null;
    const pairs = current.namedChildren.filter((p) => pyKey(p.childForFieldName('key')) === field);
    if (pairs.length !== 1) return null;
    current = pairs[0].childForFieldName('value');
  }
  return current;
}

async function pythonMatches(source, file, selector) {
  const tree = await parsePython(source);
  try {
    const root = tree.rootNode;
    if (countPythonErrors(root)) throw new Error('Synthetic source contains a syntax error.');
    const bindings = pyBindings(root, selector);
    const matches = [];
    let nearMiss = false;
    pyWalk(root, (node) => {
      if (node.type !== 'call') return;
      const chain = pyChain(node.childForFieldName('function'));
      if (chain && chain.at(-1) === selector.callee.split('.').at(-1)) nearMiss = true;
      if (!chain || !bindings.has(chain[0]) || [bindings.get(chain[0]), ...chain.slice(1)].filter(Boolean).join('.') !== selector.callee) return;
      const value = pyField(node.childForFieldName('arguments'), selector.fieldPath);
      if (value) matches.push({ file, line: node.startPosition.row + 1, expression: value.text, inputLine: value.startPosition.row + 1 });
    });
    return { matches, nearMiss };
  } finally { tree.delete(); }
}

function virtualProject(files) {
  return { root: path.join(os.tmpdir(), 'iris-synthetic-virtual-' + crypto.randomUUID()), list: () => Object.keys(files),
    language: (file) => file.endsWith('.py') ? 'python' : /\.[cm]?tsx?$/.test(file) ? 'typescript' : 'javascript',
    isCandidate: () => true,
    read: (file) => { if (!Object.hasOwn(files, file)) throw new Error('Unlisted synthetic source.'); return { text: files[file], bytes: Buffer.from(files[file], 'utf8') }; } };
}

function matchKey(m) { return JSON.stringify([m.file, m.line, m.expression]); }
async function evaluateFixture(fixture, proposal) {
  const errors = fixtureErrors(fixture, proposal.language);
  const result = { name: fixture && fixture.name, polarity: fixture && fixture.polarity, passed: false, errors, matches: [] };
  if (errors.length) return result;
  try {
    const found = [];
    let nearMiss = false;
    for (const [file, source] of Object.entries(fixture.files)) {
      const selected = await (proposal.language === 'python' ? pythonMatches(source, file, proposal.selector) : jsMatches(source, file, proposal.selector));
      found.push(...selected.matches);
      nearMiss = nearMiss || selected.nearMiss;
    }
    if (fixture.polarity === 'negative' && !nearMiss) errors.push('A negative control must exercise a call with the selected API name, not an unrelated empty example.');
    const actual = found.map(matchKey).sort();
    const expected = fixture.expected.map(matchKey).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push('Structural matches differ from the exact expected call locations and expressions.');
    result.matches = found.map(({ inputLine, ...m }) => m);
    if (found.length) {
      const candidates = found.map((m, i) => ({ id: 'synthetic-' + i, file: m.file, line: m.line, title: 'Synthetic fixture input',
        summary: 'A structural selector found this synthetic model input.', confidence: 'likely',
        inputs: [{ file: m.file, line: m.inputLine, expression: m.expression, role: 'prompt', slot: proposal.selector.fieldPath.join('.'),
          shape: proposal.selector.fieldPath.at(-1) === 'messages' ? 'messages' : 'text' }], evidence: [], upstreamIds: [] }));
      const grounded = await groundDiscoveries(virtualProject(fixture.files), candidates);
      if (grounded.calls.length !== found.length || grounded.calls.some((c) => c.analysis.discovery.sourceChecked !== true
        || !c.prompt.parts.some((p) => p.segments.some((s) => s.type === 'text')))) errors.push('Iris could not independently recover exact prompt source for every structural match.');
      result.extractions = grounded.calls.map((c) => ({ file: c.file, line: c.line, sourceChecked: c.analysis.discovery.sourceChecked,
        text: c.prompt.parts.flatMap((p) => p.segments.filter((s) => s.type === 'text').map((s) => s.value)) }));
    }
  } catch (error) { errors.push(String(error.message || error).slice(0, 240)); }
  result.passed = errors.length === 0;
  return result;
}

async function evaluateFixtures(proposal) {
  const errors = proposalErrors(proposal);
  const fixtures = [];
  if (!errors.length) for (const fixture of proposal.fixtures) fixtures.push(await evaluateFixture(fixture, proposal));
  return { passed: errors.length === 0 && fixtures.every((f) => f.passed), errors, fixtures,
    totals: { positive: fixtures.filter((f) => f.polarity === 'positive').length, negative: fixtures.filter((f) => f.polarity === 'negative').length } };
}

function evidenceErrors(refs, sources, now, label) {
  const errors = [];
  if (!Array.isArray(refs) || !refs.length || refs.length > 12) return [`${label} evidence is missing or unbounded.`];
  for (const ref of refs) {
    if (!keys(ref, ['sourceId', 'quote']) || !str(ref.sourceId, 160) || !str(ref.quote, 4000)) { errors.push(`${label} has invalid evidence.`); continue; }
    const source = sources.find((s) => s && s.id === ref.sourceId);
    if (!source || !str(source.content, 1024 * 1024) || !HASH.test(source.sha256 || '') || hash(source.content) !== source.sha256) { errors.push(`${label} source content hash is missing or invalid.`); continue; }
    let url;
    try { url = new URL(source.url); } catch { /* reject below */ }
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash) errors.push(`${label} source must have an HTTPS evidence URL.`);
    const fetched = Date.parse(source.fetchedAt);
    if (!Number.isFinite(fetched) || fetched > now + 5 * 60 * 1000 || now - fetched > MAX_AGE_MS) errors.push(`${label} source is stale or has an invalid retrieval time.`);
    if (!source.content.includes(ref.quote)) errors.push(`${label} evidence quote is absent from the fetched source.`);
    if (url && ['github.com', 'raw.githubusercontent.com'].includes(url.hostname) && !/^[a-f0-9]{40}$/i.test(source.revision || '')) errors.push(`${label} GitHub evidence needs an immutable file revision.`);
  }
  return errors;
}

async function validateProposal(proposal, sources, challenge, { now = Date.now() } = {}) {
  const errors = proposalErrors(proposal);
  let evaluation = { passed: false, errors: [], fixtures: [], totals: { positive: 0, negative: 0 } };
  if (errors.length) return { ok: false, errors, evaluation };
  const at = now instanceof Date ? now.getTime() : typeof now === 'string' ? Date.parse(now) : now;
  if (!Number.isFinite(at)) errors.push('Validation time is invalid.');
  if (!Array.isArray(sources) || sources.length > 100 || new Set(sources.map((s) => s && s.id)).size !== sources.length) errors.push('Evidence sources must be bounded and have unique identities.');
  else errors.push(...evidenceErrors(proposal.evidence, sources, at, 'Proposal'));
  if (!keys(challenge, ['proposalHash', 'reviewer', 'verdict', 'rationale', 'counterexamples', 'checkedEvidence']) || challenge.reviewer !== 'challenger'
    || challenge.proposalHash !== proposalHash(proposal) || challenge.verdict !== 'support' || !str(challenge.rationale, 4000)) errors.push('A supporting independent challenger review bound to this exact proposal is required.');
  if (!challenge || !Array.isArray(challenge.counterexamples) || challenge.counterexamples.length < 2 || challenge.counterexamples.length > 12) errors.push('Challenger must supply bounded independent synthetic fixtures.');
  else {
    for (const fixture of challenge.counterexamples) errors.push(...fixtureErrors(fixture, proposal.language));
    if (!challenge.counterexamples.some((f) => f && f.polarity === 'positive') || !challenge.counterexamples.some((f) => f && f.polarity === 'negative')) errors.push('Challenger must supply a positive and a negative fixture.');
    const originals = new Set(proposal.fixtures.map((f) => JSON.stringify(canonical(f.files))));
    const seen = new Set(originals);
    for (const f of challenge.counterexamples) {
      const fingerprint = JSON.stringify(canonical(f && f.files));
      if (seen.has(fingerprint)) errors.push('Challenger fixtures must be distinct from proposer fixtures and each other.');
      seen.add(fingerprint);
    }
  }
  if (Array.isArray(sources)) errors.push(...evidenceErrors(challenge && challenge.checkedEvidence, sources, at, 'Challenger'));
  if (challenge && Array.isArray(challenge.checkedEvidence)) {
    const checked = new Set(challenge.checkedEvidence.filter((ref) => ref && typeof ref.sourceId === 'string').map((ref) => JSON.stringify([ref.sourceId, ref.quote])));
    if (proposal.evidence.some((ref) => !checked.has(JSON.stringify([ref.sourceId, ref.quote])))) errors.push('Challenger must check every cited proposal evidence quote.');
  }
  evaluation = await evaluateFixtures(proposal);
  if (challenge && Array.isArray(challenge.counterexamples) && challenge.counterexamples.length <= 12) {
    evaluation.challengerFixtures = [];
    for (const fixture of challenge.counterexamples) evaluation.challengerFixtures.push(await evaluateFixture(fixture, proposal));
    if (evaluation.challengerFixtures.some((f) => !f.passed)) errors.push('Challenger synthetic fixture evaluation failed.');
  }
  if (!evaluation.passed) errors.push('Proposer synthetic fixture evaluation failed.');
  evaluation.passed = evaluation.passed && errors.length === 0;
  return { ok: errors.length === 0, errors, evaluation };
}

module.exports = { validateProposal, evaluateFixtures, proposalHash };
