'use strict';

/**
 * `this.X` / `Class.X` in JS/TS prompts (SPEC 5 names): a member given a literal in the class body
 * is read; one set when the object is made, or by code the class body does not show, is dynamic
 * with a reason. A member is never taken to be absent just because the class body does not set
 * it: that would drop the prompt piece without a word.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzeJs } = require('../../src/core/js');
const catalog = require('../../src/core/catalog');
const { renderPrompt } = require('../../src/core/model');

/**
 * An in-memory project (SPEC 4.4 shape).
 * @param {Record<string, string>} files
 * @returns {object}
 */
function makeProject(files) {
  const bytesOf = new Map(Object.entries(files).map(([rel, c]) => [rel, Buffer.from(c, 'utf8')]));
  const list = [...bytesOf.keys()].sort();
  return {
    root: '/project',
    files: list.map((p) => ({ path: p })),
    list: () => list.slice(),
    language: (rel) => (/\.(ts|tsx|mts|cts)$/.test(rel) ? 'typescript' : 'javascript'),
    isCandidate: () => true,
    exists: (rel) => bytesOf.has(rel),
    read(rel) {
      if (!bytesOf.has(rel)) throw Object.assign(new Error(`${rel} is missing`), { code: 'NOT_FOUND' });
      const b = bytesOf.get(rel);
      return { path: rel, bytes: b, text: b.toString('utf8'), bom: false, newline: '\n', size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') };
    },
    grep(re) {
      const r = new RegExp(re.source || re, String(re.flags || '').replace('g', ''));
      return list.filter((rel) => r.test(bytesOf.get(rel).toString('utf8')));
    },
  };
}

const HEAD = "import OpenAI from 'openai';\nconst client = new OpenAI();\n";
/** The instructions part of a class whose method sends `instructions: <expr>`. */
async function instructionsOf(classBody, expr) {
  const src = `${HEAD}export class Bot {\n${classBody}\n  run(q: string) {\n    return client.responses.create({ model: 'm', instructions: ${expr}, input: q });\n  }\n}\n`;
  const out = await analyzeJs(makeProject({ 'bot.ts': src }), catalog.cloneCatalog(), {});
  assert.equal(out.calls.length, 1, JSON.stringify(out.calls.map((c) => renderPrompt(c.prompt))));
  return out.calls[0].prompt.parts.find((p) => p.slot === 'instructions');
}

test('a field given a literal in the class body is read', async () => {
  const part = await instructionsOf("  private system = 'Be brief.';", 'this.system');
  assert.equal(renderPrompt({ parts: [part] }), '[instructions|instructions]\nBe brief.');
});

test('a TypeScript parameter property is set when the object is created', async () => {
  for (const mod of ['private', 'public', 'protected', 'readonly']) {
    const part = await instructionsOf(`  constructor(${mod} system: string = 'Default.') {}`, 'this.system');
    assert.deepEqual(part.segments.map((s) => [s.type, s.reason, s.expr]), [['dynamic', 'set when the object is created', 'this.system']], mod);
  }
});

test('Object.assign(this, ...) or this[key] = ... in the class can set any member', async () => {
  const assign = await instructionsOf("  system = 'Field.';\n  constructor(opts: any) { Object.assign(this, opts); }", 'this.system');
  assert.deepEqual(assign.segments.map((s) => [s.type, s.reason]), [['dynamic', 'assigned in more than one place']]);
  const declared = await instructionsOf('  system: string;\n  constructor(opts: any) { Object.assign(this, opts); }', 'this.system');
  assert.deepEqual(declared.segments.map((s) => [s.type, s.reason]), [['dynamic', 'set when the object is created']]);
  const computed = await instructionsOf("  system = 'Field.';\n  set(k: string, v: string) { (this as any)[k] = v; }", 'this.system');
  assert.equal(computed.segments[0].type, 'dynamic');
  const named = await instructionsOf("  system = 'Field.';\n  reset() { this['system'] = 'Other.'; }", 'this.system');
  assert.deepEqual(named.segments.map((s) => [s.type, s.reason]), [['dynamic', 'assigned in more than one place']]);
});

test('a member the class body never sets is dynamic, never an empty piece', async () => {
  const declared = await instructionsOf('  system: string;', 'this.system');
  assert.deepEqual(declared.segments.map((s) => [s.type, s.expr]), [['dynamic', 'this.system']]);
  assert.match(declared.segments[0].reason, /not set in the class body/);
  const absent = await instructionsOf('', '(this as any).nope');
  assert.deepEqual(absent.segments.map((s) => s.type), ['dynamic']);
});

test('static members: a literal is read, a missing one is dynamic; methods still resolve', async () => {
  const stat = await instructionsOf("  static SYSTEM = 'Static.';", 'Bot.SYSTEM');
  assert.equal(renderPrompt({ parts: [stat] }), '[instructions|instructions]\nStatic.');
  const missing = await instructionsOf("  static SYSTEM = 'Static.';", '(Bot as any).OTHER');
  assert.equal(missing.segments[0].type, 'dynamic');
  const method = await instructionsOf("  build() { return 'From a method.'; }", 'this.build()');
  assert.equal(renderPrompt({ parts: [method] }), '[instructions|instructions]\nFrom a method.');
});
