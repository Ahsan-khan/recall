'use strict';

// Tests for src/core/files.js, plus scanProject (src/core/index.js), the CLI (src/cli/scan.js) and
// the corpus runner (test/run-corpus.js), which have no test file of their own in this task's
// ownership. Every test works on copies in a fresh temp folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const files = require('../../src/core/files.js');
const core = require('../../src/core/index.js');
const cli = require('../../src/cli/scan.js');
const corpus = require('../run-corpus.js');
const { makeCallId, sha256 } = require('../../src/core/model.js');

const HAS_GIT = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;

/** A fresh temp folder, removed after the test. */
function tempDir(t, prefix = 'rc-files-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes files ({ rel: string|Buffer }) under root. */
function writeTree(root, tree) {
  for (const [rel, content] of Object.entries(tree)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

/** Every file under root (dot folders included) with its hash and mtime, to prove nothing was written. */
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs);
      else {
        const st = fs.statSync(abs);
        out[path.relative(root, abs)] = `${crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')}:${st.mtimeMs}`;
      }
    }
  };
  walk(root);
  return out;
}

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd, windowsHide: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

// ---------------------------------------------------------------------------------------------
test.describe('paths and skip rules', () => {
  test.it('knows the scanned extensions and their languages', () => {
    const expect = {
      'a.py': 'python', 'a.pyi': 'python', 'a.js': 'javascript', 'a.jsx': 'javascript', 'a.mjs': 'javascript', 'a.cjs': 'javascript',
      'a.ts': 'typescript', 'a.tsx': 'typescript', 'a.mts': 'typescript', 'a.cts': 'typescript', 'A.PY': 'python', 'x/y.d.ts': 'typescript',
    };
    for (const [file, language] of Object.entries(expect)) assert.equal(files.languageOf(file), language, file);
    for (const file of ['a.json', 'a.md', 'a.txt', 'Makefile', 'a.pyc', 'a.py.bak']) assert.equal(files.languageOf(file), null, file);
  });

  test.it('skips the SPEC folders at any depth, and only whole folder names', () => {
    for (const dir of files.SKIP_DIRS) {
      assert.equal(files.inSkippedDir(`${dir}/a.py`), true, dir);
      assert.equal(files.inSkippedDir(`src/${dir}/deep/a.js`), true, dir);
    }
    for (const rel of ['src/environment/a.py', 'build.py', 'dist.js', 'src/my-vendor/a.js', 'outbox/a.py', 'a/out.py']) {
      assert.equal(files.inSkippedDir(rel), false, rel);
    }
  });

  test.it('recognises *.min.js names', () => {
    assert.equal(files.isMinifiedName('static/app.min.js'), true);
    assert.equal(files.isMinifiedName('static/app.MIN.mjs'), true);
    assert.equal(files.isMinifiedName('static/admin.js'), false);
  });

  test.it('normalises project paths and refuses paths that leave the root', () => {
    const root = path.resolve(os.tmpdir(), 'proj');
    assert.equal(files.normalizeRel(root, 'a\\b.py'), 'a/b.py');
    assert.equal(files.normalizeRel(root, './a/../b.py'), 'b.py');
    assert.equal(files.normalizeRel(root, path.join(root, 'c.py')), 'c.py');
    assert.equal(files.normalizeRel(root, '../x.py'), null);
    assert.equal(files.normalizeRel(root, path.resolve(os.tmpdir(), 'other', 'x.py')), null);
    assert.equal(files.normalizeRel(root, ''), null);
    assert.equal(files.isInside(root, path.join(root, 'a')), true);
    assert.equal(files.isInside(root, `${root}-sibling`), false);
  });

  test.it('treats a name that only starts with two dots as inside the root', () => {
    const root = path.resolve(os.tmpdir(), 'proj');
    assert.equal(files.isInside(root, path.join(root, '..cache', 'a.py')), true);
    assert.equal(files.normalizeRel(root, '..cache/a.py'), '..cache/a.py');
    assert.equal(files.normalizeRel(root, '...'), '...');
    assert.equal(files.isInside(root, path.join(root, '..', 'x')), false);
    assert.equal(files.normalizeRel(root, '../proj-other/a.py'), null);
  });
});

test.describe('decoding and line endings', () => {
  test.it('decodes UTF-8 exactly and keeps a BOM out of the text', () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('x = "é😀"\r\n', 'utf8')]);
    assert.deepEqual(files.decodeUtf8(bytes), { text: 'x = "é😀"\r\n', bom: true });
    assert.deepEqual(files.decodeUtf8(Buffer.from('plain')), { text: 'plain', bom: false });
  });

  test.it('refuses bytes that are not valid UTF-8 (latin-1, UTF-16, encoded surrogates)', () => {
    for (const bytes of [Buffer.from([0x63, 0x61, 0x66, 0xe9]), Buffer.from([0xff, 0xfe, 0x61, 0x00]), Buffer.from([0xed, 0xa0, 0x80])]) {
      assert.throws(() => files.decodeUtf8(bytes), (e) => e.code === 'NOT_UTF8');
    }
  });

  test.it('accepts Python coding declarations only when they cannot change the text', () => {
    const check = (src, bom = false) => files.pythonEncodingProblem(Buffer.from(src, 'utf8'), src, bom);
    assert.equal(check('# -*- coding: utf-8 -*-\nx = "é"\n'), null);
    assert.equal(check('# coding=latin-1\nx = "abc"\n'), null);
    assert.match(check('# coding: latin-1\nx = "é"\n'), /latin-1/);
    assert.match(check('#!/usr/bin/env python\n# vim: set fileencoding=cp1252 :\nx = "é"\n'), /cp1252/);
    assert.match(check('# coding: utf-16\nx = 1\n'), /utf-16/);
    assert.match(check('# coding: latin-1\nx = 1\n', true), /byte order mark/);
    assert.equal(check('x = 1\ny = 2\n# coding: latin-1\nz = "é"\n'), null);
  });

  // Every expectation below was checked against CPython 3.12.15 (compile() of the same bytes).
  test.it("reads a declaration only where CPython does: line 1, or line 2 after a blank or comment line", () => {
    const check = (src, bom = false) => files.pythonEncodingProblem(Buffer.from(src, 'utf8'), src, bom);
    assert.equal(check('x = 1\n# coding: latin-1\ns = "é"\n'), null, 'line 2 after code is ignored');
    assert.match(check('\n# coding: latin-1\ns = "é"\n'), /latin-1/);
    assert.match(check(' \t\n# coding: latin-1\ns = "é"\n'), /latin-1/);
    assert.match(check('\f\n# coding: latin-1\ns = "é"\n'), /latin-1/);
    assert.match(check('#c\r# coding: latin-1\rs = "é"\r'), /latin-1/, 'a lone CR ends a line');
    assert.equal(check('x = 1\r# coding: latin-1\rs = "é"\r'), null);
    assert.equal(check('#a\n#b\n# coding: latin-1\ns = "é"\n'), null, 'line 3 never counts');
    assert.equal(check('s = "é"  # coding: latin-1\n'), null, 'the comment must be alone on its line');
    assert.equal(check('# CODING: latin-1\ns = "é"\n'), null, '"coding" is case-sensitive');
    assert.match(check('   # vim: set fileencoding=latin-1 :\ns = "é"\n'), /latin-1/);
    assert.match(check('# xcoding: latin-1\ns = "é"\n'), /latin-1/);
    assert.match(check('# coding: !! coding=latin-1\ns = "é"\n'), /latin-1/, 'the first "coding" with a name wins');
    assert.match(check('# note  coding: latin-1\ns = "é"\n'), /latin-1/, 'U+2028 is not a line break for Python');
    assert.equal(files.pythonCodingCookie('# -*- coding: utf-8 -*-\n'), 'utf-8');
    assert.equal(files.pythonCodingCookie('import os\n# coding: latin-1\n'), null);
  });

  test.it('with a BOM, accepts only names CPython normalises to utf-8 (it refuses to run the others)', () => {
    const check = (src) => files.pythonEncodingProblem(Buffer.from(src, 'utf8'), src, true);
    for (const name of ['utf-8', 'UTF-8', 'utf_8', 'utf-8-sig', 'utf-8-anything']) assert.equal(check(`# coding: ${name}\ns = "é"\n`), null, name);
    for (const name of ['utf8', 'latin-1', 'cp1252']) assert.match(check(`# coding: ${name}\ns = "é"\n`), /refuses to run/, name);
    assert.equal(check('x = 1\n# coding: latin-1\ns = "é"\n'), null, 'an ignored declaration is no conflict');
    assert.equal(files.pythonNormalName('UTF_8-whatever'), 'utf-8');
    assert.equal(files.pythonNormalName('ISO-LATIN-1-foo'), 'iso-8859-1');
    assert.equal(files.pythonNormalName('utf-8xxxxxxxxx'), 'utf-8xxxxxxxxx', 'only the first 12 characters are compared');
  });

  test.it('without a BOM, accepts every UTF-8 name Python knows, and other encodings only on pure-ASCII files that keep ASCII', () => {
    const check = (src) => files.pythonEncodingProblem(Buffer.from(src, 'utf8'), src, false);
    for (const name of ['utf8', 'u8', 'UTF', 'cp65001', 'utf_8_sig', 'utf8_ucs4']) assert.equal(check(`# coding: ${name}\ns = "é"\n`), null, name);
    assert.match(check('# coding: utf8-sig\ns = "é"\n'), /utf8-sig/, 'Python does not know utf8-sig');
    assert.match(check('# coding: utf-8xxxxxxxxx\ns = "é"\n'), /utf-8xxxxxxxxx/);
    const ascii = 's = "a+AGE-~{b"\n';
    for (const name of ['latin-1', 'Latin_1', 'latin-1-whatever', 'iso-8859-15', 'cp1252', 'windows-1252', 'US-ASCII', 'Shift-JIS', 'sjis',
      'gbk', 'euc-jp', 'mac-roman', 'macintosh', 'koi8_r', 'big5', 'ansi_x3.4_1968', 'iso_646.irv_1991']) {
      assert.equal(check(`# -*- coding: ${name} -*-\n${ascii}`), null, name);
    }
    for (const name of ['utf-7', 'hz', 'iso2022_jp', 'unicode_escape', 'raw_unicode_escape', 'cp037', 'cp864', 'shift_jis_2004', 'utf-16',
      'utf_32', 'mbcs', 'oem', 'idna', 'mac.roman', 'csHPRoman8', 'nosuchcodec']) {
      assert.match(check(`# coding: ${name}\n${ascii}`), /declares/, name);
    }
    assert.match(check('# coding: latin-1\ns = "é"\n'), /latin-1/, 'non-ASCII bytes decode differently in latin-1');
    assert.equal(files.pythonCodecModule('ISO-8859-1'), 'latin_1');
    assert.equal(files.pythonCodecModule('Shift_JIS'), 'shift_jis');
    assert.equal(files.pythonCodecModule('utf-7'), null);
  });

  test.it('detects the line ending: the more common one, the first on a tie, LF by default', () => {
    assert.equal(files.detectNewline('a\nb\n'), '\n');
    assert.equal(files.detectNewline('a\r\nb\r\n'), '\r\n');
    assert.equal(files.detectNewline('a\r\nb\r\nc\n'), '\r\n');
    assert.equal(files.detectNewline('a\nb\r\n'), '\n');
    assert.equal(files.detectNewline('a\r\nb\n'), '\r\n');
    assert.equal(files.detectNewline('no breaks'), '\n');
  });

  test.it('measures average line length in characters, a final newline not starting a line', () => {
    assert.equal(files.averageLineLength(''), 0);
    assert.equal(files.averageLineLength('abcd\nef\n'), 3);
    assert.equal(files.averageLineLength('😀😀\r\nab'), 2);
  });

  test.it('treats only JS and TS with average lines over 500 characters as minified', () => {
    const long = `${'x'.repeat(600)}\n${'y'.repeat(600)}\n`;
    assert.equal(files.looksMinified('a.js', long), true);
    assert.equal(files.looksMinified('a.ts', long), true);
    assert.equal(files.looksMinified('prompts.py', long), false);
    assert.equal(files.looksMinified('a.js', 'const a = 1;\n'.repeat(50)), false);
  });
});

test.describe('readSourceFile', () => {
  test.it('returns the exact bytes, text, sha256, newline and BOM flag', async (t) => {
    const root = tempDir(t);
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('p = "中文 😀"\r\nq = 1\r\n')]);
    writeTree(root, { 'pkg/a.py': bytes });
    const r = await files.readSourceFile(root, 'pkg/a.py');
    assert.equal(r.path, 'pkg/a.py');
    assert.ok(r.bytes.equals(bytes));
    assert.equal(r.text, 'p = "中文 😀"\r\nq = 1\r\n');
    assert.equal(r.sha256, sha256(bytes));
    assert.equal(r.newline, '\r\n');
    assert.equal(r.bom, true);
    assert.equal(r.size, bytes.length);
  });

  test.it('refuses paths outside the root, folders, missing files and files over the limit', async (t) => {
    const root = tempDir(t);
    writeTree(root, { 'big.js': 'x'.repeat(2000), 'dir/a.js': '1' });
    const code = async (rel, opts) => {
      try { await files.readSourceFile(root, rel, opts); return 'ok'; } catch (e) { return e.code; }
    };
    assert.equal(await code('../outside.py'), 'OUTSIDE');
    assert.equal(await code('dir'), 'NOT_FILE');
    assert.equal(await code('nope.py'), 'NOT_FOUND');
    assert.equal(await code('big.js', { maxBytes: 1000 }), 'TOO_LARGE');
    assert.equal(await code('big.js'), 'ok');
  });

  test.it('refuses a link that leads outside the project', async (t) => {
    const root = tempDir(t);
    const outside = tempDir(t, 'rc-outside-');
    writeTree(outside, { 'secret.py': 'x = 1\n' });
    try {
      fs.symlinkSync(path.join(outside, 'secret.py'), path.join(root, 'link.py'), 'file');
    } catch {
      t.skip('this account cannot create symbolic links');
      return;
    }
    await assert.rejects(files.readSourceFile(root, 'link.py'), (e) => e.code === 'OUTSIDE');
  });

  test.it('refuses a file reached through a linked folder (junction) that leads outside', async (t) => {
    const root = tempDir(t);
    const outside = tempDir(t, 'rc-outside-');
    writeTree(root, { 'app.py': 'x = 1\n' });
    writeTree(outside, { 'secret.py': 'import anthropic\n', 'prompt.md': 'secret prompt' });
    try {
      fs.symlinkSync(outside, path.join(root, 'linked'), 'junction');
    } catch {
      t.skip('this account cannot create links');
      return;
    }
    await assert.rejects(files.readSourceFile(root, 'linked/secret.py'), (e) => e.code === 'OUTSIDE');
    const opened = await files.openProject(root);
    assert.deepEqual(opened.project.list(), ['app.py'], 'the walk does not follow the link');
    assert.throws(() => opened.project.read('linked/prompt.md'), (e) => e.code === 'OUTSIDE');
    assert.equal(opened.project.exists('linked/prompt.md'), false);
  });
});

test.describe('listing', () => {
  test.it('walks a plain folder: source files only, skipped folders left out, sorted', async (t) => {
    const root = tempDir(t);
    writeTree(root, {
      'b.py': '', 'a.ts': '', 'notes.md': '', '.eslintrc.js': '', 'src/c.tsx': '',
      'node_modules/x/index.js': '', 'dist/app.js': '', 'src/__pycache__/c.pyi': '', '.venv/lib/x.py': '', 'vendor/v.js': '',
    });
    const listing = await files.listFiles(root);
    assert.equal(listing.source, 'walk');
    assert.deepEqual(listing.files, ['.eslintrc.js', 'a.ts', 'b.py', 'src/c.tsx']);
    assert.ok(listing.all.includes('notes.md'));
    assert.ok(!listing.all.some((p) => p.startsWith('node_modules/')));
  });

  test.it('uses git ls-files in a work tree: tracked and untracked, ignored left out, skips still apply', { skip: !HAS_GIT }, async (t) => {
    const root = tempDir(t);
    writeTree(root, {
      '.gitignore': 'ignored.py\nsecret/\n', 'tracked.py': 'x = 1\n', 'untracked.js': '', 'ignored.py': '', 'secret/s.py': '',
      'dist/committed.js': '', 'nested/inner.ts': '',
    });
    git(root, 'init', '-q');
    git(root, 'add', 'tracked.py', 'dist/committed.js');
    git(path.join(root, 'nested'), 'init', '-q');
    const before = snapshot(path.join(root, '.git'));
    const listing = await files.listFiles(root);
    assert.equal(listing.source, 'git');
    assert.deepEqual(listing.files, ['nested/inner.ts', 'tracked.py', 'untracked.js']);
    assert.deepEqual(snapshot(path.join(root, '.git')), before, 'git ls-files changed nothing in .git');
  });

  test.it('falls back to a walk when the folder is inside a work tree but entirely ignored', { skip: !HAS_GIT }, async (t) => {
    const repo = tempDir(t);
    writeTree(repo, { '.gitignore': 'scratch/\n', 'scratch/a.py': 'import anthropic\n' });
    git(repo, 'init', '-q');
    const listing = await files.listFiles(path.join(repo, 'scratch'));
    assert.equal(listing.source, 'walk');
    assert.deepEqual(listing.files, ['a.py']);
  });

  test.it('reads a reparse point that is not a link (OneDrive file) and skips real links and junctions', async () => {
    // Windows lists every reparse point as a link; lstat tells real links apart. A fake file system
    // stands in for OneDrive, which a test cannot create.
    const root = path.resolve(os.tmpdir(), 'rc-fake-root');
    const dirent = (name, type) => ({
      name, isFile: () => type === 'file', isDirectory: () => type === 'dir', isSymbolicLink: () => type === 'reparse',
    });
    const tree = {
      '': [dirent('cloud.py', 'reparse'), dirent('cloud-dir', 'reparse'), dirent('link.py', 'reparse'), dirent('junction', 'reparse'), dirent('plain.py', 'file')],
      'cloud-dir': [dirent('inner.ts', 'file')],
    };
    const real = { 'cloud.py': 'file', 'cloud-dir': 'dir', 'link.py': 'link', junction: 'link' };
    const fakeFs = {
      readdir: async (dir) => {
        const rel = files.toPosix(path.relative(root, dir));
        if (!tree[rel]) throw Object.assign(new Error('no such folder'), { code: 'ENOENT' });
        return tree[rel];
      },
      lstat: async (abs) => {
        const kind = real[files.toPosix(path.relative(root, abs))];
        return { isSymbolicLink: () => kind === 'link', isDirectory: () => kind === 'dir', isFile: () => kind === 'file' };
      },
    };
    assert.deepEqual((await files.walkFiles(root, undefined, fakeFs)).sort(), ['cloud-dir/inner.ts', 'cloud.py', 'plain.py']);
  });

  test.it('runs git only from an absolute PATH folder outside the project, never a planted git', (t) => {
    const root = tempDir(t);
    const outside = tempDir(t, 'rc-gitbin-');
    const name = process.platform === 'win32' ? 'git.exe' : 'git';
    writeTree(root, { [`tools/${name}`]: 'not a real git' });
    writeTree(outside, { [`bin/${name}`]: 'not a real git either' });
    for (const f of [path.join(root, 'tools', name), path.join(outside, 'bin', name)]) fs.chmodSync(f, 0o755);
    const envOf = (...dirs) => ({ Path: dirs.join(path.delimiter) });
    assert.equal(files.findGitProgram(envOf('.', 'tools', path.join(root, 'tools'), path.join(outside, 'bin')), root), path.join(outside, 'bin', name));
    assert.equal(files.findGitProgram(envOf(path.join(root, 'tools')), root), null, 'a git inside the project is never used');
    assert.equal(files.findGitProgram(envOf('.'), root), null, 'a relative PATH entry is never used');
    assert.equal(files.findGitProgram(envOf(`"${path.join(outside, 'bin')}"`), root), path.join(outside, 'bin', name), 'a quoted PATH entry');
    assert.equal(files.findGitProgram({}, root), null);
  });

  test.it('falls back to a walk when git cannot be found', async (t) => {
    const root = tempDir(t);
    writeTree(root, { 'a.py': '', 'node_modules/x.js': '' });
    if (HAS_GIT) git(root, 'init', '-q');
    const listing = await files.listFiles(root, { env: { PATH: '' } });
    assert.equal(listing.source, 'walk');
    assert.deepEqual(listing.files, ['a.py']);
  });

  test.it('lists in the same order whatever order the files were created in', async (t) => {
    const a = tempDir(t);
    const b = tempDir(t);
    const names = ['z.py', 'a.py', 'm/b.js', 'B.ts', 'é.py'];
    writeTree(a, Object.fromEntries(names.map((n) => [n, ''])));
    writeTree(b, Object.fromEntries([...names].reverse().map((n) => [n, ''])));
    assert.deepEqual((await files.listFiles(a)).files, (await files.listFiles(b)).files);
  });
});

test.describe('AI-candidate prefilter', () => {
  const strong = (text, lang) => files.buildPrefilter().isStrong(text, lang);
  const cand = (text, lang) => files.isAiCandidate(text, lang);

  test.it('sees imports of catalog packages as strong signals', () => {
    for (const src of ['import anthropic\n', 'from openai import OpenAI\n', 'import os, openai\n', 'from google import genai\n',
      'from google import (\n  auth,\n  genai,\n)\n', 'import google.generativeai as genai\n', 'from langchain_core.prompts import ChatPromptTemplate\n',
      'from llama_index.core import PromptTemplate\n', 'from crewai import Agent\n', 'import dspy\n']) {
      assert.equal(strong(src, 'python'), true, src);
    }
    for (const src of ["import OpenAI from 'openai';", 'const A = require("@anthropic-ai/sdk");', "import { generateText } from 'ai';",
      "import { ChatPromptTemplate } from '@langchain/core/prompts';", "import { Agent } from '@mastra/core/agent';",
      "const m = await import('@google/genai');", "export * from 'llamaindex';"]) {
      assert.equal(strong(src, 'javascript'), true, src);
    }
  });

  test.it('does not mistake look-alike packages for catalog ones', () => {
    assert.equal(strong('import openai_helpers\nimport aiohttp\n', 'python'), false);
    assert.equal(strong("import x from 'openai-helpers';\nimport y from 'aimodule';\n", 'javascript'), false);
    assert.equal(strong("import x from 'openai-helpers';", 'typescript'), false, 'regression: no backreference across patterns');
  });

  test.it('sees AI hosts and API paths as strong, even with the host in a variable', () => {
    assert.equal(strong('requests.post("https://api.anthropic.com/v1/messages", json=body)\n', 'python'), true);
    assert.equal(strong('fetch(`${BASE}/v1/chat/completions`, opts)', 'javascript'), true);
    assert.equal(strong('url = f"{base}/models/gemini:generateContent"\n', 'python'), true);
  });

  test.it("treats an app's own /api/chat route as a weak signal only", () => {
    assert.equal(cand("await fetch('/api/chat', { method: 'POST' })", 'javascript'), true);
    assert.equal(strong("await fetch('/api/chat', { method: 'POST' })", 'javascript'), false);
  });

  test.it('is deliberately broad: chains, keywords, roles and event types make a file a candidate', () => {
    for (const src of ['client.messages.create(model=m)\n', 'agent = make(system_prompt="Be nice")\n', 'msgs = [{"role": "system", "content": s}]\n',
      'ws.send(json.dumps({"type": "session.update"}))\n', 'tpl = ChatPromptTemplate.from_messages(x)\n', 'client.chat\n  .completions\n  .create(x)\n',
      'from agents import Agent\n']) {
      assert.equal(cand(src, 'python'), true, src);
    }
    assert.equal(strong('from agents import Agent\n', 'python'), false, 'a shared module name is only a weak signal');
    assert.equal(cand('const r = await client?.chat?.completions?.create(x)', 'javascript'), true);
    assert.equal(cand('new Agent({ instructions: "x" })', 'javascript'), true);
  });

  test.it('isAiFile: strong and SPEC-level signals count; a generic import or an app route alone does not', () => {
    const pf = files.buildPrefilter();
    for (const [src, lang] of [['import anthropic\n', 'python'], ['client.chat.completions.create(x)\n', 'python'],
      ['msgs = [{"role": "system", "content": s}]\n', 'python'], ["ws.send(JSON.stringify({ type: 'session.update' }))", 'javascript'],
      ["openai.respond({ instructions: 'Be brief.' })", 'javascript'], ["const p = ChatPromptTemplate.fromMessages(x);", 'typescript']]) {
      assert.equal(pf.isAiFile(src, lang), true, src);
    }
    for (const [src, lang] of [['import boto3\n', 'python'], ['from agents import Agent\n', 'python'], ["await fetch('/api/chat')", 'javascript']]) {
      assert.equal(pf.isAiFile(src, lang), false, src);
      assert.equal(pf.isCandidate(src, lang), true, `${src} is still read by the analyzers`);
    }
  });

  test.it('leaves ordinary code alone', () => {
    assert.equal(cand('def add(a, b):\n    return a + b\n', 'python'), false);
    assert.equal(cand('export const sum = (a, b) => a + b;\n', 'typescript'), false);
  });

  test.it('explains its decision', () => {
    const reasons = files.buildPrefilter().reasons('import anthropic\nclient.messages.create()\n', 'python');
    assert.ok(reasons.includes('import anthropic'));
    assert.ok(reasons.includes('.messages.create'));
  });

  test.it('is built from the catalog it is given', () => {
    const tiny = { python: [{ id: 'x.y', packages: ['acme_ai'], match: { methodChain: ['ask', 'now'] }, slots: [] }], javascript: [] };
    const pf = files.buildPrefilter(tiny);
    assert.equal(pf.isStrong('import acme_ai\n', 'python'), true);
    assert.equal(pf.isCandidate('x.ask.now()', 'python'), true);
    assert.equal(pf.isCandidate('import anthropic\n', 'python'), false);
  });

  test.it('finds the line of an import (CRLF too)', () => {
    assert.equal(files.findImportLine('"""doc"""\r\nimport os\r\nimport dspy\r\n', 'dspy', 'python'), 3);
    assert.equal(files.findImportLine('// x\nimport { Genkit } from "genkit";\n', 'genkit', 'javascript'), 2);
    assert.equal(files.findImportLine('x = 1\n', 'dspy', 'python'), 0);
  });
});

test.describe('openProject and the project object', () => {
  test.it('reads every source file once and exposes the SPEC 4.4 project', async (t) => {
    const root = tempDir(t);
    writeTree(root, {
      'app/llm.py': 'import anthropic\nSYSTEM = open("prompts/sys.md").read()\n',
      'app/util.py': 'def add(a, b):\n    return a + b\n',
      'web/chat.ts': "import OpenAI from 'openai';\n",
      'prompts/sys.md': '\ufeffBe brief.\r\n',
      'web/bundle.js': `import OpenAI from 'openai';${'x'.repeat(3000)}\n`,
      'web/plain.min.js': 'var a=1;',
      'bad.js': Buffer.from([0x63, 0xe9, 0x0a]),
    });
    const opened = await files.openProject(root);
    const { project } = opened;
    assert.deepEqual(project.list(), ['app/llm.py', 'app/util.py', 'web/chat.ts']);
    assert.deepEqual(project.files.map((f) => [f.path, f.language, f.ai]), [
      ['app/llm.py', 'python', true], ['app/util.py', 'python', false], ['web/chat.ts', 'typescript', true],
    ]);
    assert.equal(project.files[0].sha256, sha256(fs.readFileSync(path.join(root, 'app/llm.py'))));
    assert.equal(project.isCandidate('app/llm.py'), true);
    assert.equal(project.isCandidate('app/util.py'), false);
    assert.equal(project.language('web/chat.ts'), 'typescript');
    assert.deepEqual(opened.skipped.map((s) => [s.path, s.reason, s.ai]), [['web/bundle.js', 'minified', true], ['web/plain.min.js', 'minified', false]]);
    assert.deepEqual(opened.readErrors.map((e) => e.path), ['bad.js']);
    assert.ok(opened.allPaths.includes('prompts/sys.md'));

    const md = project.read('prompts/sys.md');
    assert.equal(md.text, 'Be brief.\r\n');
    assert.equal(md.bom, true);
    assert.equal(md.newline, '\r\n');
    assert.equal(project.read('prompts\\sys.md').sha256, md.sha256);
    assert.equal(project.read('app/llm.py').text.startsWith('import anthropic'), true);
    assert.throws(() => project.read('../x.py'), (e) => e.code === 'OUTSIDE');
    assert.throws(() => project.read('missing.txt'), (e) => e.code === 'NOT_FOUND');
    assert.throws(() => project.read('bad.js'), (e) => e.code === 'NOT_UTF8');
    assert.equal(project.exists('prompts/sys.md'), true);
    assert.equal(project.exists('prompts/none.md'), false);
    assert.equal(project.exists('../outside'), false);
  });

  test.it('marks files[].ai so the second reader also reads files that build a prompt for a client passed in', async (t) => {
    const root = tempDir(t);
    writeTree(root, {
      'builds_prompt.js': "export function ask(openai, q) {\n  return openai.respond({ instructions: 'Be brief.', input: [{ role: 'user', content: q }] });\n}\n",
      'chain_only.py': 'def go(client, m):\n    return client.chat.completions.create(messages=m)\n',
      's3.py': 'import boto3\ns3 = boto3.client("s3")\n',
      'route.js': "fetch('/api/chat', { method: 'POST' });\n",
      'plain.py': 'x = 1\n',
    });
    const { project } = await files.openProject(root);
    assert.deepEqual(Object.fromEntries(project.files.map((f) => [f.path, f.ai])),
      { 'builds_prompt.js': true, 'chain_only.py': true, 'plain.py': false, 'route.js': false, 's3.py': false });
    assert.equal(project.isCandidate('s3.py'), true, 'the analyzers still read it');
    assert.equal(project.isCandidate('route.js'), true);
    assert.equal(project.isCandidate('plain.py'), false);
  });

  test.it('greps the scanned source files with a RegExp (even a global one) or a regex string', async (t) => {
    const root = tempDir(t);
    writeTree(root, { 'a.py': 'def call_llm(p):\n    pass\n', 'b.py': 'call_llm("x")\n', 'c.js': 'callLLM()' });
    const { project } = await files.openProject(root);
    const re = /call_llm\(/g;
    assert.deepEqual(project.grep(re), ['a.py', 'b.py']);
    assert.deepEqual(project.grep(re), ['a.py', 'b.py'], 'a global regex is not stateful across files or calls');
    assert.deepEqual(project.grep('\\bcallLLM\\('), ['c.js']);
    assert.deepEqual(project.grep('call_llm("'), ['b.py']);
    assert.deepEqual(project.grep('(unclosed'), []);
  });

  test.it('skips files over 2 MB, and says so when they look AI-related', async (t) => {
    const root = tempDir(t);
    writeTree(root, {
      'huge_ai.py': `import openai\n${'# filler line\n'.repeat(170000)}`,
      'huge_plain.py': `${'# filler line\n'.repeat(170000)}`,
    });
    const opened = await files.openProject(root);
    assert.deepEqual(opened.project.list(), []);
    assert.deepEqual(opened.skipped.map((s) => [s.path, s.reason, s.ai]), [['huge_ai.py', 'too-large', true], ['huge_plain.py', 'too-large', false]]);
  });

  test.it('refuses a Python file whose declared encoding would change its text', async (t) => {
    const root = tempDir(t);
    writeTree(root, { 'legacy.py': '# coding: latin-1\nimport anthropic\nS = "é"\n' });
    const opened = await files.openProject(root);
    assert.deepEqual(opened.project.list(), []);
    assert.match(opened.readErrors[0].message, /latin-1/);
  });

  test.it('reports progress and stops on abort', async (t) => {
    const root = tempDir(t);
    writeTree(root, { 'a.py': 'x = 1\n', 'b.py': 'y = 2\n' });
    const events = [];
    await files.openProject(root, { onProgress: (e) => events.push(e) });
    assert.deepEqual([...new Set(events.map((e) => e.phase))], ['listing', 'reading']);
    const last = events[events.length - 1];
    assert.deepEqual([last.phase, last.done, last.total], ['reading', 2, 2]);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(files.openProject(root, { signal: controller.signal }), { name: 'AbortError' });
  });

  test.it('rejects a folder that does not exist', async () => {
    await assert.rejects(files.openProject(path.join(os.tmpdir(), 'rc-does-not-exist-xyz')), /does not exist/);
  });
});

// ---------------------------------------------------------------------------------------------
// scanProject (src/core/index.js)

const literal = (file, start, end, value, extra = {}) => ({
  type: 'text', value, editable: true,
  source: { file, start, end, line: 1, column: 1, endLine: 1, endColumn: 1, literal: { lang: 'python', kind: 'string', prefix: '', quote: '"', contentStart: start + 1, contentEnd: end - 1, transforms: [], newline: '\n' } },
  ...extra,
});
const rawCall = (file, line, apiId, qualname, segments, extra = {}) => ({
  file, line, column: 5, endLine: line, api: { id: apiId }, enclosing: { kind: qualname ? 'function' : 'module', name: qualname.split('.').pop(), qualname },
  prompt: { parts: [{ slot: 'system', role: 'system', segments }] }, ...extra,
});

/** A project with AI files in both languages, for the scan tests. */
function sampleProject(t) {
  const root = tempDir(t, 'rc-scan-');
  writeTree(root, {
    'app/agent.py': 'import anthropic\n# calls\n',
    'app/util.py': 'def add(a, b):\n    return a + b\n',
    'web/index.ts': "import OpenAI from 'openai';\n",
  });
  return root;
}

test.describe('scanProject', () => {
  test.it('without the analyzers, lists every AI-candidate file as an issue instead of failing', async (t) => {
    const root = sampleProject(t);
    const inv = await core.scanProject(root, { analyzers: { python: null, javascript: null } });
    assert.equal(inv.version, 1);
    assert.equal(inv.calls.length, 0);
    assert.deepEqual(inv.issues.map((i) => [i.file, i.line, i.kind]), [['app/agent.py', 1, 'unsupported'], ['web/index.ts', 1, 'unsupported']]);
    assert.match(inv.issues[0].message, /Python reader is not installed/);
    assert.deepEqual(inv.stats, { files: 3, aiFiles: 2, calls: 0, complete: 0, partial: 0, unresolved: 0, verified: 0, mismatch: 0, unchecked: 0, issues: 2 });
  });

  test.it('merges calls: sorted, stable ids, names, sharedBy, status, safe segments', async (t) => {
    const root = sampleProject(t);
    const shared = literal('app/agent.py', 10, 30, 'You are kind.');
    const python = async () => ({
      calls: [
        rawCall('app/agent.py', 20, 'anthropic.messages.create', 'SupportAgent.reply', [shared, { type: 'dynamic', expr: 'f()', reason: 'built by a function call' }]),
        rawCall('app/agent.py', 9, 'anthropic.messages.create', 'SupportAgent.reply', [shared], { node: { parent: null }, verification: { state: 'verified' } }),
        rawCall('app/agent.py', 30, 'anthropic.messages.create', '', [{ type: 'image' }, { type: 'text', value: 'loose', editable: true, source: { file: 'app/agent.py', start: 1, end: 2 } }]),
        rawCall('app/agent.py', 40, 'anthropic.messages.create', 'extract_fields', [{ type: 'placeholder', expr: 'ticket["text"]', origin: 'param', source: {} }], { name: 'My own name' }),
      ],
      issues: [],
    });
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    const calls = inv.calls;
    assert.deepEqual(calls.map((c) => c.line), [9, 20, 30, 40]);
    assert.equal(calls[0].id, makeCallId('app/agent.py', 'SupportAgent.reply', 'anthropic.messages.create', 0));
    assert.equal(calls[1].id, makeCallId('app/agent.py', 'SupportAgent.reply', 'anthropic.messages.create', 1));
    assert.equal(calls[2].id, makeCallId('app/agent.py', '', 'anthropic.messages.create', 0));
    assert.deepEqual(calls.map((c) => c.name), ['Reply', 'Reply (2)', 'Agent', 'My own name']);
    assert.deepEqual(calls[0].prompt.parts[0].segments[0].sharedBy, [calls[1].id]);
    assert.deepEqual(calls[1].prompt.parts[0].segments[0].sharedBy, [calls[0].id]);
    assert.deepEqual(calls.map((c) => c.prompt.status), ['complete', 'partial', 'partial', 'complete']);
    assert.deepEqual(calls.map((c) => c.verification.state), ['verified', 'unchecked', 'unchecked', 'unchecked']);
    assert.equal(calls[0].node, undefined, 'analyzer internals never reach the inventory');
    assert.deepEqual(Object.keys(calls[0]), ['id', 'file', 'line', 'column', 'endLine', 'language', 'api', 'model', 'enclosing', 'name', 'prompt', 'verification']);
    assert.deepEqual(calls[0].api, { id: 'anthropic.messages.create', provider: 'anthropic', kind: 'sdk', label: 'Anthropic message' });
    const [bad, loose] = calls[2].prompt.parts[0].segments;
    assert.equal(bad.type, 'dynamic');
    assert.equal(loose.editable, false, 'text without literal info is never editable');
    assert.match(loose.readonlyReason, /did not record/);
    assert.equal(calls[3].prompt.parts[0].segments[0].label, 'ticket text');
    assert.doesNotThrow(() => structuredClone(inv));
  });

  test.it("completes a call's api from the catalog the scan used", async (t) => {
    const root = sampleProject(t);
    const custom = {
      version: 1,
      python: [{ id: 'acme.ask', provider: 'acme', kind: 'sdk', label: 'Acme question', packages: ['anthropic'], match: { methodChain: ['ask'] }, slots: [] }],
      javascript: [],
    };
    const python = async () => [rawCall('app/agent.py', 2, 'acme.ask', 'f', [literal('app/agent.py', 0, 2, 'a')])];
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null }, catalog: custom });
    assert.deepEqual(inv.calls[0].api, { id: 'acme.ask', provider: 'acme', kind: 'sdk', label: 'Acme question' });
  });

  test.it('drops an exact duplicate call, and turns a call without file, line or API into an issue', async (t) => {
    const root = sampleProject(t);
    const call = rawCall('app/agent.py', 3, 'anthropic.messages.create', 'f', [literal('app/agent.py', 0, 2, 'a')]);
    const python = async () => [call, structuredClone(call), { line: 2, api: { id: 'x' } }, { file: 'app/agent.py', api: { id: 'x' } }, null];
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    assert.equal(inv.calls.length, 1);
    const errors = inv.issues.filter((i) => i.kind === 'read-error');
    assert.equal(errors.length, 2);
    assert.ok(errors.every((i) => /returned a call without/.test(i.message)));
  });

  test.it('names module-level calls after the file, or the folder of an index file', async (t) => {
    const root = tempDir(t);
    writeTree(root, { 'support/index.js': "import OpenAI from 'openai';\n", 'summarize_ticket.py': 'import openai\n' });
    const call = (file) => rawCall(file, 1, 'openai.chat.completions.create', '', [literal(file, 0, 4, 'x')]);
    const inv = await core.scanProject(root, {
      analyzers: { python: async () => [call('summarize_ticket.py')], javascript: async () => [call('support/index.js')] },
    });
    assert.deepEqual(inv.calls.map((c) => c.name), ['Summarize ticket', 'Support']);
  });

  test.it('turns a crashing analyzer into read-error issues and keeps the other language', async (t) => {
    const root = sampleProject(t);
    const inv = await core.scanProject(root, {
      analyzers: {
        python: async () => { throw new Error('tree went wrong\nstack'); },
        javascript: async () => ({ calls: [rawCall('web/index.ts', 1, 'openai.chat.completions.create', 'main', [literal('web/index.ts', 0, 3, 'hi')])] }),
      },
    });
    assert.equal(inv.calls.length, 1);
    assert.deepEqual(inv.issues.map((i) => [i.file, i.kind]), [['app/agent.py', 'read-error']]);
    assert.match(inv.issues[0].message, /stopped with an error \(tree went wrong\)/);
  });

  test.it('validates, links, deduplicates and sorts issues', async (t) => {
    const root = sampleProject(t);
    const python = async () => ({
      calls: [{ ...rawCall('app/agent.py', 3, 'anthropic.messages.create', 'f', [literal('app/agent.py', 0, 2, 'a')]), id: 'tmp-1' }],
      issues: [
        { file: 'app/agent.py', line: 9, kind: 'possible-call', message: 'b' },
        { file: 'app/agent.py', line: 9, kind: 'possible-call', message: 'b' },
        { file: 'app/agent.py', line: 2, kind: 'made-up-kind', message: 'a' },
        { file: 'app/agent.py', line: 3, kind: 'unresolved-call', message: 'c', callId: 'tmp-1' },
      ],
    });
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    const mine = inv.issues.filter((i) => i.file === 'app/agent.py');
    assert.deepEqual(mine.map((i) => [i.line, i.kind]), [[2, 'unsupported'], [3, 'unresolved-call'], [9, 'possible-call']]);
    assert.equal(mine[1].callId, inv.calls[0].id);
  });

  test.it('gives the same inventory for the same files (SPEC 4.6)', async (t) => {
    const root = sampleProject(t);
    const python = async () => [
      rawCall('app/agent.py', 7, 'anthropic.messages.create', 'b', [literal('app/agent.py', 0, 3, 'x')]),
      rawCall('app/agent.py', 7, 'anthropic.messages.create', 'a', [literal('app/agent.py', 0, 3, 'x')]),
    ];
    const strip = ({ scannedAt, durationMs, ...rest }) => JSON.stringify(rest);
    const one = await core.scanProject(root, { analyzers: { python, javascript: null } });
    const two = await core.scanProject(root, { analyzers: { python: async () => (await python()).reverse(), javascript: null } });
    assert.equal(strip(one), strip(two));
  });

  test.it('reports progress in phase order, passing the analyzers\u2019 progress through', async (t) => {
    const root = sampleProject(t);
    const events = [];
    const python = async (project, catalog, opts) => {
      opts.onProgress({ done: 1, total: 1, file: 'app/agent.py' });
      return [];
    };
    await core.scanProject(root, { analyzers: { python, javascript: null }, onProgress: (e) => events.push(e) });
    const phases = events.map((e) => e.phase).filter((p, i, a) => p !== a[i - 1]);
    assert.deepEqual(phases, ['listing', 'reading', 'analyzing', 'done']);
    assert.ok(events.some((e) => e.phase === 'analyzing' && e.file === 'app/agent.py'));
  });

  test.it('stops with the abort reason, before or during analysis, never turning it into issues', async (t) => {
    const root = sampleProject(t);
    const early = new AbortController();
    early.abort();
    await assert.rejects(core.scanProject(root, { signal: early.signal }), { name: 'AbortError' });
    const mid = new AbortController();
    const python = async () => {
      mid.abort();
      throw new Error('interrupted');
    };
    await assert.rejects(core.scanProject(root, { signal: mid.signal, analyzers: { python, javascript: null } }), { name: 'AbortError' });
  });

  test.it('reports unreadable files, AI-looking minified files and unsupported frameworks', async (t) => {
    const root = tempDir(t);
    writeTree(root, {
      'bad.py': Buffer.from([0x69, 0x6d, 0xe9, 0x0a]),
      'web/bundle.js': `import OpenAI from 'openai';${'x'.repeat(3000)}\n`,
      'web/lib.js': `${'y'.repeat(3000)}\n`,
      'opt/tune.py': 'import os\nimport dspy\n',
      'opt/dup.py': 'import dspy\n',
    });
    const python = async () => ({ issues: [{ file: 'opt/dup.py', line: 1, kind: 'unsupported', message: 'DSPy is not read yet.' }] });
    const inv = await core.scanProject(root, { analyzers: { python, javascript: async () => [] } });
    assert.deepEqual(inv.issues.map((i) => [i.file, i.line, i.kind]), [
      ['bad.py', 1, 'read-error'], ['opt/dup.py', 1, 'unsupported'], ['opt/tune.py', 2, 'unsupported'], ['web/bundle.js', 1, 'unsupported'],
    ]);
    assert.match(inv.issues[2].message, /^DSPy:/);
    assert.match(inv.issues[3].message, /minified/);
  });

  test.it("reports CrewAI's YAML prompt files only in a project that uses CrewAI", async (t) => {
    const crew = tempDir(t);
    writeTree(crew, { 'src/crew/crew.py': 'from crewai import Agent\n', 'src/crew/config/agents.yaml': 'a: 1\n', 'src/crew/config/tasks.yaml': 't: 1\n' });
    const inv = await core.scanProject(crew, { analyzers: { python: async () => [], javascript: null } });
    assert.deepEqual(inv.issues.map((i) => [i.file, i.kind]), [['src/crew/config/agents.yaml', 'unsupported'], ['src/crew/config/tasks.yaml', 'unsupported']]);
    const other = tempDir(t);
    writeTree(other, { 'tool.py': 'import yaml\n', 'config/tasks.yaml': 't: 1\n' });
    const inv2 = await core.scanProject(other, { analyzers: { python: async () => [], javascript: null } });
    assert.deepEqual(inv2.issues, []);
  });

  test.it('counts stats from the calls, and marks files with calls (or wrapper chains) as AI files', async (t) => {
    const root = sampleProject(t);
    const python = async () => [
      rawCall('app/util.py', 1, 'anthropic.messages.create', 'add', [literal('app/util.py', 0, 2, 'a')], { via: [{ file: 'app/agent.py', line: 2, function: 'ask' }] }),
      rawCall('app/util.py', 2, 'anthropic.messages.create', 'add', [{ type: 'dynamic', expr: 'x', reason: 'built in a loop' }]),
    ];
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    assert.equal(inv.files.find((f) => f.path === 'app/util.py').ai, true);
    assert.deepEqual(inv.stats, { files: 3, aiFiles: 3, calls: 2, complete: 1, partial: 0, unresolved: 1, verified: 0, mismatch: 0, unchecked: 2, issues: 1 });
    assert.deepEqual(inv.calls[0].via, [{ file: 'app/agent.py', line: 2, function: 'ask' }]);
  });

  test.it('a call with no prompt part gets no read-failure issue from core; the analyzer\'s own issue is kept', async (t) => {
    // fix-core: a call with no parts passes none of its prompt arguments (anything the analyzers
    // cannot read is a dynamic part), so core no longer claims a read failure for it
    const root = sampleProject(t);
    const python = async () => ({
      calls: [
        { ...rawCall('app/agent.py', 4, 'anthropic.messages.batches.create', 'f', []), prompt: { parts: [] } },
        { ...rawCall('app/agent.py', 6, 'anthropic.messages.create', 'f', []), prompt: { parts: [] } },
      ],
      issues: [{ file: 'app/agent.py', line: 6, kind: 'unresolved-call', message: 'the analyzer said why' }],
    });
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    const unresolved = inv.issues.filter((i) => i.kind === 'unresolved-call');
    assert.deepEqual(unresolved.map((i) => [i.line, i.message]), [[6, 'the analyzer said why']]);
    assert.equal(inv.calls[0].prompt.status, 'unresolved');
  });

  test.it('marks a file as an AI file when the analyzer saw a call it could not read there', async (t) => {
    const root = sampleProject(t);
    const python = async () => ({ issues: [{ file: 'app/util.py', line: 2, kind: 'possible-call', message: 'call_llm(x)' }] });
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    assert.equal(inv.files.find((f) => f.path === 'app/util.py').ai, true);
  });

  test.it('applies a second-reader result with mergeVerification', async (t) => {
    const root = sampleProject(t);
    const python = async () => [rawCall('app/agent.py', 1, 'anthropic.messages.create', 'f', [literal('app/agent.py', 0, 2, 'a')])];
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null } });
    inv.issues.push({ file: 'app/agent.py', line: 5, kind: 'reader-missed', message: 'old' });
    core.mergeVerification(inv, {
      calls: [{ id: inv.calls[0].id, verification: { state: 'mismatch', diff: {} } }],
      issues: [{ file: 'app/agent.py', line: 8, kind: 'reader-missed', message: 'new' }],
      files: [{ file: 'app/agent.py', state: 'checked' }],
    });
    assert.equal(inv.calls[0].verification.state, 'mismatch');
    assert.deepEqual(inv.issues.filter((i) => i.kind === 'reader-missed').map((i) => i.message), ['new']);
    assert.equal(inv.stats.mismatch, 1);
    assert.equal(inv.stats.unchecked, 0);
  });

  test.it('runs the second reader when asked (verify option), merging its result', { skip: !fs.existsSync(path.join(__dirname, '..', '..', 'src', 'core', 'verify.js')) }, async (t) => {
    const root = sampleProject(t);
    const python = async () => [rawCall('app/agent.py', 1, 'anthropic.messages.create', 'f', [literal('app/agent.py', 0, 2, 'a')])];
    const noKey = await core.scanProject(root, { analyzers: { python, javascript: null }, verify: true });
    assert.equal(noKey.calls[0].verification.state, 'unchecked');
    const refusing = {
      beta: {
        messages: {
          stream: () => ({
            finalMessage: async () => ({
              id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: 'refusal', stop_sequence: null,
              stop_details: { type: 'refusal', category: 'cyber', explanation: 'Declined.' }, usage: { input_tokens: 1, output_tokens: 1 },
            }),
          }),
        },
      },
    };
    const events = [];
    const inv = await core.scanProject(root, { analyzers: { python, javascript: null }, verify: { client: refusing }, onProgress: (e) => events.push(e.phase) });
    assert.equal(inv.calls[0].verification.state, 'error');
    assert.equal(inv.stats.unchecked, 1, 'an error counts as unchecked');
    assert.ok(events.includes('verifying'));
    assert.equal(events[events.length - 1], 'done');
  });

  test.it('re-exports applyEdits and verifyInventory only when their modules exist', () => {
    for (const name of ['applyEdits', 'verifyInventory']) {
      const mod = path.join(__dirname, '..', '..', 'src', 'core', name === 'applyEdits' ? 'edit.js' : 'verify.js');
      assert.equal(typeof core[name], fs.existsSync(mod) ? 'function' : 'undefined', name);
    }
  });

  test.it('never writes into the scanned folder', async (t) => {
    const root = sampleProject(t);
    if (HAS_GIT) git(root, 'init', '-q');
    const before = snapshot(root);
    await core.scanProject(root, { analyzers: { python: async () => [], javascript: async () => [] } });
    await core.scanProject(root);
    assert.deepEqual(snapshot(root), before);
  });
});

// ---------------------------------------------------------------------------------------------
// The CLI (src/cli/scan.js)

/** Collects writes like a stream. */
function sink() {
  const chunks = [];
  return { write: (s) => { chunks.push(String(s)); return true; }, text: () => chunks.join(''), isTTY: false };
}

test.describe('cli/scan.js', () => {
  test.it('parses its arguments', () => {
    assert.deepEqual(cli.parseArgs(['proj', '--json']), { json: true, verify: false, help: false, root: 'proj' });
    assert.equal(cli.parseArgs(['proj', '--out', 'x.json']).out, 'x.json');
    assert.equal(cli.parseArgs(['proj', '--out=x.json', '--verify']).verify, true);
    assert.match(cli.parseArgs([]).error, /Give the folder/);
    assert.match(cli.parseArgs(['a', 'b']).error, /one folder/);
    assert.match(cli.parseArgs(['a', '--out']).error, /needs a path/);
    assert.match(cli.parseArgs(['a', '--fast']).error, /Unknown option/);
    assert.equal(cli.parseArgs(['--help']).help, true);
    assert.equal(cli.parseArgs(['a', '--cache-dir', 'c']).cacheDir, 'c');
    assert.equal(cli.parseArgs(['a', '--cache-dir=d']).cacheDir, 'd');
  });

  test.it("keeps --verify's cache in the app's data folder, like the app", () => {
    const dir = cli.appDataDir({ APPDATA: 'X:\\Users\\me\\AppData\\Roaming', XDG_CONFIG_HOME: '/home/me/.config' });
    if (process.platform === 'win32') assert.equal(dir, 'X:\\Users\\me\\AppData\\Roaming');
    else if (process.platform === 'darwin') assert.match(dir, /Library[\\/]Application Support$/);
    else assert.equal(dir, '/home/me/.config');
  });

  test.it('prints one block per call (status, file:line, api, name, prompt indented), then the issues', () => {
    const inventory = {
      root: 'C:\\proj', durationMs: 1234,
      stats: { files: 4, aiFiles: 2, calls: 1, complete: 0, partial: 1, unresolved: 0, verified: 0, mismatch: 0, unchecked: 1, issues: 1 },
      calls: [{
        file: 'support/extract.py', line: 12, api: { id: 'anthropic.messages.create' }, name: 'Extract fields',
        verification: { state: 'unchecked' }, via: [{ file: 'support/llm.py', line: 3, function: 'ask' }],
        prompt: { status: 'partial', parts: [
          { role: 'system', slot: 'system', segments: [{ type: 'text', value: 'Line one\r\nLine two' }] },
          { role: 'user', slot: 'messages[0].content', segments: [{ type: 'dynamic', reason: 'built by a function call', expr: 'f()' }] },
        ] },
      }],
      issues: [{ file: 'old.py', line: 30, kind: 'possible-call', message: 'Looks like a prompt.' }],
    };
    const out = cli.formatSummary(inventory);
    assert.match(out, /^Recall scan of C:\\proj\n4 source files read in 1\.2 s \(2 use AI\): 1 prompt \(0 complete, 1 partly built at runtime, 0 unresolved\), 1 issue\.\n/);
    assert.ok(out.includes([
      '[1] partial  support/extract.py:12  anthropic.messages.create  Extract fields',
      '    via ask (support/llm.py:3)',
      '    [system|system]',
      '    Line one\u240d',
      '    Line two',
      '    ---',
      '    [user|messages[0].content]',
      '    ⟦built by a function call: f()⟧',
    ].join('\n')));
    assert.ok(out.includes('Issues (1)\n  old.py:30  possible-call  Looks like a prompt.\n'));
    assert.match(cli.formatSummary({ ...inventory, calls: [], issues: [] }), /No prompts found\.\n\nNo issues\.\n$/);
  });

  test.it('prints the inventory with --json, writes --out outside the folder, and never into it', async (t) => {
    const root = sampleProject(t);
    const outside = tempDir(t, 'rc-out-');
    const before = snapshot(root);
    const stdout = sink();
    const stderr = sink();
    assert.equal(await cli.main([root, '--json', '--out', path.join(outside, 'sub', 'inv.json')], { stdout, stderr, env: {} }), 0);
    const printed = JSON.parse(stdout.text());
    assert.equal(printed.version, 1);
    assert.equal(printed.root, path.resolve(root));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outside, 'sub', 'inv.json'), 'utf8')), printed);
    const refused = sink();
    assert.equal(await cli.main([root, '--out', path.join(root, 'inv.json')], { stdout: sink(), stderr: refused, env: {} }), 2);
    assert.match(refused.text(), /inside the scanned folder/);
    const summary = sink();
    assert.equal(await cli.main([root], { stdout: summary, stderr: sink(), env: {} }), 0);
    assert.match(summary.text(), /^Recall scan of /);
    assert.deepEqual(snapshot(root), before, 'nothing was written into the scanned folder');
  });

  test.it('says so, and exits 1, when --out cannot be written', async (t) => {
    const root = sampleProject(t);
    const outside = tempDir(t, 'rc-out-');
    fs.mkdirSync(path.join(outside, 'a-folder'));
    const stdout = sink();
    const stderr = sink();
    assert.equal(await cli.main([root, '--out', path.join(outside, 'a-folder')], { stdout, stderr, env: {} }), 1);
    assert.match(stderr.text(), /Could not write the inventory to/);
    assert.equal(stdout.text(), '');
  });

  test.it('explains a missing folder, and --verify without a key leaves prompts unchecked', async (t) => {
    const stderr = sink();
    assert.equal(await cli.main([path.join(os.tmpdir(), 'rc-missing-folder-xyz')], { stdout: sink(), stderr, env: {} }), 2);
    assert.match(stderr.text(), /does not exist/);
    const root = sampleProject(t);
    const noKey = sink();
    assert.equal(await cli.main([root, '--verify', '--json'], { stdout: sink(), stderr: noKey, env: {} }), 0);
    assert.match(noKey.text(), /ANTHROPIC_API_KEY/);
  });

  test.it('treats a path through a link into the folder as inside it', (t) => {
    const root = tempDir(t);
    const other = tempDir(t, 'rc-link-');
    const link = path.join(other, 'to-root');
    try {
      fs.symlinkSync(root, link, 'junction');
    } catch {
      t.skip('this account cannot create links');
      return;
    }
    assert.equal(cli.landsInside(root, path.join(link, 'x', 'inv.json')), true);
    assert.equal(cli.landsInside(root, path.join(other, 'inv.json')), false);
  });

  test.it('shows control characters as symbols in the summary', () => {
    assert.equal(cli.visible('a\rb\u0000c\td\ne'), 'a\u240db\u2400c\td\ne');
  });
});

// ---------------------------------------------------------------------------------------------
// The corpus runner (test/run-corpus.js)

test.describe('test/run-corpus.js', () => {
  test.it('matches renders exactly, and \u27e6*: expr\u27e7 with any reason for that expression only', () => {
    assert.equal(corpus.matchRender('[system|system]\nHi', '[system|system]\nHi'), true);
    assert.equal(corpus.matchRender('[system|system]\nHi', '[system|system]\nHi '), false);
    const expected = '[user|prompt]\nA \u27e6*: f(x)\u27e7 and \u27e6*: y.z\u27e7 (1+1)?';
    assert.equal(corpus.matchRender(expected, '[user|prompt]\nA \u27e6built by a function call: f(x)\u27e7 and \u27e6built in a loop: y.z\u27e7 (1+1)?'), true);
    assert.equal(corpus.matchRender(expected, '[user|prompt]\nA \u27e6a reason: with a colon: f(x)\u27e7 and \u27e6r: y.z\u27e7 (1+1)?'), true);
    assert.equal(corpus.matchRender(expected, '[user|prompt]\nA \u27e6r: f(y)\u27e7 and \u27e6r: y.z\u27e7 (1+1)?'), false, 'the expression must match');
    assert.equal(corpus.matchRender(expected, '[user|prompt]\nA {{f(x)}} and \u27e6r: y.z\u27e7 (1+1)?'), false, 'a placeholder is not a dynamic piece');
    assert.equal(corpus.matchRender(expected, '[user|prompt]\nA \u27e6r: f(x)\u27e7 and \u27e6r: y.z\u27e7 (11)?'), false, 'regex characters in the text are literal');
    assert.equal(corpus.matchRender('\u27e6reason: x\u27e7', '\u27e6other: x\u27e7'), false, 'only * is a wildcard');
    assert.equal(corpus.maskReasons(expected, '[user|prompt]\nA \u27e6built by a function call: f(x)\u27e7 and \u27e6r: y.z\u27e7 (1+1)?'), expected);
  });

  test.it('finds single-file cases, <file>.expected.json, project folders, and reports broken ones', (t) => {
    const dir = tempDir(t, 'rc-corpus-find-');
    writeTree(dir, {
      'python/a.py': 'x = 1\n', 'python/a.expected.json': '{}',
      'js/b.ts': '', 'js/b.js': '', 'js/b.ts.expected.json': '{}', 'js/b.js.expected.json': '{}',
      'js/c.ts': '', 'js/c.tsx': '', 'js/c.expected.json': '{}',
      'js/d.expected.json': '{}',
      'js/orphan.mjs': '',
      'projects/p1/expected.json': '{}', 'projects/p1/src/x.py': '', 'projects/p1/src/x.expected.json': '{}',
      'adversarial/deep/p2/expected.json': '{}', 'adversarial/deep/p2/y.js': '',
    });
    const { cases, orphans } = corpus.findCases(dir);
    assert.deepEqual(cases.map((c) => [c.name, c.type, Boolean(c.error)]), [
      ['adversarial/deep/p2', 'project', false],
      ['js/b.js', 'file', false],
      ['js/b.ts', 'file', false],
      ['js/c', 'file', true],
      ['js/d', 'file', true],
      ['projects/p1', 'project', false],
      ['python/a.py', 'file', false],
    ]);
    assert.match(cases.find((c) => c.name === 'js/c').error, /several sources/);
    assert.match(cases.find((c) => c.name === 'js/d').error, /no source file/);
    assert.deepEqual(orphans, ['js/orphan.mjs'], 'files inside a project case belong to it');
  });

  test.it('keeps working with zero cases', async (t) => {
    const lines = [];
    assert.equal(await corpus.main([], { dir: tempDir(t, 'rc-corpus-empty-'), log: (l) => lines.push(l) }), 0);
    assert.deepEqual(lines, ['0 cases, 0 passed, 0 failed']);
    const missing = [];
    assert.equal(await corpus.main([], { dir: path.join(os.tmpdir(), 'rc-no-corpus-here-xyz'), log: (l) => missing.push(l) }), 0);
    assert.deepEqual(missing, ['0 cases, 0 passed, 0 failed']);
  });

  test.it('scans each case in a fresh copy, prints a readable failure, counts, and exits 1 on any failure', async (t) => {
    const dir = tempDir(t, 'rc-corpus-run-');
    writeTree(dir, {
      'python/plain.py': 'x = 1\n', 'python/plain.expected.json': '{ "calls": [], "issues": [] }',
      'python/wrong.py': 'y = 2\n',
      'python/wrong.expected.json': JSON.stringify({ calls: [{ line: 1, api: 'anthropic.messages.create', render: 'x' }], issues: [{ line: 3, kind: 'possible-call' }] }),
      'python/bad.py': '', 'python/bad.expected.json': '{ "calls": [ { "api": "x" } ] }',
      'python/nojson.py': '', 'python/nojson.expected.json': '{ calls: ',
    });
    const before = snapshot(dir);
    const lines = [];
    assert.equal(await corpus.main([], { dir, log: (l) => lines.push(l) }), 1);
    const text = lines.join('\n');
    assert.match(text, /^FAIL {2}python\/bad\.py\n {4}calls\[0\] needs a whole-number "line" and an "api" string$/m);
    assert.match(text, /^FAIL {2}python\/nojson\.py\n {4}nojson\.expected\.json is not valid JSON/m);
    assert.match(text, /^ok {4}python\/plain\.py$/m);
    assert.match(text, /^FAIL {2}python\/wrong\.py\n {4}missing call line 1 anthropic\.messages\.create\n {4}missing issue line 3 possible-call$/m);
    assert.equal(lines[lines.length - 1], '4 cases, 1 passed, 3 failed');
    assert.deepEqual(snapshot(dir), before, 'the corpus itself is never written');
    const filtered = [];
    assert.equal(await corpus.main(['plain'], { dir, log: (l) => filtered.push(l) }), 0);
    assert.deepEqual(filtered, ['ok    python/plain.py', '1 cases, 1 passed, 0 failed']);
  });

  test.it('pairs calls and issues one to one, and reports the extra ones', () => {
    const A = 'anthropic.messages.create';
    const O = 'openai.chat.completions.create';
    const act = (line, apiId, value = 'x') => ({
      file: 'a.py', line, api: { id: apiId },
      prompt: { status: 'complete', parts: [{ role: 'user', slot: 'prompt', segments: [{ type: 'text', value }] }] },
    });
    const problems = corpus.compareCalls([{ line: 1, api: A, status: 'complete', render: '[user|prompt]\nx' }, { line: 1, api: A }], [act(1, A), act(2, O)]);
    assert.deepEqual(problems, [
      `missing call line 1 ${A} (found instead: a.py:1 ${A})`,
      `unexpected call a.py:2 ${O} (complete):\n      [user|prompt]\n      x`,
    ]);
    assert.match(corpus.compareCalls([{ line: 1, api: 'made.up' }], [])[0], /no catalog entry has the id made\.up/);
    const differ = corpus.compareCalls([{ line: 1, api: A, status: 'partial', render: '[user|prompt]\ny\r' }], [act(1, A)]);
    assert.match(differ[0], /status is complete, expected partial/);
    assert.equal(differ[1], [
      `call a.py:1 ${A}: the prompt differs`,
      '        [user|prompt]',
      '      + x',
      '      - y\u240d',
      '      first difference at line 2, column 1: expected "y\\r", got "x"',
    ].join('\n'));
    const issues = corpus.compareIssues(
      [{ line: 3, kind: 'possible-call' }, { line: 3, kind: 'possible-call' }],
      [{ file: 'a.py', line: 3, kind: 'possible-call', message: 'm' }, { file: 'a.py', line: 9, kind: 'unsupported', message: 'n' }],
    );
    assert.deepEqual(issues, ['missing issue line 3 possible-call', 'unexpected issue a.py:9 unsupported: n']);
  });

  test.it('shows invisible differences (tabs, trailing spaces, control characters) in its line diff', () => {
    assert.deepEqual(corpus.lineDiff('a\nb \tc', 'a\nb\tc'), ['  a', '+ b\u2192c', '- b \u2192c']);
    assert.deepEqual(corpus.lineDiff('a\nb', 'a\nc'), ['  a', '+ c', '- b']);
    assert.deepEqual(corpus.lineDiff('end  ', 'end'), ['+ end', '- end\u00b7\u00b7']);
  });
});
