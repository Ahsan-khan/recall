'use strict';

// SPEC 5 wrappers and simple helpers in Python, when the parameter sits inside a field: an f-string
// {x}, a .format() field, a % field, a .replace() value, or a dedent / template over them. The
// function is a wrapper candidate, every readable call of it is its own call site, and a field
// that inserts the value as it is reads the caller's text (the JS analyzer does the same for ${x}).

const test = require('node:test');
const assert = require('node:assert/strict');

const { analyzePython } = require('../../src/core/python');
const { renderPrompt } = require('../../src/core/model');

const CATALOG = {
  version: 1,
  python: [
    {
      id: 'acme.chat.create', provider: 'acme', kind: 'sdk', label: 'Acme chat', packages: ['acme'],
      match: { methodChain: ['chat', 'create'] },
      slots: [{ arg: 'system', role: 'system', shape: 'text-or-blocks' }, { arg: 'messages', role: '*', shape: 'messages' }],
    },
    {
      id: 'tmpl.Template', provider: 'tmpl', kind: 'framework', label: 'Template', packages: ['acme'],
      match: { callee: 'acme.Template' },
      slots: [{ arg: 0, role: 'template', shape: 'text', templateVars: 'braces' }],
    },
  ],
  javascript: [],
};

/** A SPEC 4 project over in-memory files. */
function project(files) {
  const map = new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v, 'utf8')]));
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
      return { bytes, text: bytes.toString('utf8'), bom: false };
    },
    grep: (re) => sorted.filter((k) => new RegExp(re.source, re.flags.replace('g', '')).test(map.get(k).toString('utf8'))),
  };
}

const scan = (files) => analyzePython(project(typeof files === 'string' ? { 'app.py': files } : files), CATALOG, {});
const lines = (out) => out.calls.map((c) => [c.line, renderPrompt(c.prompt)]);
const ACME = 'import acme\nimport textwrap\nclient = acme.Client()\n';
const segs = (call) => call.prompt.parts.flatMap((p) => p.segments);

test('an f-string {param} makes a wrapper: each call reads its own argument, defaults included', async () => {
  const out = await scan(ACME + [
    'def ask(q, tone="calm"):',
    '    return client.chat.create(system=f"Tone: {tone}.", messages=[{"role": "user", "content": f"Q: {q}"}])',
    'ask("hi")',
    'ask("yo", tone="loud")',
    '',
  ].join('\n'));
  assert.deepEqual(lines(out), [
    [6, '[system|system]\nTone: calm.\n---\n[user|messages[0].content]\nQ: hi'],
    [7, '[system|system]\nTone: loud.\n---\n[user|messages[0].content]\nQ: yo'],
  ]);
  assert.deepEqual(out.calls.map((c) => [c.api.kind, c.via.map((v) => v.function).join('>')]), [['wrapper', 'ask'], ['wrapper', 'ask']]);
  // the caller's text is the caller's literal: editable where it is written
  const hi = segs(out.calls[0]).find((s) => s.value === 'hi');
  assert.equal(hi.source.line, 6);
  assert.equal(hi.editable, true);
  const calm = segs(out.calls[0]).find((s) => s.value === 'calm');
  assert.equal(calm.source.line, 4, 'a default value is read where the default is written');
});

test('a wrapper that nothing calls keeps its own call site, the f-string field a placeholder', async () => {
  const out = await scan(ACME + 'def ask(q):\n    return client.chat.create(system=f"Q: {q}")\n');
  assert.deepEqual(lines(out), [[5, '[system|system]\nQ: {{q}}']]);
  const ph = segs(out.calls[0])[1];
  assert.deepEqual([ph.type, ph.expr, ph.origin], ['placeholder', 'q', 'fstring']);
});

test('a module constant in an f-string stays a placeholder (only parameters are substituted)', async () => {
  const out = await scan(ACME + 'LANG = "Spanish"\ndef ask(q):\n    return client.chat.create(system=f"{q} in {LANG}")\nask("Hola")\n');
  assert.deepEqual(lines(out), [[7, '[system|system]\nHola in {{LANG}}']]);
});

test('.format(name=param) and "%s" % param are wrapper parameters too', async () => {
  const out = await scan(ACME + [
    'def ask_fmt(tone):',
    '    return client.chat.create(system="Tone: {t}.".format(t=tone))',
    'def ask_pct(q):',
    '    return client.chat.create(system="Q: %s" % q)',
    'def ask_map(q):',
    '    return client.chat.create(system="Q: %(q)s!" % {"q": q})',
    'ask_fmt("calm")',
    'ask_pct("hi")',
    'ask_map("ho")',
    '',
  ].join('\n'));
  assert.deepEqual(lines(out), [
    [10, '[system|system]\nTone: calm.'],
    [11, '[system|system]\nQ: hi'],
    [12, '[system|system]\nQ: ho!'],
  ]);
});

test('a field that converts or formats the value keeps its placeholder at each call', async () => {
  const out = await scan(ACME + [
    'def ask(q, n):',
    '    return client.chat.create(system=f"{q!r} {q:>5} " + "{0!r} {0.x}".format(q) + " %r" % n)',
    'ask("hi", "x")',
    '',
  ].join('\n'));
  assert.deepEqual(lines(out), [[6, '[system|system]\n{{q!r}} {{q:>5}} {{q!r}} {{q.x}} {{n}}']]);
  assert.deepEqual(out.calls[0].via.map((v) => v.function), ['ask'], 'still a wrapper: the fields depend on its parameters');
});

test('a wrapper argument the scanner cannot read keeps the field placeholder', async () => {
  const out = await scan(ACME + 'def ask(q):\n    return client.chat.create(system=f"Q: {q}")\nask(input())\n');
  assert.deepEqual(lines(out), [[6, '[system|system]\nQ: {{q}}']]);
});

test('a simple helper with an f-string reads its arguments; a parameter passed on continues the chain', async () => {
  const out = await scan(ACME + [
    'def build(topic):',
    '    return f"About {topic}."',
    'def ask(subject):',
    '    return client.chat.create(system=build(subject))',
    'def caller():',
    '    ask("cats")',
    'client.chat.create(system=build("dogs"))',
    '',
  ].join('\n'));
  assert.deepEqual(lines(out), [[9, '[system|system]\nAbout cats.'], [10, '[system|system]\nAbout dogs.']]);
  assert.deepEqual(out.calls[0].via.map((v) => v.function), ['ask']);
});

test('a helper that is never called through a wrapper shows the caller parameter it was given', async () => {
  const out = await scan(ACME + 'def build(topic):\n    return f"About {topic}."\ndef ask(subject):\n    return client.chat.create(system=build(subject))\n');
  const ph = segs(out.calls[0]).find((s) => s.type === 'placeholder');
  assert.deepEqual([ph.expr, ph.origin], ['subject', 'param']);
});

test('dedent over an f-string with a parameter: unreadable in the wrapper, exact at each readable call', async () => {
  const wrapper = ACME + [
    'def summarize(text):',
    '    prompt = textwrap.dedent(f"""',
    '        Summarize:',
    '        {text}',
    '    """).strip()',
    '    return client.chat.create(messages=[{"role": "user", "content": prompt}])',
    '',
  ].join('\n');
  const own = await scan(wrapper);
  assert.equal(own.calls.length, 1);
  const d = segs(own.calls[0])[0];
  assert.equal(d.type, 'dynamic');
  assert.match(d.reason, /dedent/, 'the reason says why (not "built by a function call")');
  const out = await scan(wrapper + 'summarize("A note.")\nsummarize("one\\ntwo")\n');
  assert.deepEqual(lines(out), [
    [10, '[user|messages[0].content]\nSummarize:\nA note.'],
    // a value with an unindented line of its own leaves dedent nothing to remove: computed exactly
    [11, '[user|messages[0].content]\nSummarize:\n        one\ntwo'],
  ]);
});

test('str methods on an unreadable value keep its reason', async () => {
  const out = await scan(ACME + 'import os\nclient.chat.create(system=os.environ["SYS"].strip())\n');
  const d = segs(out.calls[0])[0];
  assert.deepEqual([d.type, d.reason, d.expr], ['dynamic', 'read from an environment variable', 'os.environ["SYS"].strip()']);
});

test('.replace(marker, param) is a wrapper parameter', async () => {
  const out = await scan(ACME + 'BASE = "Hello NAME, welcome."\ndef greet(name):\n    return client.chat.create(system=BASE.replace("NAME", name))\ngreet("Ada")\n');
  assert.deepEqual(lines(out), [[7, '[system|system]\nHello Ada, welcome.']]);
});

test('a field that calls its own function is a placeholder, with no endless evaluation', async () => {
  const out = await scan(ACME + 'def f(x):\n    return f"{f(x)}"\ndef g(x):\n    return client.chat.create(system=f(x))\n');
  assert.deepEqual(lines(out), [[7, '[system|system]\n{{f(x)}}']]);
});

test('a template over an f-string whose parameter could hold a brace is read at each call', async () => {
  const src = ACME + 'def t(lang):\n    return acme.Template(f"Answer in {lang}: {{question}}")\n';
  const own = await scan(src);
  assert.equal(segs(own.calls[0])[0].type, 'dynamic');
  const out = await scan(src + 't("French")\n');
  assert.deepEqual(lines(out), [[6, '[template|arg0]\nAnswer in French: {{question}}']]);
  assert.equal(segs(out.calls[0]).find((s) => s.type === 'placeholder').origin, 'template-var');
});
