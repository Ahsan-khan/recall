'use strict';

/**
 * AI hosts in JS/TS: a host literal that an AI SDK client receives as configuration (its baseURL)
 * is accounted for, also when the option picks between values (`baseURL || OPENAI_URL`,
 * `a ?? b`, `c ? a : b`). Only an unaccounted host literal is a possible-call issue.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { analyzeJs } = require('../../src/core/js');
const catalog = require('../../src/core/catalog');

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

const issuesOf = async (src) => (await analyzeJs(makeProject({ 'a.js': src }), catalog.cloneCatalog(), {})).issues;

test('a host constant used as the SDK baseURL through || is not a possible call', async () => {
  const src = [
    "const { OpenAI } = require('openai');",
    "const OPENAI_URL = 'https://api.openai.com/v1';",
    'class Services {',
    '  constructor({ apiKey, baseURL = null }) {',
    '    this.client = new OpenAI({ apiKey, baseURL: baseURL || OPENAI_URL });',
    '  }',
    '}',
    'module.exports = { Services };',
    '',
  ].join('\n');
  assert.deepEqual(await issuesOf(src), []);
});

test('?? and ?: branches of a client option are followed too', async () => {
  const nullish = "import OpenAI from 'openai';\nconst URL = 'https://api.openai.com/v1';\nexport const c = (u) => new OpenAI({ baseURL: u ?? URL });\n";
  assert.deepEqual(await issuesOf(nullish), []);
  const cond = "import OpenAI from 'openai';\nexport const c = (dev) => new OpenAI({ baseURL: dev ? 'http://localhost:4010/v1' : 'https://api.openai.com/v1' });\n";
  assert.deepEqual(await issuesOf(cond), []);
});

test('a host literal nothing uses as client configuration is still a possible call', async () => {
  const src = "import OpenAI from 'openai';\nexport const c = new OpenAI();\nexport const DOCS = 'https://api.openai.com/v1/responses';\n";
  const issues = await issuesOf(src);
  assert.deepEqual(issues.map((i) => [i.kind, i.line]), [['possible-call', 3]]);
});

test('a non-AI package receiving the host in || is not treated as an SDK client', async () => {
  const src = "import got from 'got';\nconst URL = 'https://api.openai.com/v1';\nexport const g = (u) => got.extend({ prefixUrl: u || URL });\n";
  const issues = await issuesOf(src);
  assert.deepEqual(issues.map((i) => i.kind), ['possible-call']);
});
