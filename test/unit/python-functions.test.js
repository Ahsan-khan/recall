'use strict';

// analyzePython's "functions" (src/core/python/functions.js): the project's functions, the calls
// in their bodies resolved to project functions, the prompt objects they use, the branches around
// each call, and the LangGraph / CrewAI step orders. Then core/flows.js on top of them.

const test = require('node:test');
const assert = require('node:assert/strict');

const { analyzePython } = require('../../src/core/python');
const { buildFlows } = require('../../src/core/flows');
const catalog = require('../../src/core/catalog');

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

async function scan(files) {
  const out = await analyzePython(project(files), catalog.cloneCatalog());
  out.calls.forEach((c, i) => { c.id = 'c' + i; });
  return out;
}

const fnById = (out, id) => out.functions.find((f) => f.id === id);
const callLoc = (out, id) => {
  const c = out.calls.find((x) => x.id === id);
  return c.file + ':' + c.line;
};
const flowLocs = (out) => buildFlows(out, out.functions).flows.map((f) => [f.entry.function, f.steps.map((s) => callLoc(out, s.callIds[0]))]);

const LLM = 'import anthropic\nclient = anthropic.Anthropic()\n';

test('lists functions, methods and named lambdas with ids and line ranges', async () => {
  const out = await scan({
    'app.py': 'def a():\n    pass\n\nclass K:\n    def m(self):\n        return 1\n\nshort = lambda x: x\n',
  });
  const ids = out.functions.map((f) => f.id);
  assert.deepEqual(ids, ['app.py#a', 'app.py#K.m', 'app.py#short']);
  const m = fnById(out, 'app.py#K.m');
  assert.equal(m.name, 'm');
  assert.equal(m.qualname, 'K.m');
  assert.equal(m.line, 5);
  assert.equal(m.endLine, 6);
});

test('resolves callees through imports, module aliases, self. methods and objects of project classes', async () => {
  const out = await scan({
    'pkg/__init__.py': '',
    'pkg/steps.py': 'def one():\n    pass\n\nclass Runner:\n    def go(self):\n        self.helper()\n    def helper(self):\n        pass\n',
    'main.py': 'from pkg.steps import one\nfrom pkg import steps\nfrom pkg.steps import Runner\n\ndef main():\n    one()\n    steps.one()\n    Runner().go()\n    print("x")\n',
  });
  const main = fnById(out, 'main.py#main');
  assert.deepEqual(main.calls.map((c) => [c.calleeName, c.calleeId]), [
    ['one', 'pkg/steps.py#one'],
    ['steps.one', 'pkg/steps.py#one'],
    ['Runner().go', 'pkg/steps.py#Runner.go'],
    ['Runner', null],
    ['print', null],
  ]);
  assert.equal(fnById(out, 'pkg/steps.py#Runner.go').calls[0].calleeId, 'pkg/steps.py#Runner.helper');
});

test('a callee the code does not pin down stays null', async () => {
  const out = await scan({
    'app.py': 'def a():\n    pass\n\ndef b():\n    pass\n\nimport random\nf = a if random.random() > 0.5 else b\n\ndef main(cb):\n    f()\n    cb()\n',
  });
  assert.deepEqual(fnById(out, 'app.py#main').calls.map((c) => c.calleeId), [null, null]);
});

test('module-level prompt objects used by name, through | chains and imports, are prompt references', async () => {
  const out = await scan({
    'prompts.py': 'from langchain_core.prompts import ChatPromptTemplate\nPLAN = ChatPromptTemplate.from_messages([("system", "Plan it.")])\n',
    'flow.py': 'from langchain_anthropic import ChatAnthropic\nfrom prompts import PLAN\nmodel = ChatAnthropic(model="m")\nplan_chain = PLAN | model\n\ndef plan(q):\n    return plan_chain.invoke({"q": q})\n\ndef unrelated():\n    return model\n',
  });
  const refs = fnById(out, 'flow.py#plan').promptRefs;
  assert.equal(refs.length, 1);
  assert.equal(refs[0].file, 'prompts.py');
  assert.equal(refs[0].line, 2);
  assert.equal(refs[0].refLine, 7);
  assert.equal(fnById(out, 'flow.py#unrelated').promptRefs, undefined);
});

test('calls in different if / try arms carry branches that tell alternatives apart', async () => {
  const out = await scan({
    'app.py': 'def a():\n    pass\n\ndef b():\n    pass\n\ndef main(x):\n    if x:\n        a()\n    else:\n        b()\n    try:\n        a()\n    except ValueError:\n        b()\n',
  });
  const calls = fnById(out, 'app.py#main').calls;
  assert.equal(calls.length, 4);
  assert.notDeepEqual(calls[0].branch, calls[1].branch);
  assert.equal(calls[0].branch[0].split(':')[0], calls[1].branch[0].split(':')[0]);
  assert.notEqual(calls[2].branch[0].split(':')[1], calls[3].branch[0].split(':')[1]);
});

test('a workflow from wrapper call sites: steps in the order the entry calls them', async () => {
  const out = await scan({
    'llm.py': LLM + 'def ask(system, text):\n    return client.messages.create(model="m", max_tokens=9, system=system, messages=[{"role": "user", "content": text}])\n',
    'steps.py': 'from llm import ask\n\ndef classify(t):\n    return ask("Classify it.", t)\n\ndef extract(t):\n    return ask("Extract it.", t)\n',
    'pipeline.py': 'from steps import classify, extract\n\ndef run(t):\n    c = classify(t)\n    e = extract(t)\n    return c, e\n',
  });
  assert.deepEqual(flowLocs(out), [['run', ['pipeline.py:4', 'pipeline.py:5']]]);
  const flow = buildFlows(out, out.functions).flows[0];
  assert.equal(flow.name, 'Run');
  assert.deepEqual(flow.steps.map((s) => [s.name, s.function]), [['Classify', 'classify'], ['Extract', 'extract']]);
});

test('a router that picks one of two prompts is no workflow', async () => {
  const out = await scan({
    'app.py': LLM + 'def a(t):\n    return client.messages.create(model="m", max_tokens=9, system="A", messages=[{"role": "user", "content": "a"}])\n\n'
      + 'def b(t):\n    return client.messages.create(model="m", max_tokens=9, system="B", messages=[{"role": "user", "content": "b"}])\n\n'
      + 'def route(kind, t):\n    if kind == "a":\n        return a(t)\n    return b(t)\n\ndef route2(kind, t):\n    if kind == "a":\n        return a(t)\n    else:\n        return b(t)\n',
  });
  // route returns early from the if, so `b(t)` runs only when `a(t)` did not; route2 picks one arm
  assert.deepEqual(flowLocs(out), []);
  assert.equal(buildFlows(out, out.functions).standalone.length, 2);
});

test('LangGraph: the graph built at module level gives the order to the function that runs it', async () => {
  const out = await scan({
    'graph.py': 'from langgraph.graph import StateGraph, START, END\nfrom langchain_core.prompts import ChatPromptTemplate\nfrom langchain_anthropic import ChatAnthropic\n'
      + 'model = ChatAnthropic(model="m")\nA = ChatPromptTemplate.from_messages([("system", "First.")])\nB = ChatPromptTemplate.from_messages([("system", "Second.")])\n'
      + 'a_chain = A | model\nb_chain = B | model\n\n'
      + 'def first(s):\n    return {"x": a_chain.invoke(s)}\n\ndef second(s):\n    return {"y": b_chain.invoke(s)}\n\n'
      + 'g = StateGraph(dict)\ng.add_node("two", second)\ng.add_node("one", first)\ng.add_edge(START, "one")\ng.add_edge("one", "two")\ng.add_edge("two", END)\napp = g.compile()\n\n'
      + 'def run(q):\n    return app.invoke({"q": q})\n',
  });
  const run = fnById(out, 'graph.py#run');
  assert.deepEqual(run.frameworkOrder.map((o) => [o.kind, o.steps.map((s) => [s.name, s.calleeId])]), [
    ['langgraph', [['one', 'graph.py#first'], ['two', 'graph.py#second']]],
  ]);
  assert.deepEqual(flowLocs(out), [['run', ['graph.py:5', 'graph.py:6']]]);
  assert.equal(buildFlows(out, out.functions).flows[0].source, 'langgraph');
});

test('LangGraph: no order when the builder is used in a way the scanner cannot follow', async () => {
  const out = await scan({
    'graph.py': 'from langgraph.graph import StateGraph, START\n\ndef first(s):\n    return s\n\ndef add_more(g):\n    g.add_node("x", first)\n\n'
      + 'g = StateGraph(dict)\ng.add_node("one", first)\ng.add_edge(START, "one")\nadd_more(g)\napp = g.compile()\n\ndef run(q):\n    return app.invoke(q)\n',
  });
  assert.equal(fnById(out, 'graph.py#run').frameworkOrder, undefined);
});

test('CrewAI: Crew(tasks=[...]) orders the tasks, each with its agent; the builder\'s only caller is the entry', async () => {
  const out = await scan({
    'crew.py': 'from crewai import Agent, Crew, Task\n\ndef build():\n'
      + '    writer = Agent(role="Writer", goal="Write", backstory="Writes.")\n'
      + '    editor = Agent(role="Editor", goal="Edit", backstory="Edits.")\n'
      + '    edit = Task(description="Edit the draft.", expected_output="A clean draft.", agent=editor)\n'
      + '    draft = Task(description="Write a draft.", expected_output="A draft.", agent=writer)\n'
      + '    return Crew(agents=[writer, editor], tasks=[draft, edit])\n\n'
      + 'def run():\n    return build().kickoff()\n',
  });
  const order = fnById(out, 'crew.py#build').frameworkOrder[0];
  assert.equal(order.kind, 'crewai');
  assert.equal(order.builder, true);
  assert.deepEqual(order.steps.map((s) => [s.name, s.line, s.callAt.map((a) => a.line)]), [['draft', 7, [7, 4]], ['edit', 6, [6, 5]]]);
  const res = buildFlows(out, out.functions);
  assert.equal(res.flows.length, 1);
  assert.deepEqual(res.flows[0].entry, { file: 'crew.py', function: 'run', line: 10 });
  assert.equal(res.flows[0].name, 'Run');
  assert.deepEqual(res.flows[0].steps.map((s) => s.line), [7, 6]);
  assert.deepEqual(res.standalone, []);
});

test('CrewAI: a hierarchical crew has no order, and its agents and tasks stay standalone', async () => {
  const out = await scan({
    'crew.py': 'from crewai import Agent, Crew, Process, Task\n\ndef build():\n'
      + '    a = Agent(role="A", goal="G", backstory="B")\n'
      + '    t1 = Task(description="One.", expected_output="1", agent=a)\n'
      + '    t2 = Task(description="Two.", expected_output="2", agent=a)\n'
      + '    return Crew(agents=[a], tasks=[t1, t2], process=Process.hierarchical)\n',
  });
  assert.equal(fnById(out, 'crew.py#build').frameworkOrder, undefined);
  const res = buildFlows(out, out.functions);
  assert.deepEqual(res.flows, []);
  assert.equal(res.standalone.length, 3);
});

test('CrewAI: @CrewBase tasks run in the order their methods are defined', async () => {
  const out = await scan({
    'crew.py': 'from crewai import Agent, Crew, Task\nfrom crewai.project import CrewBase, agent, crew, task\n\n@CrewBase\nclass C:\n'
      + '    @task\n    def first(self) -> Task:\n        return Task(description="One.", expected_output="1")\n\n'
      + '    @task\n    def second(self) -> Task:\n        return Task(description="Two.", expected_output="2")\n\n'
      + '    @crew\n    def crew(self) -> Crew:\n        return Crew(agents=self.agents, tasks=self.tasks)\n\n'
      + 'def run():\n    return C().crew().kickoff()\n',
  });
  const res = buildFlows(out, out.functions);
  assert.equal(res.flows.length, 1);
  assert.equal(res.flows[0].entry.function, 'run');
  assert.deepEqual(res.flows[0].steps.map((s) => [s.name, s.function, s.line]), [['First', 'C.first', 8], ['Second', 'C.second', 12]]);
});
