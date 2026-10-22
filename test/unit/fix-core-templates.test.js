'use strict';

/**
 * Framework template syntaxes and save safety added by the fix-core task (notes/fix-core.md):
 * Google ADK state injection, LlamaIndex SafeFormatter, CrewAI, the unverified JS ports,
 * mustache.js tag reading, and the temporary-file clean-up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { withProject, textSegments } = require('../helpers/scan-temp');
const fields = require('../../src/core/python/fields');
const { parseMustache } = require('../../src/core/js/shapes');

/**
 * Google ADK's inject_session_state (Python), ported for the check.
 * @param {string} template
 * @param {Record<string, string>} state
 * @returns {string}
 */
function adkInject(template, state) {
  return template.replace(/\{+[^{}]*\}+/g, (m) => {
    let name = m.replace(/^\{+/, '').replace(/\}+$/, '').trim();
    if (name.endsWith('?')) name = name.slice(0, -1);
    if (!/^([A-Za-z_]\w*|(app|user|temp):[A-Za-z_]\w*)$/.test(name)) return m;
    return state[name];
  });
}

test('ADK: state names are variables, other braces are text sent as they are', () => {
  const r = fields.scanAdk("Greet {user_name}, {app:mode} {opt?} {{user_name}} {artifact.notes}. JSON {'k': 1} {} {9x}");
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.filter((i) => i.kind === 'field').map((i) => i.field.inner), ['user_name', 'app:mode', 'opt', 'user_name', 'artifact.notes']);
  const text = r.items.filter((i) => i.kind === 'text').map((i) => i.keep.map(([j]) => "Greet {user_name}, {app:mode} {opt?} {{user_name}} {artifact.notes}. JSON {'k': 1} {} {9x}"[j]).join(''));
  assert.deepEqual(text, ['Greet ', ', ', ' ', ' ', ' ', ". JSON {'k': 1} {} {9x}"]);
});

test('ADK: typed braces that are not a state name are saved single and reach the model as typed', async () => {
  const files = { 'agent.py': 'from google.adk.agents import LlmAgent\nagent = LlmAgent(name="a", model="m", instruction="Greet {user_name}. Be kind.")\n' };
  await withProject(files, async (dir, t) => {
    const { inv, calls } = await t.scan();
    assert.equal(calls[0].render, '[instructions|instruction]\nGreet {{user_name}}. Be kind.');
    const seg = textSegments(inv, 'Greet ')[0];
    const typed = "Reply as JSON {'greeting': 'hi'} to ";
    const res = await t.save('agent.py', [{ source: seg.source, newValue: typed }]);
    assert.equal(res.ok, true, JSON.stringify(res));
    const literal = /instruction="([^"]*)"/.exec(t.read('agent.py'))[1];
    assert.equal(adkInject(literal, { user_name: 'Ann' }), `${typed}Ann. Be kind.`);
    const again = await t.scan();
    const seg2 = textSegments(again.inv, typed)[0];
    const res2 = await t.save('agent.py', [{ source: seg2.source, newValue: 'Hi {name} ' }]);
    assert.equal(res2.ok, false, 'a typed state name would be filled in by ADK');
  });
});

test('LlamaIndex: every {x} may be filled in, {{ is not an escape, and a typed {x} is refused', async () => {
  const files = { 'tmpl.py': 'from llama_index.core import PromptTemplate\ntmpl = PromptTemplate("Write about {topic}. Keep {{x}} as is.")\n' };
  await withProject(files, async (dir, t) => {
    const { inv, calls } = await t.scan();
    assert.equal(calls[0].render, '[template|arg0]\nWrite about {{topic}}. Keep {{{x}}} as is.');
    const seg = textSegments(inv, 'Write about ')[0];
    const res = await t.save('tmpl.py', [{ source: seg.source, newValue: "Return {'ok': true} about " }]);
    assert.equal(res.ok, false);
    assert.equal(res.code, 'CANNOT_ENCODE');
    const ok = await t.save('tmpl.py', [{ source: seg.source, newValue: 'Write a poem about ' }]);
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
});

test('CrewAI: a plain {name} is a variable; other braces read differently by version, so they are dynamic', async () => {
  const files = {
    'crew.py': 'from crewai import Task\nt1 = Task(description="Research {topic}.", expected_output="A list.")\n'
      + 't2 = Task(description="Return JSON {\\"a\\": 1}.", expected_output="x")\n',
  };
  await withProject(files, async (dir, t) => {
    const { inv, calls } = await t.scan();
    assert.equal(calls[0].render, '[description|description]\nResearch {{topic}}.\n---\n[expected_output|expected_output]\nA list.');
    assert.match(calls[1].render, /^\[description\|description\]\n⟦a template Recall cannot read \(braces that CrewAI reads differently in different versions\)/);
    const seg = textSegments(inv, 'Research ')[0];
    const res = await t.save('crew.py', [{ source: seg.source, newValue: 'Fill {braces} for ' }]);
    assert.equal(res.ok, false);
  });
});

test('JS ADK and LlamaIndex.TS: a plain {name} is a variable; other braces are dynamic; typed braces are refused', async () => {
  const files = {
    'a.ts': "import { LlmAgent } from '@google/adk';\nexport const a = new LlmAgent({ name: 'a', model: 'm', instruction: 'Greet {user_name}.' });\n"
      + "export const b = new LlmAgent({ name: 'b', model: 'm', instruction: 'JSON {\"k\": 1}' });\n",
  };
  await withProject(files, async (dir, t) => {
    const { inv, calls } = await t.scan();
    assert.equal(calls[0].render, '[instructions|instruction]\nGreet {{user_name}}.');
    assert.match(calls[1].render, /⟦braces this package may read in a way Recall has not checked: /);
    const seg = textSegments(inv, 'Greet ')[0];
    const res = await t.save('a.ts', [{ source: seg.source, newValue: 'Greet {x} ' }]);
    assert.equal(res.ok, false);
    const ok = await t.save('a.ts', [{ source: seg.source, newValue: 'Hello ' }]);
    assert.equal(ok.ok, true, JSON.stringify(ok));
  });
});

test('mustache tags are read as mustache.js does: from {{ to the next }}', () => {
  assert.deepEqual(parseMustache('Hello {{world} {{name}}').map((n) => [n.type, n.name || n.text]), [['literal', 'Hello '], ['variable', 'world} {{name']]);
  assert.equal(parseMustache('Hi {{a'), null, 'an unclosed tag throws in mustache.js');
  assert.equal(parseMustache('{{#list}}x{{/list}}'), null);
  assert.deepEqual(parseMustache('a }} b').map((n) => n.type), ['literal']);
});

test('JS mustache: a tag split across two literals is dynamic, not plain editable text', async () => {
  const files = { 'c.ts': "import { PromptTemplate } from '@langchain/core/prompts';\nconst p = PromptTemplate.fromTemplate('Hello {{' + 'name}}!', { templateFormat: 'mustache' });\n" };
  await withProject(files, async (dir, t) => {
    const { calls } = await t.scan();
    assert.match(calls[0].render, /⟦a template variable runs across several pieces of the prompt: /);
  });
});

test('a temporary file that cannot be removed after a failed write is named in the message', async () => {
  const src = 'import anthropic\nc = anthropic.Anthropic()\nc.messages.create(model="m", system="Hello.", messages=[])\n';
  await withProject({ 'app.py': src }, async (dir, t) => {
    const { inv } = await t.scan();
    const seg = textSegments(inv, 'Hello.')[0];
    const io = {
      renameSync: () => { throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' }); },
      unlinkSync: () => { throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' }); },
    };
    const res = await t.save('app.py', [{ source: seg.source, newValue: 'Bye.' }], { io });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'WRITE_FAILED');
    assert.match(res.message, /The temporary file \.app\.py\.rc-tmp-[0-9a-f]+ could not be removed from the project folder; delete it\./);
    assert.equal(t.read('app.py'), src);
    for (const f of fs.readdirSync(dir)) if (f.includes('.rc-tmp-')) fs.unlinkSync(`${dir}/${f}`);
  });
});

test('a raw string refuses a NUL character with CANNOT_ENCODE', async () => {
  const src = 'import anthropic\nc = anthropic.Anthropic()\nc.messages.create(model="m", system=r"Hello", messages=[])\n';
  await withProject({ 'app.py': src }, async (dir, t) => {
    const { inv } = await t.scan();
    const res = await t.save('app.py', [{ source: textSegments(inv, 'Hello')[0].source, newValue: 'He\0llo' }]);
    assert.equal(res.code, 'CANNOT_ENCODE');
    assert.match(res.message, /NUL/);
  });
});
