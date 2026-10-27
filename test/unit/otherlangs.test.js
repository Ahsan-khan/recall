'use strict';

// Files in languages the scanner doesn't read: AI use there becomes one 'unsupported' issue per
// file, so such a project never shows "No prompts found" without saying why.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { issueForText, markersOf, otherLanguageOf, otherLanguageIssues } = require('../../src/core/otherlangs');
const catalog = require('../../src/core/catalog');
const { scanProject } = require('../../src/core/index');

const markers = markersOf(catalog.cloneCatalog());
const issue = (rel, text) => issueForText(rel, text, otherLanguageOf(rel), markers);

test('other languages are named by extension; Python and JS are not among them', () => {
  assert.equal(otherLanguageOf('svc/main.go'), 'Go');
  assert.equal(otherLanguageOf('App/Bot.CS'), 'C#');
  assert.equal(otherLanguageOf('lab/explore.ipynb'), 'notebook');
  assert.equal(otherLanguageOf('web/Chat.vue'), 'Vue');
  for (const rel of ['a.py', 'b.ts', 'c.js', 'README.md', 'go.mod']) assert.equal(otherLanguageOf(rel), null, rel);
});

test('an SDK import or an AI API host gives one issue at the first line that shows it', () => {
  const go = issue('svc/main.go', 'package main\n\nimport (\n\t"context"\n\t"github.com/anthropics/anthropic-sdk-go"\n)\n');
  assert.deepEqual([go.line, go.kind], [5, 'unsupported']);
  assert.match(go.message, /^This Go file uses the Anthropic Go SDK, but Iris reads only Python and JavaScript\/TypeScript/);
  assert.equal(issue('Bot.cs', 'namespace Bot;\r\nusing System;\r\nusing OpenAI.Chat;\r\n').line, 3);
  assert.equal(issue('Ai.java', 'package a;\nimport com.anthropic.client.AnthropicClient;\n').line, 2);
  assert.equal(issue('App.swift', 'import SwiftUI\nlet u = URL(string: "https://api.openai.com/v1/chat/completions")\n').line, 2);
  assert.equal(issue('lib.rs', 'use std::io;\nuse async_openai::Client;\n').line, 2);
  assert.equal(issue('bot.rb', "require 'json'\nrequire 'openai'\n").line, 2);
  assert.equal(issue('ai.php', "<?php\nuse OpenAI;\n$c = OpenAI::client('k');\n").line, 2);
  assert.match(issue('x.kt', 'val url = "https://openrouter.ai/api/v1/chat/completions"\n').message, /names openrouter\.ai/);
  assert.match(issue('x.go', 'const path = "/v1beta/models/gemini:generateContent"\n').message, /names the AI API path :generateContent/);
});

test('code with no AI use, or AI words that are not imports, gives no issue', () => {
  assert.equal(issue('util.go', 'package util\n\nfunc Add(a, b int) int { return a + b }\n'), null);
  assert.equal(issue('Note.cs', '// We could use OpenAI later.\nclass Note {}\n'), null);
  assert.equal(issue('Chat.vue', '<script setup>\nconst messages = [];\n</script>\n'), null);
});

test('a notebook is read cell line by cell line, and a Vue file by its imports', () => {
  const nb = JSON.stringify({ cells: [
    { cell_type: 'markdown', source: ['# import openai is just a heading\n'] },
    { cell_type: 'code', source: ['import os\n', 'from anthropic import Anthropic\n', 'client = Anthropic()'] },
  ] }, null, 1);
  const hit = issue('lab/explore.ipynb', nb);
  assert.equal(nb.split('\n')[hit.line - 1].trim(), '"from anthropic import Anthropic\\n",');
  assert.match(hit.message, /^This notebook imports anthropic, but Iris doesn't read notebooks yet/);
  const vue = issue('web/Chat.vue', '<template><div/></template>\n<script setup lang="ts">\nimport OpenAI from \'openai\';\n</script>\n');
  assert.equal(vue.line, 3);
  assert.match(vue.message, /^This Vue file imports openai/);
});

test('a scan lists the issues, and only for files outside the skipped folders', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-otherlangs-'));
  try {
    fs.mkdirSync(path.join(root, 'svc'));
    fs.mkdirSync(path.join(root, 'vendor'));
    fs.writeFileSync(path.join(root, 'svc', 'main.go'), 'package main\n\nimport "github.com/openai/openai-go"\n');
    fs.writeFileSync(path.join(root, 'vendor', 'dep.go'), 'package dep\n\nimport "github.com/openai/openai-go"\n');
    fs.writeFileSync(path.join(root, 'svc', 'util.go'), 'package main\n');
    const inv = await scanProject(root);
    assert.deepEqual(inv.issues.map((i) => [i.file, i.line, i.kind]), [['svc/main.go', 3, 'unsupported']]);
    assert.equal(inv.calls.length, 0);
    const direct = await otherLanguageIssues(root, ['svc/main.go', 'svc/util.go', 'gone.go'], catalog.cloneCatalog());
    assert.deepEqual(direct.map((i) => i.file), ['svc/main.go']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
