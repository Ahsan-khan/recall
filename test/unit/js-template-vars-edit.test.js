'use strict';

// LangChain template text in JS/TS that has no brace yet still carries the template-vars step, so
// an edit that types a brace is written as {{ }} (what LangChain reads as one literal brace) instead
// of becoming a new template variable. Real scan and save, on temp copies only.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const core = require('../../src/core/index.js');
const { sha256, renderPrompt } = require('../../src/core/model.js');

/**
 * A temp project with one file, removed after the test.
 * @param {object} t
 * @param {string} name
 * @param {string} text
 * @returns {string}
 */
function project(t, name, text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-tvars-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, name), text);
  return root;
}

/**
 * Scans, edits the editable text segment whose value is `from` to `to`, and rescans.
 * @returns {Promise<{result: object, text: string, render: string}>}
 */
async function editText(root, name, from, to) {
  const inv = await core.scanProject(root);
  const seg = inv.calls.flatMap((c) => c.prompt.parts.flatMap((p) => p.segments)).find((s) => s.type === 'text' && s.value === from);
  assert.ok(seg, `a text segment ${JSON.stringify(from)}`);
  assert.equal(seg.editable, true);
  assert.ok(seg.source.literal.transforms.includes('template-vars'), 'template text records the template-vars step');
  const bytes = fs.readFileSync(path.join(root, name));
  const result = await core.applyEdits(root, name, [{ source: seg.source, newValue: to }], { expectedSha256: sha256(bytes) });
  const after = await core.scanProject(root);
  return { result, text: fs.readFileSync(path.join(root, name), 'utf8'), render: after.calls.map((c) => renderPrompt(c.prompt)).join('\n===\n') };
}

const HEAD = "import { ChatPromptTemplate } from '@langchain/core/prompts';\n";

test('a fromMessages text with no brace takes a typed brace as text', async (t) => {
  const root = project(t, 'p.ts', `${HEAD}export const p = ChatPromptTemplate.fromMessages([['ai', 'Label:'], ['human', '{q}']]);\n`);
  const { result, text, render } = await editText(root, 'p.ts', 'Label:', 'Label {x}:');
  assert.equal(result.ok, true, result.message);
  assert.match(text, /\['ai', 'Label \{\{x\}\}:'\]/);
  assert.equal(render, '[assistant|arg0[0].content]\nLabel {x}:\n---\n[user|arg0[1].content]\n{{q}}');
});

test('the head chunk of a template literal before a ${} keeps braces typed into it as text', async (t) => {
  const src = `${HEAD}const LANGUAGE = 'Spanish';\nexport const p = ChatPromptTemplate.fromTemplate(\`Answer in \${LANGUAGE}: {question}\`);\n`;
  const root = project(t, 'p.ts', src);
  const { result, text, render } = await editText(root, 'p.ts', 'Answer in ', 'Answer {in} ');
  assert.equal(result.ok, true, result.message);
  assert.match(text, /`Answer \{\{in\}\} \$\{LANGUAGE\}: \{question\}`/);
  assert.equal(render, '[user|arg0]\nAnswer {in} {{LANGUAGE}}: {{question}}');
});
