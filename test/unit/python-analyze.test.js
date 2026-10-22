'use strict';

// analyzePython (src/core/python/index.js) on small in-memory projects, with a local test
// catalog in the SPEC 3 shape: call detection, every slot shape, every SPEC 5 rule, wrappers,
// imports, text files, message lists, issues and source positions.

const test = require('node:test');
const assert = require('node:assert/strict');

const { analyzePython } = require('../../src/core/python');
const { renderPrompt } = require('../../src/core/model');

// ---------------------------------------------------------------------------------------------
// A small catalog (SPEC 3 shape, plus the tables core/catalog.js has)

const TEXT_OR_BLOCKS_SYSTEM = { arg: 'system', role: 'system', shape: 'text-or-blocks' };
const MESSAGES = { arg: 'messages', role: '*', shape: 'messages' };

const CATALOG = {
  version: 1,
  python: [
    {
      id: 'acme.chat.create', provider: 'acme', kind: 'sdk', label: 'Acme chat', packages: ['acme'],
      match: { methodChain: ['chat', 'create'] }, alsoMatch: [{ methodChain: ['chat', 'stream'] }],
      slots: [TEXT_OR_BLOCKS_SYSTEM, MESSAGES], modelArg: 'model',
    },
    {
      id: 'acme.chat.batch.create', provider: 'acme', kind: 'sdk', label: 'Acme batch', packages: ['acme'],
      match: { methodChain: ['chat', 'batch', 'create'] },
      slots: [{ arg: 'requests[*].params.system', role: 'system', shape: 'text' }],
    },
    {
      id: 'other.chat.create', provider: 'other', kind: 'sdk', label: 'Other chat', packages: ['otherai'],
      match: { methodChain: ['talk', 'create'] }, slots: [MESSAGES],
    },
    {
      id: 'acme.notes.send', provider: 'acme', kind: 'sdk', label: 'Acme note', packages: ['acme'],
      match: { methodChain: ['notes', 'send'] }, requiresPackage: true, slots: [{ arg: 'text', role: 'user', shape: 'text' }],
    },
    {
      id: 'acme.complete', provider: 'acme', kind: 'sdk', label: 'Acme completion', packages: ['acme'],
      match: { callee: 'acme.complete' },
      slots: [{ arg: 0, role: 'prompt', shape: 'text' }, { arg: 'prompt', role: 'prompt', shape: 'text' }],
    },
    {
      id: 'tmpl.Template', provider: 'tmpl', kind: 'framework', label: 'Template', packages: ['tmpl'],
      match: { construct: 'Template' },
      slots: [{ arg: 0, role: 'template', shape: 'text', templateVars: 'braces', templateFormatArg: 'template_format' }],
    },
    {
      id: 'tmpl.Message', provider: 'tmpl', kind: 'framework', label: 'Message', packages: ['tmpl'],
      match: { construct: 'Message' }, nestable: true,
      slots: [{ arg: 'content', role: 'user', roleArg: 'role', shape: 'text-or-blocks' }],
    },
    {
      id: 'tmpl.chain.run', provider: 'tmpl', kind: 'framework', label: 'Chain run', packages: ['tmpl'],
      match: { methodChain: ['run'] }, receiverFrom: ['ChatModel'], requiresPackage: true,
      slots: [{ arg: 0, role: '*', shape: 'text-or-messages', textRole: 'user' }],
    },
    {
      id: 'rt.session.update', provider: 'rt', kind: 'event', label: 'Session update', packages: ['rtlib'],
      match: { eventObject: { key: 'type', value: 'session.update' } },
      slots: [{ arg: 'session.instructions', role: 'instructions', shape: 'text' }],
    },
    {
      id: 'acme.http', provider: 'acme', kind: 'http', label: 'Acme HTTP', packages: [],
      match: { httpHosts: ['api.acme.test'] },
      slots: [{ arg: 'body.system', role: 'system', shape: 'text' }, { arg: 'body.messages', role: '*', shape: 'messages' }],
      modelArg: 'body.model',
    },
    {
      id: 'gem.generate', provider: 'gem', kind: 'sdk', label: 'Gem generate', packages: ['gem'],
      match: { methodChain: ['models', 'generate'] },
      slots: [
        { arg: 'config.system_instruction', role: 'system', shape: 'text-or-parts', textRole: 'system' },
        { arg: 'contents', role: '*', shape: 'text-or-parts', textRole: 'user' },
      ],
    },
    {
      id: 'resp.create', provider: 'acme', kind: 'sdk', label: 'Acme response', packages: ['acme'],
      match: { methodChain: ['responses', 'create'] },
      slots: [{ arg: 'instructions', role: 'instructions', shape: 'text' }, { arg: 'input', role: '*', shape: 'text-or-messages', textRole: 'user' }],
    },
    {
      id: 'agentlib.Agent', provider: 'agentlib', kind: 'framework', label: 'Agent', packages: ['agentlib'],
      match: { construct: 'Agent' }, dynamicDecorators: ['system_prompt'],
      slots: [{ arg: 'system_prompt', role: 'system', shape: 'text-or-list' }],
    },
  ],
  javascript: [],
  http: {
    python: [
      { callee: 'requests.post', packages: ['requests'], url: [0, 'url'], body: [{ arg: 'json', encoding: 'object' }, { arg: 'data', encoding: 'json-string' }] },
    ],
  },
  remoteSources: { python: [{ callee: 'hub.pull', packages: ['hub'], reason: 'fetched from the hub' }] },
  roleAliases: { human: 'user', ai: 'assistant', model: 'assistant' },
};

// ---------------------------------------------------------------------------------------------
// Helpers

/** A SPEC 4 project over in-memory files ({ path: text | Buffer }). */
function project(files) {
  const map = new Map(Object.entries(files).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v, 'utf8')]));
  const sorted = [...map.keys()].sort();
  return {
    root: 'C:/no-such-project',
    files: sorted.map((p) => ({ path: p })),
    list: () => sorted.slice(),
    language: (rel) => (rel.endsWith('.py') ? 'python' : null),
    isCandidate: () => true,
    read: (rel) => {
      const bytes = map.get(rel);
      if (!bytes) throw Object.assign(new Error(rel + ' is missing'), { code: 'NOT_FOUND' });
      let text = bytes.toString('utf8');
      const bom = text.charCodeAt(0) === 0xfeff;
      if (bom) text = text.slice(1);
      return { bytes, text, bom };
    },
    grep: (re) => sorted.filter((k) => new RegExp(re.source, re.flags.replace('g', '')).test(map.get(k).toString('utf8'))),
  };
}

async function scan(files, opts = {}) {
  return analyzePython(project(typeof files === 'string' ? { 'app.py': files } : files), opts.catalog || CATALOG, opts);
}

const renders = (out) => out.calls.map((c) => renderPrompt(c.prompt));

async function render1(files) {
  const out = await scan(files);
  assert.equal(out.calls.length, 1, 'one call expected, got ' + JSON.stringify(renders(out)));
  return renderPrompt(out.calls[0].prompt);
}

const ACME = 'import acme\nclient = acme.Client()\n';
const userMsg = (expr) => ACME + 'def go(x, y):\n    return client.chat.create(model="m", messages=[{"role": "user", "content": ' + expr + '}])\n';
const B = '\\';

// ---------------------------------------------------------------------------------------------
// Detection

test('a method chain matches on any receiver; alsoMatch variants share the entry', async () => {
  const out = await scan(ACME + 'client.chat.create(messages=[{"role": "user", "content": "a"}])\nself_client = client\nself_client.chat.stream(system="s")\n');
  assert.deepEqual(out.calls.map((c) => [c.api.id, c.line]), [['acme.chat.create', 3], ['acme.chat.create', 5]]);
  assert.deepEqual(renders(out), ['[user|messages[0].content]\na', '[system|system]\ns']);
});

test('the longer method chain wins', async () => {
  const out = await scan(ACME + 'client.chat.batch.create(requests=[{"params": {"system": "one"}}, {"params": {"system": "two"}}])\n');
  assert.equal(out.calls[0].api.id, 'acme.chat.batch.create');
  assert.equal(renders(out)[0], '[system|requests[0].params.system]\none\n---\n[system|requests[1].params.system]\ntwo');
});

test('a client made by another catalog package is not this API', async () => {
  const out = await scan('import otherai\nc = otherai.Client()\nc.chat.create(messages=[])\n');
  assert.equal(out.calls.length, 0);
});

test('a client from an unknown package with no prompt argument is a possible call, not a prompt', async () => {
  const out = await scan('from twilio.rest import Client\nc = Client()\nc.chat.create(to="+1", body="hi")\n');
  assert.equal(out.calls.length, 0);
  assert.deepEqual(out.issues.map((i) => [i.kind, i.line]), [['possible-call', 3]]);
  assert.match(out.issues[0].message, /twilio/);
});

test('requiresPackage: a generic chain without the import is a possible call', async () => {
  const without = await scan('def f(svc):\n    svc.notes.send(text="hi")\n');
  assert.equal(without.calls.length, 0);
  assert.deepEqual(without.issues.map((i) => i.kind), ['possible-call']);
  const withImport = await scan('import acme\ndef f(svc):\n    svc.notes.send(text="hi")\n');
  assert.deepEqual(renders(withImport), ['[user|text]\nhi']);
});

test('callee matches resolve import aliases', async () => {
  const out = await scan({
    'a.py': 'import acme as ac\nac.complete("one")\n',
    'b.py': 'from acme import complete as done\ndone(prompt="two")\n',
    'c.py': 'def complete(x):\n    return x\ncomplete("not an AI call")\n',
  });
  assert.deepEqual(out.calls.map((c) => [c.file, renderPrompt(c.prompt)]), [['a.py', '[prompt|arg0]\none'], ['b.py', '[prompt|prompt]\ntwo']]);
});

test('construct matches a class from the package, not a local class of the same name', async () => {
  const out = await scan({
    'a.py': 'from tmpl import Template as T\nT("Hi {name}")\n',
    'b.py': 'class Template:\n    pass\nTemplate("plain")\n',
  });
  assert.deepEqual(renders(out), ['[template|arg0]\nHi {{name}}']);
  assert.equal(out.calls[0].prompt.parts[0].segments[1].origin, 'template-var');
});

test('event objects match as dict literals anywhere', async () => {
  const out = await scan('import rtlib\nws = rtlib.connect()\nws.send({"type": "session.update", "session": {"instructions": "Be brief."}})\n');
  assert.deepEqual(out.calls.map((c) => [c.api.id, c.api.kind, c.line]), [['rt.session.update', 'event', 3]]);
  assert.equal(renders(out)[0], '[instructions|session.instructions]\nBe brief.');
});

test('HTTP calls: the host comes from the URL, the prompt from the JSON body', async () => {
  const out = await scan([
    'import json, requests',
    'URL = "https://api.acme.test/v1/chat"',
    'requests.post(URL, json={"model": "m1", "system": "S", "messages": [{"role": "user", "content": "U"}]})',
    'requests.post("https://api.acme.test/v1/chat", data=json.dumps({"system": "T"}))',
    'requests.post("https://example.com/other", json={"system": "not AI"})',
    '',
  ].join('\n'));
  assert.deepEqual(renders(out), ['[system|body.system]\nS\n---\n[user|body.messages[0].content]\nU', '[system|body.system]\nT']);
  assert.equal(out.calls[0].model.value, 'm1');
  assert.equal(out.calls[0].api.kind, 'http');
});

test('a request to an AI host through an unknown client is a possible call', async () => {
  const out = await scan('def f(session):\n    session.post("https://api.acme.test/v1/chat", json={})\n');
  assert.deepEqual(out.issues.map((i) => i.kind), ['possible-call']);
});

test('receiverFrom: .run() counts only on objects made by ChatModel', async () => {
  const out = await scan('from tmpl import ChatModel\nm = ChatModel()\nm.run("Hello")\nclass P:\n    def run(self, x):\n        return x\nP().run("no")\n');
  assert.deepEqual(renders(out), ['[user|arg0]\nHello']);
});

test('nestable: a message inside another call is part of it; a free one is its own call', async () => {
  const out = await scan('from tmpl import Message, ChatModel\nm = ChatModel()\nm.run([Message(role="system", content="S"), Message(role="human", content="H")])\nfree = Message(role="ai", content="F")\n');
  assert.deepEqual(renders(out), ['[system|arg0[0].content]\nS\n---\n[user|arg0[1].content]\nH', '[assistant|content]\nF']);
});

test('mentions inside strings and comments are not calls', async () => {
  const out = await scan(ACME + '# client.chat.create(messages=[])\nDOC = "client.chat.create(messages=[])"\n');
  assert.equal(out.calls.length, 0);
});

// ---------------------------------------------------------------------------------------------
// Slot shapes

test('text-or-blocks: text blocks are text, other blocks are placeholders', async () => {
  const r = await render1(ACME + 'img = load()\nclient.chat.create(system=[{"type": "text", "text": "One. "}, {"type": "image", "source": img}, {"text": "Two."}])\n');
  assert.equal(r, '[system|system]\nOne. {{{"type": "image", "source": img}}}Two.');
});

test('messages: dicts, LangChain-style tuples, message objects and role aliases', async () => {
  const r = await render1('import acme\nfrom tmpl import Message\nc = acme.Client()\nc.chat.create(messages=[("system", "S"), ("human", "H"), {"role": "ai", "content": "A"}, Message(role="user", content="M")])\n');
  assert.equal(r, '[system|messages[0].content]\nS\n---\n[user|messages[1].content]\nH\n---\n[assistant|messages[2].content]\nA\n---\n[user|messages[3].content]\nM');
});

test('messages: a role known only at runtime makes that message dynamic', async () => {
  const r = await render1(ACME + 'def f(role):\n    return client.chat.create(messages=[{"role": role, "content": "x"}])\n');
  assert.equal(r, '[*|messages[0]]\n⟦a message whose role is known only at runtime: {"role": role, "content": "x"}⟧');
});

test('text-or-parts: strings, lists of parts, Content dicts, and config set by constructor or dict', async () => {
  const out = await scan([
    'from gem import types',
    'import gem',
    'g = gem.Client()',
    'g.models.generate(contents="Hi", config=types.Config(system_instruction="S1"))',
    'g.models.generate(contents=["a", "b"], config={"system_instruction": "S2"})',
    'g.models.generate(contents=[{"role": "user", "parts": [{"text": "u"}]}, {"role": "model", "parts": [{"text": "m"}]}])',
    '',
  ].join('\n'));
  assert.deepEqual(renders(out), [
    '[system|config.system_instruction]\nS1\n---\n[user|contents]\nHi',
    '[system|config.system_instruction]\nS2\n---\n[user|contents]\nab',
    '[user|contents[0].parts]\nu\n---\n[assistant|contents[1].parts]\nm',
  ]);
});

test('text-or-messages: a string is one user part, a list is messages', async () => {
  const out = await scan(ACME + 'client.responses.create(instructions="I", input="plain")\nclient.responses.create(input=[{"role": "user", "content": "q"}])\n');
  assert.deepEqual(renders(out), ['[instructions|instructions]\nI\n---\n[user|input]\nplain', '[user|input[0].content]\nq']);
});

test('text-or-list and decorated prompt functions (dynamicDecorators)', async () => {
  const r = await render1('from agentlib import Agent\nagent = Agent(system_prompt=["One.", "Two."])\n@agent.system_prompt\ndef extra(ctx):\n    return "x"\n');
  assert.equal(r, '[system|system_prompt[0]]\nOne.\n---\n[system|system_prompt[1]]\nTwo.\n---\n[system|system_prompt]\n⟦built by the function extra() when the agent runs: extra⟧');
});

test('modelArg gives the model name and where it is written', async () => {
  const out = await scan(ACME + 'client.chat.create(model="acme-1", messages=[])\nclient.chat.create(model=pick(), messages=[])\n');
  assert.equal(out.calls[0].model.value, 'acme-1');
  assert.equal(out.calls[0].model.source.line, 3);
  assert.deepEqual(out.calls[1].model, { value: null });
});

test('an argument that may come through **kwargs is dynamic', async () => {
  const r = await render1(ACME + 'def f(**opts):\n    return client.chat.create(**opts)\n');
  assert.match(r, /may be passed through \*\*opts/);
});

test('templates: {var} are template variables, {{ }} literal braces; other formats are marked', async () => {
  const out = await scan('from tmpl import Template\nTemplate("Q: {question} {{not a var}}")\nTemplate("{{x}}", template_format="mustache")\nTemplate("{{ x }}", template_format="jinja2")\n');
  assert.deepEqual(renders(out), ['[template|arg0]\nQ: {{question}} {not a var}', '[template|arg0]\n{{x}}', '[template|arg0]\n⟦a jinja2 template, filled in at runtime: "{{ x }}"⟧']);
  assert.equal(out.calls[1].prompt.parts[0].segments[0].origin, 'template-var');
});

test('a prompt fetched from a registry is dynamic with the catalog reason', async () => {
  const r = await render1('import acme, hub\nc = acme.Client()\nc.chat.create(system=hub.pull("me/prompt"))\n');
  assert.equal(r, '[system|system]\n⟦fetched from the hub: hub.pull("me/prompt")⟧');
});

// ---------------------------------------------------------------------------------------------
// Expressions (SPEC 5)

test('f-strings: chunks are text, fields are placeholders kept exactly, {{ }} decode', async () => {
  const out = await scan(userMsg('f"Hi {x!r:>10}, {y=} {{literal}} {x["k"]}"'));
  const segs = out.calls[0].prompt.parts[0].segments;
  assert.deepEqual(segs.map((s) => [s.type, s.type === 'text' ? s.value : s.expr]), [
    ['text', 'Hi '], ['placeholder', 'x!r:>10'], ['text', ', '], ['placeholder', 'y='], ['text', ' {literal} '], ['placeholder', 'x["k"]'],
  ]);
  assert.deepEqual(segs.map((s) => s.type === 'text' && s.source.literal.kind), ['fstring-chunk', false, 'fstring-chunk', false, 'fstring-chunk', false]);
  assert.equal(segs[1].origin, 'fstring');
});

test('concatenation: + and implicit adjacency join pieces in order', async () => {
  assert.equal(await render1(userMsg('"A " + x + " B" "C"')), '[user|messages[0].content]\nA {{x}} BC');
});

test('join over a literal list: the separator is its own segment, editable once', async () => {
  const out = await scan(userMsg('", ".join(["a", x, "c"])'));
  const segs = out.calls[0].prompt.parts[0].segments;
  assert.equal(renderPrompt(out.calls[0].prompt), '[user|messages[0].content]\na, {{x}}, c');
  const seps = segs.filter((s) => s.type === 'text' && s.value === ', ');
  assert.deepEqual(seps.map((s) => s.editable), [true, false]);
  assert.match(await render1(userMsg('", ".join(load())')), /joined from a list built at runtime/);
});

test('.format: {}, {0}, {name}, nested auto numbering, and mixed numbering refused', async () => {
  assert.equal(await render1(userMsg('"{} and {} and {k}".format(x, y, k=x)')), '[user|messages[0].content]\n{{x}} and {{y}} and {{x}}');
  assert.equal(await render1(userMsg('"{:{}} then {}".format(x, 5, y)')), '[user|messages[0].content]\n{{x:{}}} then {{y}}');
  assert.match(await render1(userMsg('"{} {0}".format(x)')), /mixes \{\} and \{0\}/);
  assert.equal(await render1(userMsg('"{{x}} {0}".format(y)')), '[user|messages[0].content]\n{x} {{y}}');
});

test('% formatting: tuple, mapping, a single value, %% and unreadable fields', async () => {
  assert.equal(await render1(userMsg('"%s and %d%%" % (x, y)')), '[user|messages[0].content]\n{{x}} and {{y}}%');
  assert.equal(await render1(userMsg('"%(a)s!" % {"a": x}')), '[user|messages[0].content]\n{{x}}!');
  assert.equal(await render1(userMsg('"<%s>" % {"a": 1}')), '[user|messages[0].content]\n<{{{"a": 1}}}>'); // a dict is one value here
  assert.match(await render1(userMsg('"%5%" % ()')), /cannot read/);
});

test('dedent, cleandoc and strip: exact values, recorded in literal.transforms', async () => {
  const out = await scan('import textwrap, inspect\n' + userMsg('textwrap.dedent("""\\\n    Hello\n      there\n    """) + inspect.cleandoc("""\n    Doc\n    """) + "  pad  ".strip()'));
  assert.equal(renderPrompt(out.calls[0].prompt), '[user|messages[0].content]\nHello\n  there\nDocpad');
  const t = out.calls[0].prompt.parts[0].segments.map((s) => s.source.literal.transforms);
  assert.deepEqual(t, [['dedent'], ['cleandoc'], ['strip']]);
});

test('a transform whose result depends on runtime values is dynamic', async () => {
  const out = await scan('import textwrap\n' + userMsg('textwrap.dedent(f"""\n    Q: {x}\n    """)') + 'def h(x):\n    return client.chat.create(messages=[{"role": "user", "content": f"{x}\\n\\nAnswer.".strip()}])\n');
  assert.match(renders(out)[0], /what textwrap.dedent\(\) removes depends on the values/);
  assert.match(renders(out)[1], /what .strip\(\) removes depends on the values/);
});

test('a template over an f-string: braces after an unknown value are refused, a known value is fine', async () => {
  const out = await scan('from tmpl import Template\nLANG = "Spanish"\ndef f(lang):\n    return Template(f"In {lang}: {{q}}")\nTemplate(f"In {LANG}: {{q}}")\n');
  assert.deepEqual(renders(out), ['[template|arg0]\n⟦a template Recall cannot read (the braces after a value filled in at runtime would be read differently if that value held a brace): f"In {lang}: {{q}}"⟧', '[template|arg0]\nIn {{LANG}}: {{q}}']);
});

test('bytes, t-strings and unknown \\N{} names are never shown as text', async () => {
  assert.match(await render1(userMsg('b"raw"')), /bytes, not text/);
  assert.match(await render1(userMsg('t"Hi {x}"')), /Template object/);
  const out = await scan(userMsg('"a' + B + 'N{SOME UNLISTED NAME}b"'));
  const segs = out.calls[0].prompt.parts[0].segments;
  assert.deepEqual(segs.map((s) => s.type), ['text', 'dynamic', 'text']);
  assert.deepEqual(segs.filter((s) => s.type === 'text').map((s) => s.editable), [false, false]);
});

test('the empty string stays as an empty editable text segment', async () => {
  const out = await scan(userMsg('""'));
  const seg = out.calls[0].prompt.parts[0].segments[0];
  assert.deepEqual([seg.type, seg.value, seg.editable], ['text', '', true]);
});

test('environment values, conditions, comprehensions and unknown calls are dynamic', async () => {
  const out = await scan('import os\n' + userMsg('os.environ["P"] + os.getenv("Q") + (x if y else "b") + "".join(s for s in y) + load()'));
  assert.equal(renders(out)[0], '[user|messages[0].content]\n⟦read from an environment variable: os.environ["P"]⟧⟦read from an environment variable: os.getenv("Q")⟧⟦depends on a condition: x if y else "b"⟧⟦joined from a list built in a loop: "".join(s for s in y)⟧⟦built by a function call: load()⟧');
});

// ---------------------------------------------------------------------------------------------
// Names

test('names: a single unconditional assignment, module constants and annotations', async () => {
  const src = ACME + 'GREETING: str = "Hello"\ndef go(x):\n    who = "world"\n    return client.chat.create(messages=[{"role": "user", "content": GREETING + " " + who}])\n';
  assert.equal(await render1(src), '[user|messages[0].content]\nHello world');
});

test('names: reassigned, conditional or set later is dynamic', async () => {
  const src = ACME + 'def go(x, flag):\n    a = "1"\n    a = "2"\n    if flag:\n        b = "x"\n    c = d\n    d = "late"\n    return client.chat.create(messages=[{"role": "user", "content": a + b}])\n';
  assert.equal(await render1(src), '[user|messages[0].content]\n⟦assigned in more than one place: a⟧⟦set inside a condition or a loop: b⟧');
});

test('names: straight-line += with literals is followed; in a loop it is not', async () => {
  assert.equal(await render1(ACME + 'def go():\n    p = "a"\n    p += "b"\n    return client.chat.create(system=p)\n'), '[system|system]\nab');
  assert.match(await render1(ACME + 'def go(items):\n    p = "a"\n    for i in items:\n        p += i\n    return client.chat.create(system=p)\n'), /changed inside a condition or a loop/);
});

test('names: a global rebound in a function, or a conditional global next to a star import, is dynamic', async () => {
  assert.match(await render1(ACME + 'P = "a"\ndef set_p(v):\n    global P\n    P = v\ndef go():\n    return client.chat.create(system=P)\n'), /assigned in more than one place/);
  assert.equal(await render1(ACME + 'import sys\nif sys.argv:\n    P = "only"\ndef go():\n    return client.chat.create(system=P)\n'), '[system|system]\nonly');
  assert.match(await render1(ACME + 'from defaults import *\nimport sys\nif sys.argv:\n    P = "only"\ndef go():\n    return client.chat.create(system=P)\n'), /set only under a condition/);
});

test('names: a global set under a condition that shares a builtin name could be the builtin', async () => {
  assert.match(await render1(ACME + 'import sys\nif sys.argv:\n    input = "typed"\ndef go():\n    return client.chat.create(system=input)\n'), /set only under a condition/);
});

test('attributes changed with setattr() anywhere in the project are dynamic', async () => {
  const src = ACME + 'class Bot:\n    SYS = "S"\n    def run(self):\n        return client.chat.create(system=self.SYS)\ndef patch(obj, name):\n    setattr(obj, name, "T")\n';
  assert.match(await render1(src), /may be set with setattr\(\)/);
});

test('.replace(): literal search text is replaced; text a value could complete is refused', async () => {
  assert.equal(await render1(userMsg('"Dear NAME, hi NAME".replace("NAME", x)')), '[user|messages[0].content]\nDear {{x}}, hi {{x}}');
  assert.equal(await render1(userMsg('"a-b".replace("-", " to ")')), '[user|messages[0].content]\na to b');
  assert.match(await render1(userMsg('(x + "AME").replace("NAME", y)')), /changed by \.replace\(\)/);
});

test('names: tuple unpacking of literals; a name used before it is set; helpers that call each other', async () => {
  assert.equal(await render1(ACME + 'A, B = "one", "two"\nclient.chat.create(system=B)\n'), '[system|system]\ntwo');
  // X = Y runs before Y exists (a NameError), so X is not read as anything
  assert.match(await render1(ACME + 'def go():\n    return client.chat.create(system=X)\nX = Y\nY = "y"\n'), /not set yet at this point/);
  assert.match(await render1(ACME + 'def f():\n    return g()\ndef g():\n    return f()\nclient.chat.create(system=f())\n'), /refers to itself/);
});

test('names: the depth limit of 12', async () => {
  const lines = ['N0 = "deep"'];
  for (let i = 1; i <= 14; i++) lines.push('N' + i + ' = N' + (i - 1));
  const near = ACME + lines.slice(0, 11).join('\n') + '\nclient.chat.create(system=N10)\n';
  assert.equal(await render1(near), '[system|system]\ndeep');
  const far = ACME + lines.join('\n') + '\nclient.chat.create(system=N14)\n';
  assert.match(await render1(far), /too many steps to follow/);
});

test('class attributes: self.X, cls.X and ClassName.X from the class body', async () => {
  const src = ACME + 'class Bot:\n    SYS = "S."\n    TAIL = "T."\n    def run(self, q):\n        return client.chat.create(system=self.SYS + Bot.TAIL)\n    @classmethod\n    def quick(cls):\n        return client.chat.create(system=cls.SYS)\n';
  const out = await scan(src);
  assert.deepEqual(renders(out), ['[system|system]\nS.T.', '[system|system]\nS.']);
  assert.deepEqual(out.calls.map((c) => [c.enclosing.kind, c.enclosing.qualname]), [['method', 'Bot.run'], ['method', 'Bot.quick']]);
});

test('class attributes: set in __init__, overridden in a subclass or replaced on an object, they are dynamic', async () => {
  const init = await render1(ACME + 'class Bot:\n    def __init__(self):\n        self.p = "x"\n    def run(self):\n        return client.chat.create(system=self.p)\n');
  assert.match(init, /set on the object when the code runs/);
  const out = await scan({
    'base.py': ACME + 'class Bot:\n    SYS = "S"\n    def run(self):\n        return client.chat.create(system=self.SYS)\n',
    'sub.py': 'from base import Bot\nclass Other(Bot):\n    SYS = "other"\n',
  });
  assert.match(renders(out)[0], /changed in a subclass/);
  const replaced = await render1(ACME + 'class Bot:\n    SYS = "S"\n    def run(self):\n        return client.chat.create(system=self.SYS)\nb = Bot()\nb.SYS = "T"\n');
  assert.match(replaced, /assigned in more than one place/);
});

test('dict members: PROMPTS["a"], .get(), and a reassigned member', async () => {
  const src = ACME + 'PROMPTS = {"a": "A!", "b": "B!"}\nOTHER = {"k": "v"}\nOTHER["k"] = "w"\ndef go():\n    return client.chat.create(system=PROMPTS["a"] + PROMPTS.get("b") + OTHER["k"])\n';
  assert.equal(await render1(src), '[system|system]\nA!B!⟦assigned in more than one place: OTHER["k"]⟧');
});

test('a module constant replaced from another file is dynamic', async () => {
  const out = await scan({ 'p.py': 'SYS = "S"\n', 'setup.py': 'import p\np.SYS = "T"\n', 'main.py': ACME + 'from p import SYS\nclient.chat.create(system=SYS)\n' });
  assert.match(renders(out)[0], /assigned in more than one place \(setup\.py, line 2\)/);
});

test('parameters are placeholders with origin "param"', async () => {
  const out = await scan(userMsg('x'));
  const s = out.calls[0].prompt.parts[0].segments[0];
  assert.deepEqual([s.type, s.expr, s.origin, s.label], ['placeholder', 'x', 'param', 'x']);
});

// ---------------------------------------------------------------------------------------------
// Helpers and wrappers

test('simple helpers are evaluated with the call arguments; others are function calls', async () => {
  const src = ACME + [
    'def greet(name, punct="!"):',
    '    """Docstring."""',
    '    return "Hi " + name + punct',
    'def branchy(x):',
    '    if x:',
    '        return "a"',
    '    return "b"',
    'shout = lambda s: s + "!!"',
    'def go(user):',
    '    return client.chat.create(system=greet("Bo") + greet(user, "?") + shout("hey") + branchy(user))',
    '',
  ].join('\n');
  assert.equal(await render1(src), '[system|system]\nHi Bo!Hi {{user}}?hey!!⟦built by a function call: branchy(user)⟧');
});

test('wrappers: each readable call of the wrapper becomes its own call site', async () => {
  const src = ACME + 'def ask(q, tone="calm"):\n    return client.chat.create(system="Be " + tone, messages=[{"role": "user", "content": q}])\nask("one")\nask("two", tone="loud")\n';
  const out = await scan(src);
  assert.deepEqual(out.calls.map((c) => [c.line, c.api.kind, c.via.map((v) => v.function).join('>')]), [[5, 'wrapper', 'ask'], [6, 'wrapper', 'ask']]);
  assert.deepEqual(renders(out), ['[system|system]\nBe calm\n---\n[user|messages[0].content]\none', '[system|system]\nBe loud\n---\n[user|messages[0].content]\ntwo']);
  assert.deepEqual(out.calls[0].via, [{ file: 'app.py', line: 4, function: 'ask' }]);
});

test('wrappers: never called, or called in a way the scanner cannot see, keep their own call site', async () => {
  const never = await scan(ACME + 'def ask(q):\n    return client.chat.create(system=q)\n');
  assert.deepEqual(renders(never), ['[system|system]\n{{q}}']);
  const callback = await scan(ACME + 'def ask(q):\n    return client.chat.create(system=q)\nask("x")\nhandlers = [ask]\n');
  assert.deepEqual(renders(callback).sort(), ['[system|system]\nx', '[system|system]\n{{q}}'].sort());
});

test('wrappers: followed four levels deep, not five', async () => {
  const src = ACME + [
    'def l1(p):', '    return client.chat.create(system=p)',
    'def l2(p):', '    return l1("2" + p)',
    'def l3(p):', '    return l2("3" + p)',
    'def l4(p):', '    return l3("4" + p)',
    'def l5(p):', '    return l4("5" + p)',
    'l5("go")', '',
  ].join('\n');
  const out = await scan(src);
  assert.deepEqual(out.calls.map((c) => [c.line, renderPrompt(c.prompt), c.via.length]), [[12, '[system|system]\n2345{{p}}', 4]]);
});

test('wrappers: methods called through self are followed', async () => {
  const src = ACME + 'class Svc:\n    def ask(self, q):\n        return client.chat.create(system=q)\n    def run(self):\n        return self.ask("from run")\n';
  assert.deepEqual(renders(await scan(src)), ['[system|system]\nfrom run']);
});

// ---------------------------------------------------------------------------------------------
// Message lists

const listCase = (body) => ACME + 'def go(q):\n' + body.map((l) => '    ' + l).join('\n') + '\n    return client.chat.create(messages=messages)\n';

test('message lists: straight-line appends are parts in order', async () => {
  const r = await render1(listCase(['messages = [{"role": "system", "content": "S"}]', 'messages.append({"role": "user", "content": q})', 'messages.extend([{"role": "assistant", "content": "A"}])']));
  assert.equal(r, '[system|messages[0].content]\nS\n---\n[user|messages[1].content]\n{{q}}\n---\n[assistant|messages[2].content]\nA');
});

test('message lists: built in a loop, under a condition, or changed in a nested function are dynamic', async () => {
  assert.equal(await render1(listCase(['messages = []', 'for t in q:', '    messages.append(t)'])), '[*|messages]\n⟦built in a loop: messages⟧');
  assert.match(await render1(listCase(['messages = []', 'if q:', '    messages.append(q)'])), /changed inside a condition/);
  assert.match(await render1(listCase(['messages = []', 'def add(m):', '    messages.append(m)', 'add(q)'])), /in a nested function/);
});

test('message lists: a copy can grow; an alias that grows changes the original, so it is dynamic', async () => {
  const base = 'BASE = [{"role": "system", "content": "S"}]\n';
  const copy = await render1(base + listCase(['messages = BASE.copy()', 'messages.append({"role": "user", "content": q})']));
  assert.equal(copy, '[system|messages[0].content]\nS\n---\n[user|messages[1].content]\n{{q}}');
  assert.match(await render1(base + listCase(['messages = BASE', 'messages.append({"role": "user", "content": q})'])), /changed through another name/);
});

test('message lists: a changed item, or a list given to a function that may change it, is dynamic', async () => {
  assert.match(await render1(listCase(['first = {"role": "system", "content": "S"}', 'messages = [first]', 'first["content"] = "T"'])), /assigned in more than one place/);
  assert.match(await render1(listCase(['messages = [{"role": "system", "content": "S"}]', 'messages[0]["content"] += "!"'])), /changed with \+=/);
  const helper = 'def add_user(ms, q):\n    ms.append({"role": "user", "content": q})\n';
  assert.match(await render1(helper + listCase(['messages = []', 'add_user(messages, q)'])), /passed to add_user\(\), which may change it/);
  const reader = 'def count(ms):\n    return len(ms)\n';
  assert.equal(await render1(reader + listCase(['messages = [{"role": "user", "content": "x"}]', 'count(messages)', 'print(messages)'])), '[user|messages[0].content]\nx');
});

test('message lists: one list sent twice, growing in between (two turns)', async () => {
  const src = ACME + 'def chat(q):\n    messages = [{"role": "system", "content": "S"}]\n    r = client.chat.create(messages=messages)\n    messages.append({"role": "assistant", "content": r.text})\n    messages.append({"role": "user", "content": q})\n    return client.chat.create(messages=messages)\n';
  assert.deepEqual(renders(await scan(src)), [
    '[system|messages[0].content]\nS',
    '[system|messages[0].content]\nS\n---\n[assistant|messages[1].content]\n⟦read from an object at runtime: r.text⟧\n---\n[user|messages[2].content]\n{{q}}',
  ]);
});

test('message lists: module lists grown at the top level are read; grown in a function or another file are not', async () => {
  const top = ACME + 'MS = [{"role": "system", "content": "S"}]\nMS.append({"role": "user", "content": "U"})\ndef go():\n    return client.chat.create(messages=MS)\n';
  assert.equal(await render1(top), '[system|messages[0].content]\nS\n---\n[user|messages[1].content]\nU');
  const fn = ACME + 'MS = []\ndef add(m):\n    MS.append(m)\ndef go():\n    return client.chat.create(messages=MS)\n';
  assert.match(await render1(fn), /changed with .append\(\) in a function|in a function/);
  const out = await scan({ 'p.py': 'MS = [{"role": "system", "content": "S"}]\n', 'q.py': 'from p import MS as M\nM.append({"role": "user", "content": "U"})\n', 'main.py': ACME + 'from p import MS\nclient.chat.create(messages=MS)\n' });
  assert.match(renders(out)[0], /changed in q\.py/);
});

test('message lists: reads by outside code are fine; stdlib changes, loops that change items and extend from runtime are not', async () => {
  const head = 'import json, random, logging\nlog = logging.getLogger(__name__)\n';
  const reads = await render1(head + listCase(['messages = [{"role": "user", "content": "x"}]', 'json.dumps(messages)', 'log.info("%s", messages)', 'c = list(messages)', 'c.append({"role": "user", "content": "extra"})']));
  assert.equal(reads, '[user|messages[0].content]\nx');
  assert.match(await render1(head + listCase(['messages = [{"role": "user", "content": "x"}]', 'random.shuffle(messages)'])), /changed by random\.shuffle\(\)/);
  assert.match(await render1(head + listCase(['messages = [{"role": "user", "content": "x"}]', 'for m in messages:', '    m["content"] = "y"'])), /changed through another name/);
  assert.match(await render1(listCase(['messages = []', 'messages.extend(load())'])), /extended with a list built at runtime/);
  assert.match(await render1(listCase(['messages = [{"role": "user", "content": "x"}]', 'other = []', 'other.append(messages)', 'other[0].append({"role": "user", "content": "y"})'])), /changed through another name/);
});

test('message lists: a nested function reading a list its function grows may run before or after', async () => {
  const src = ACME + 'def go(q):\n    messages = [{"role": "system", "content": "S"}]\n    def send():\n        return client.chat.create(messages=messages)\n    messages.append({"role": "user", "content": q})\n    return send()\n';
  assert.match(await render1(src), /changed while the function runs/);
  const still = ACME + 'def go(q):\n    messages = [{"role": "system", "content": "S"}]\n    def send():\n        return client.chat.create(messages=messages)\n    return send()\n';
  assert.equal(await render1(still), '[system|messages[0].content]\nS');
});

test('message lists: a list kept on the class and grown by a method is dynamic', async () => {
  const src = ACME + 'class Chat:\n    HISTORY = [{"role": "system", "content": "S"}]\n    def ask(self, q):\n        self.HISTORY.append({"role": "user", "content": q})\n        return client.chat.create(messages=self.HISTORY)\n';
  assert.match(await render1(src), /through \.HISTORY/);
});

test('message lists: a wrapper that appends to the list it is given', async () => {
  const src = ACME + 'def ask(messages):\n    messages.append({"role": "user", "content": "extra"})\n    return client.chat.create(messages=messages)\nask([{"role": "system", "content": "A"}])\n';
  assert.equal(await render1(src), '[system|messages[0].content]\nA\n---\n[user|messages[1].content]\nextra');
});

// ---------------------------------------------------------------------------------------------
// Imports

test('imports: relative, absolute, package __init__, src layout, star imports and module attributes', async () => {
  const out = await scan({
    'app/__init__.py': '',
    'app/main.py': ACME + 'from .prompts import SYS\nfrom . import texts\nfrom pkg.sub import EXTRA as E\nimport pkg.sub\nfrom pkg import *\nclient.chat.create(system=SYS + texts.HI + E + pkg.sub.EXTRA + STAR)\n',
    'app/prompts.py': 'SYS = "S."\n',
    'app/texts.py': 'HI = "Hi."\n',
    'src/pkg/__init__.py': 'from .sub import *\nSTAR = "*."\n__all__ = ["STAR", "EXTRA"]\n',
    'src/pkg/sub.py': 'EXTRA = "E."\n',
  });
  assert.equal(renders(out)[0], '[system|system]\nS.Hi.E.E.*.');
});

test('imports: an external module or a missing project module is dynamic, with the reason', async () => {
  const out = await scan(ACME + 'from somepkg import PROMPT\nfrom .missing import OTHER\nclient.chat.create(system=PROMPT + OTHER)\n');
  assert.equal(renders(out)[0], '[system|system]\n⟦comes from the somepkg package: PROMPT⟧⟦imported from a module Recall could not find (.missing): OTHER⟧');
});

test('imports: a module name that two folders could supply is ambiguous, so dynamic', async () => {
  const out = await scan({ 'prompts.py': 'X = "root"\n', 'src/prompts.py': 'X = "src"\n', 'main.py': ACME + 'from prompts import X\nclient.chat.create(system=X)\n' });
  assert.match(renders(out)[0], /could come from more than one file/);
});

// ---------------------------------------------------------------------------------------------
// Text files

test('text files: open().read(), Path.read_text() and os.path joins on __file__', async () => {
  const out = await scan({
    'app.py': 'from pathlib import Path\nimport os\n' + ACME + [
      'HERE = Path(__file__).parent',
      'a = (HERE / "prompts" / "a.txt").read_text(encoding="utf-8")',
      'b = open(os.path.join(os.path.dirname(__file__), "prompts", "b.md"), encoding="utf-8").read()',
      'c = open("prompts/a.txt", "rb").read()',
      'd = open("prompts/missing.txt").read()',
      'client.chat.create(system=a, messages=[{"role": "user", "content": b}, {"role": "user", "content": c}, {"role": "user", "content": d}])',
      '',
    ].join('\n'),
    'prompts/a.txt': 'Line 1\r\nLine 2\n',
    'prompts/b.md': '# B\n',
  });
  assert.equal(renders(out)[0], "[system|system]\nLine 1\nLine 2\n\n---\n[user|messages[0].content]\n# B\n\n---\n[user|messages[1].content]\n⟦read as bytes, not text: open(\"prompts/a.txt\", \"rb\").read()⟧\n---\n[user|messages[2].content]\n⟦read from a file Recall can't locate: open(\"prompts/missing.txt\").read()⟧");
  const seg = out.calls[0].prompt.parts[0].segments[0];
  assert.deepEqual([seg.source.file, seg.source.literal.kind, seg.source.literal.newline, seg.editable], ['prompts/a.txt', 'file', '\r\n', true]);
});

test('text files: encodings, a BOM, and paths outside the project', async () => {
  const bomFile = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('BOM text\n')]);
  const out = await scan({
    'app.py': ACME + 'client.chat.create(system=open("w.txt", encoding="latin-1").read() + open("bom.txt", encoding="utf-8").read() + open("bom.txt", encoding="utf-8-sig").read() + open("../up.txt").read() + open("é.txt").read())\n',
    'w.txt': 'x', 'bom.txt': bomFile, 'é.txt': 'café\n',
  });
  const segs = out.calls[0].prompt.parts[0].segments;
  assert.deepEqual(segs.map((s) => s.type), ['dynamic', 'dynamic', 'text', 'text', 'dynamic', 'dynamic']);
  assert.match(segs[0].reason, /latin-1/);
  assert.match(segs[1].reason, /byte order mark/); // Python reads the BOM as a character
  assert.equal(segs[2].editable, false);
  assert.equal(segs[3].value, 'BOM text\n'); // utf-8-sig drops it
  assert.match(segs[4].reason, /can't locate/);
  // no encoding= : Python decodes with the locale's encoding, so non-ASCII text depends on the machine (fix-core)
  assert.match(segs[5].reason, /without encoding="utf-8"/);
});

// ---------------------------------------------------------------------------------------------
// Issues and output

test('a file with a syntax error gives a parse-error issue and read-only prompts', async () => {
  const out = await scan(ACME + 'def broken(:\n    pass\nclient.chat.create(system="S")\n');
  assert.deepEqual(out.issues.map((i) => [i.kind, i.line]), [['parse-error', 3]]);
  const seg = out.calls[0].prompt.parts[0].segments[0];
  assert.equal(seg.editable, false);
  assert.match(seg.readonlyReason, /syntax error/);
});

test('a file that cannot be read gives a read-error issue', async () => {
  const p = project({ 'ok.py': 'x = 1\n' });
  p.list = () => ['gone.py', 'ok.py'];
  const out = await analyzePython(p, CATALOG, {});
  assert.deepEqual(out.issues.map((i) => [i.file, i.kind]), [['gone.py', 'read-error']]);
  assert.equal(out.filesAnalyzed, 2);
});

test('call sites carry SPEC 2 fields: position, language, api, enclosing', async () => {
  const out = await scan(ACME + 'class Svc:\n    def go(self):\n        return client.chat.create(\n            system="S",\n        )\n');
  const c = out.calls[0];
  assert.deepEqual({ file: c.file, line: c.line, column: c.column, endLine: c.endLine, language: c.language }, { file: 'app.py', line: 5, column: 16, endLine: 7, language: 'python' });
  assert.deepEqual(c.api, { id: 'acme.chat.create', provider: 'acme', kind: 'sdk', label: 'Acme chat' });
  assert.deepEqual(c.enclosing, { kind: 'method', name: 'go', qualname: 'Svc.go' });
  for (const k of ['id', 'name', 'verification']) assert.equal(k in c, false); // core/index.js fills these
});

test('byte offsets point into the raw file bytes, BOM and CRLF included', async () => {
  const text = '\ufeffimport acme\r\nc = acme.Client()\r\nc.chat.create(system="é😀 中文 \\n", messages=[{"role": "user", "content": f"x {c} 😀"}])\r\n';
  const bytes = Buffer.from(text, 'utf8');
  const out = await scan({ 'app.py': bytes });
  const segs = out.calls[0].prompt.parts.flatMap((p) => p.segments).filter((s) => s.type === 'text');
  for (const s of segs) {
    const lit = s.source.literal;
    const content = bytes.subarray(lit.contentStart, lit.contentEnd).toString('utf8');
    assert.equal(content.replace('\\n', '\n'), s.value);
    assert.equal(bytes.subarray(s.source.start, s.source.end).toString('utf8')[0] === '"' || bytes.subarray(s.source.start, s.source.end).toString('utf8')[0] === 'f', true);
    assert.equal(lit.newline, '\r\n');
  }
  assert.deepEqual(segs.map((s) => s.value), ['é😀 中文 \n', 'x ', ' 😀']);
  assert.equal(segs[0].source.line, 3);
  assert.equal(segs[0].source.column, 22);
});

test('the same files give the same result twice', async () => {
  const files = { 'a.py': ACME + 'client.chat.create(system="S")\n', 'b.py': ACME + 'def ask(q):\n    return client.chat.create(system=q)\nask("x")\n' };
  const one = JSON.stringify(await scan(files));
  const two = JSON.stringify(await scan(files));
  assert.equal(one, two);
});

test('progress events, and an aborted signal stops the scan', async () => {
  const events = [];
  await scan({ 'a.py': 'x = 1\n', 'b.py': 'y = 2\n' }, { onProgress: (e) => events.push(e) });
  assert.deepEqual(events.map((e) => [e.phase, e.done, e.total]), [['analyzing', 0, 2], ['analyzing', 1, 2], ['analyzing', 2, 2]]);
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(scan({ 'a.py': 'x = 1\n' }, { signal: ac.signal }));
});
