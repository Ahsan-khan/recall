'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../../src/core/catalog.js');

const LANGS = ['python', 'javascript'];
const MATCH_KEYS = ['methodChain', 'callee', 'construct', 'eventObject', 'httpHosts'];
const KINDS = ['sdk', 'framework', 'http', 'event'];
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const DOTTED = /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;
const ARG_PATH = /^(?:\d+|[A-Za-z_$][A-Za-z0-9_$]*)(?:\[\*\])?(?:\.[A-Za-z_$][A-Za-z0-9_$]*(?:\[\*\])?)*$/;

/**
 * Picks the catalog entry for a call the way the header's precedence rule says: every matching
 * matcher competes, the one with more tokens wins, then the entry whose packages are imported,
 * then catalog order. `call` is { chain } (a method call), { callee, pkg } or { construct, pkg }.
 */
function resolve(list, call) {
  let best = null;
  list.forEach((entry, order) => {
    for (const m of catalog.matchersOf(entry)) {
      let ok = false;
      if (m.methodChain && call.chain) {
        const tail = call.chain.slice(-m.methodChain.length);
        ok = tail.length === m.methodChain.length && tail.every((t, i) => t === m.methodChain[i]);
        const receiverFrom = m.receiverFrom || entry.receiverFrom;
        if (ok && receiverFrom) ok = Boolean(call.receiverFrom && receiverFrom.includes(call.receiverFrom));
        if (ok && entry.requiresPackage) ok = Boolean(call.pkg && entry.packages.some((p) => catalog.importMatches(p, call.pkg, call.lang)));
      } else if ((m.callee && call.callee) || (m.construct && call.construct)) {
        const name = m.callee || m.construct;
        const want = call.callee || call.construct;
        ok = Boolean(m.callee) === Boolean(call.callee) && (want === name || want.endsWith('.' + name))
          && entry.packages.some((p) => catalog.importMatches(p, call.pkg, call.lang));
      }
      if (!ok) continue;
      const score = [catalog.specificity(m), call.pkg && entry.packages.some((p) => catalog.importMatches(p, call.pkg, call.lang)) ? 1 : 0, -order];
      if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && (score[1] > best.score[1]
        || (score[1] === best.score[1] && score[2] > best.score[2])))) best = { entry, score };
    }
  });
  return best && best.entry;
}

const slotArgs = (entry) => entry.slots.map((s) => s.arg);

test.describe('catalog shape', () => {
  test.it('exports version 1 with python and javascript entry lists', () => {
    assert.equal(catalog.version, 1);
    for (const lang of LANGS) assert.ok(Array.isArray(catalog[lang]) && catalog[lang].length > 0);
  });

  test.it('keeps helpers non-enumerable, so the data is plain JSON', () => {
    assert.deepEqual(Object.keys(catalog).filter((k) => typeof catalog[k] === 'function'), []);
    const json = JSON.parse(JSON.stringify(catalog));
    assert.deepEqual(json, structuredClone(catalog));
    for (const fn of ['entriesFor', 'matchersOf', 'specificity', 'importMatches', 'cloneCatalog']) assert.equal(typeof catalog[fn], 'function');
  });

  for (const lang of LANGS) {
    test.describe(`${lang} entries`, () => {
      const list = catalog[lang];
      test.it('have unique ids', () => {
        const ids = list.map((e) => e.id);
        assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
      });
      for (const entry of list) {
        test.it(`${entry.id} is well formed`, () => checkEntry(entry, lang));
      }
    });
  }
});

/**
 * Asserts every rule of the Entry shape documented in catalog.js.
 * @param {object} entry
 * @param {string} lang
 */
function checkEntry(entry, lang) {
  assert.match(entry.id, /^[a-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/);
  assert.equal(typeof entry.provider, 'string');
  assert.ok(entry.provider.length > 0);
  assert.ok(KINDS.includes(entry.kind), `kind ${entry.kind}`);
  assert.ok(typeof entry.label === 'string' && entry.label.length > 0);
  assert.ok(Array.isArray(entry.packages) && entry.packages.every((p) => typeof p === 'string' && p.length > 0));
  assert.ok(typeof entry.docs === 'string' && entry.docs.length > 0, 'docs (where the names were checked)');
  for (const m of catalog.matchersOf(entry)) checkMatcher(m);
  assert.equal(entry.kind === 'http', Boolean(entry.match.httpHosts), 'http entries match httpHosts and only they do');
  assert.equal(entry.kind === 'event', Boolean(entry.match.eventObject), 'event entries match eventObject and only they do');
  if (entry.kind !== 'http' && !entry.modelInputs) assert.ok(entry.packages.length > 0, 'SDK and framework entries name their packages');
  if (entry.modelInputs) assert.equal(entry.kind, 'event', 'declarative model inputs need no SDK import');
  assert.ok(Array.isArray(entry.slots) && entry.slots.length > 0, 'every entry says where its prompt is');
  assert.equal(entry.unsupported, undefined, 'unsupported frameworks live in the unsupported table (analyzers read an entry flag as file-wide)');
  for (const slot of entry.slots) checkSlot(slot, entry, lang);
  if (entry.modelArg !== undefined) {
    const alts = Array.isArray(entry.modelArg) ? entry.modelArg : [entry.modelArg];
    assert.ok(alts.every((a) => (Number.isInteger(a) && a >= 0) || (typeof a === 'string' && ARG_PATH.test(a))));
  }
  for (const flag of ['requiresPackage', 'requiresSlot', 'nestable']) {
    if (entry[flag] !== undefined) assert.equal(typeof entry[flag], 'boolean', flag);
  }
  if (entry.receiverFrom !== undefined) assert.ok(entry.receiverFrom.every((r) => DOTTED.test(r)));
  if (entry.objectArg !== undefined) {
    assert.equal(lang, 'javascript', 'objectArg is a JS rule');
    assert.ok(Number.isInteger(entry.objectArg) && entry.objectArg >= 0);
  }
  if (entry.dynamicDecorators !== undefined) assert.ok(entry.dynamicDecorators.every((d) => IDENT.test(d)));
  if (entry.providerByPackage !== undefined) assert.ok(Object.values(entry.providerByPackage).every((v) => typeof v === 'string'));
}

/**
 * @param {object} m
 */
function checkMatcher(m) {
  const keys = Object.keys(m).filter((k) => MATCH_KEYS.includes(k));
  assert.equal(keys.length, 1, `exactly one matcher key in ${JSON.stringify(m)}`);
  const extra = Object.keys(m).filter((k) => !MATCH_KEYS.includes(k) && k !== 'receiverFrom' && k !== 'objectArg');
  assert.deepEqual(extra, []);
  if (m.methodChain) assert.ok(m.methodChain.length > 0 && m.methodChain.every((t) => IDENT.test(t)));
  if (m.callee) assert.match(m.callee, DOTTED);
  if (m.construct) assert.match(m.construct, DOTTED);
  if (m.eventObject) assert.ok(typeof m.eventObject.key === 'string' && typeof m.eventObject.value === 'string');
  if (m.httpHosts) assert.ok(m.httpHosts.length > 0 && m.httpHosts.every((h) => /^[a-z0-9.-]+(:\d+)?$/.test(h)));
  if (m.receiverFrom) assert.ok(m.methodChain && m.receiverFrom.every((r) => DOTTED.test(r)));
}

/**
 * @param {object} slot
 * @param {object} entry
 * @param {string} lang
 */
function checkSlot(slot, entry, lang) {
  assert.ok((Number.isInteger(slot.arg) && slot.arg >= 0) || (typeof slot.arg === 'string' && ARG_PATH.test(slot.arg)), `arg ${slot.arg}`);
  assert.ok(typeof slot.role === 'string' && slot.role.length > 0);
  assert.ok(Object.prototype.hasOwnProperty.call(catalog.shapes, slot.shape), `shape ${slot.shape}`);
  if (slot.templateVars !== undefined) assert.ok(['braces', 'mustache', 'jinja2', 'adk', 'safe-format', 'crewai'].includes(slot.templateVars), slot.templateVars);
  if (slot.textRole !== undefined) {
    assert.ok(['text-or-messages', 'text-or-parts'].includes(slot.shape));
    assert.ok(['user', 'system'].includes(slot.textRole), 'the analyzers give plain text the user role (or the slot role)');
  }
  if (slot.role === '*') assert.ok(['messages', 'text-or-messages', 'text-or-parts'].includes(slot.shape), `role * needs a message shape in ${entry.id}`);
  if (slot.roleArg !== undefined) {
    assert.match(slot.roleArg, ARG_PATH);
    assert.notEqual(slot.role, '*', 'a roleArg slot names a fallback role');
  }
  if (entry.kind === 'http') assert.ok(String(slot.arg).startsWith('body.'), 'HTTP slots read the JSON body');
  if (lang === 'python' && typeof slot.arg === 'string') assert.ok(!/[A-Z]/.test(slot.arg.split('.')[0]) || entry.kind === 'http', `python keyword ${slot.arg}`);
}

test.describe('catalog tables', () => {
  test.it('describes every shape the entries use, including the SPEC four', () => {
    for (const s of ['text', 'text-or-blocks', 'messages', 'text-or-parts']) assert.ok(catalog.shapes[s]);
  });

  test.it('lists HTTP clients with a URL and a JSON body', () => {
    for (const lang of LANGS) {
      for (const client of catalog.http[lang]) {
        assert.ok(client.callee || client.methodChain);
        assert.ok(client.url !== undefined);
        assert.ok(client.body.length > 0 && client.body.every((b) => ['object', 'json-string'].includes(b.encoding)));
      }
    }
    const py = catalog.http.python.map((c) => c.callee || c.methodChain.join('.'));
    for (const name of ['requests.post', 'httpx.post', 'post']) assert.ok(py.includes(name), name);
    assert.ok(catalog.http.python.find((c) => c.methodChain && c.packages.includes('aiohttp')), 'aiohttp sessions');
    const js = catalog.http.javascript.map((c) => c.callee || c.methodChain.join('.'));
    for (const name of ['fetch', 'axios.post']) assert.ok(js.includes(name), name);
  });

  test.it('names the recognised-but-unsupported frameworks, DSPy first among them', () => {
    for (const lang of LANGS) {
      for (const g of catalog.unsupported[lang]) {
        assert.ok(g.packages.length && g.label && g.message);
      }
    }
    assert.ok(catalog.unsupported.python.some((g) => g.packages.includes('dspy')));
  });

  test.it("reports CrewAI's YAML config files (SPEC 3)", () => {
    const crew = catalog.configFiles.find((c) => c.packages.includes('crewai'));
    assert.ok(crew.patterns.includes('config/agents.yaml') && crew.patterns.includes('config/tasks.yaml'));
  });

  test.it('lists prompt registries whose prompts live outside the code', () => {
    for (const lang of LANGS) assert.ok(catalog.remoteSources[lang].every((r) => r.reason && (r.callee || r.methodChain)));
  });
});

test.describe('helpers', () => {
  test.it('importMatches: Python module prefixes, JS subpaths and scopes', () => {
    assert.equal(catalog.importMatches('langchain_core', 'langchain_core.prompts', 'python'), true);
    assert.equal(catalog.importMatches('langchain', 'langchain_core', 'python'), false);
    assert.equal(catalog.importMatches('google.genai', 'google.genai.types', 'python'), true);
    assert.equal(catalog.importMatches('@mastra/core', '@mastra/core/agent', 'javascript'), true);
    assert.equal(catalog.importMatches('ai', 'aiohttp', 'javascript'), false);
    assert.equal(catalog.importMatches('ai', 'ai/rsc', 'javascript'), true);
    assert.equal(catalog.importMatches('@langchain/*', '@langchain/core/prompts', 'typescript'), true);
    assert.equal(catalog.importMatches('@langchain/*', '@langchainx/core', 'javascript'), false);
  });

  test.it('entriesFor maps TypeScript to the javascript list', () => {
    assert.equal(catalog.entriesFor(catalog, 'typescript'), catalog.javascript);
    assert.equal(catalog.entriesFor(catalog, 'python'), catalog.python);
  });

  test.it('cloneCatalog returns an independent copy that still has the helpers', () => {
    const copy = catalog.cloneCatalog();
    copy.python[0].slots.push({ arg: 'x', role: 'x', shape: 'text' });
    copy.python[0].id = 'changed';
    assert.notEqual(catalog.python[0].id, 'changed');
    assert.equal(typeof copy.matchersOf, 'function');
    assert.deepEqual(Object.keys(copy), Object.keys(catalog));
  });

  test.it('specificity counts chain tokens and dotted parts', () => {
    assert.equal(catalog.specificity({ methodChain: ['a', 'b', 'c'] }), 3);
    assert.equal(catalog.specificity({ callee: 'ChatPromptTemplate.from_messages' }), 2);
    assert.equal(catalog.specificity({ construct: 'Agent' }), 1);
  });
});

test.describe('coverage of SPEC section 3 (both languages unless noted)', () => {
  const py = (chain, extra = {}) => resolve(catalog.python, { chain: chain.split('.'), lang: 'python', ...extra });
  const js = (chain, extra = {}) => resolve(catalog.javascript, { chain: chain.split('.'), lang: 'javascript', ...extra });
  const pyCall = (callee, pkg) => resolve(catalog.python, { callee, pkg, lang: 'python' });
  const pyNew = (construct, pkg) => resolve(catalog.python, { construct, pkg, lang: 'python' });
  const jsCall = (callee, pkg) => resolve(catalog.javascript, { callee, pkg, lang: 'javascript' });
  const jsNew = (construct, pkg) => resolve(catalog.javascript, { construct, pkg, lang: 'javascript' });
  const id = (entry) => entry && entry.id;

  test.it('Anthropic message batches are read inside requests[*].params, not skipped', () => {
    for (const lang of LANGS) {
      const batch = catalog[lang].find((e) => e.id === 'anthropic.messages.batches.create');
      assert.deepEqual(slotArgs(batch), ['requests[*].params.system', 'requests[*].params.messages']);
    }
    assert.equal(id(py('client.messages.batches.create')), 'anthropic.messages.batches.create');
  });

  test.it('Anthropic: messages.create / stream / parse, beta.messages.*, tool runner (system, messages)', () => {
    for (const chain of ['client.messages.create', 'client.messages.stream', 'client.messages.parse', 'client.beta.messages.create',
      'client.beta.messages.stream', 'client.beta.messages.parse', 'self.client.beta.messages.tool_runner', 'client.messages.with_raw_response.create']) {
      assert.equal(id(py(chain)), 'anthropic.messages.create', chain);
    }
    for (const chain of ['anthropic.messages.create', 'client.messages.stream', 'client.beta.messages.parse', 'client.beta.messages.toolRunner']) {
      assert.equal(id(js(chain)), 'anthropic.messages.create', chain);
    }
    assert.deepEqual(slotArgs(catalog.python.find((e) => e.id === 'anthropic.messages.create')), ['system', 'messages']);
    assert.deepEqual(slotArgs(catalog.javascript.find((e) => e.id === 'anthropic.messages.create')), ['system', 'messages']);
  });

  test.it('OpenAI chat completions: create / parse / stream, incl. beta; not mistaken for legacy completions', () => {
    for (const chain of ['client.chat.completions.create', 'client.chat.completions.parse', 'client.chat.completions.stream',
      'client.beta.chat.completions.parse', 'client.beta.chat.completions.stream']) {
      assert.equal(id(py(chain)), 'openai.chat.completions.create', chain);
      assert.equal(id(js(chain)), 'openai.chat.completions.create', chain);
    }
    assert.equal(id(js('openai.chat.completions.runTools')), 'openai.chat.completions.create');
    assert.equal(id(py('client.completions.create')), 'openai.completions.create');
    assert.equal(id(js('client.completions.create')), 'openai.completions.create');
  });

  test.it('OpenAI responses: create / stream / parse (instructions, input)', () => {
    for (const chain of ['client.responses.create', 'client.responses.stream', 'client.responses.parse']) {
      assert.equal(id(py(chain)), 'openai.responses.create', chain);
      assert.equal(id(js(chain)), 'openai.responses.create', chain);
    }
    const entry = catalog.python.find((e) => e.id === 'openai.responses.create');
    assert.ok(slotArgs(entry).includes('instructions') && slotArgs(entry).includes('input'));
  });

  test.it('OpenAI audio, assistants and realtime events', () => {
    assert.equal(id(py('client.audio.transcriptions.create')), 'openai.audio.transcriptions.create');
    assert.equal(id(js('client.audio.transcriptions.create')), 'openai.audio.transcriptions.create');
    for (const lang of LANGS) {
      const speech = catalog[lang].find((e) => e.id === 'openai.audio.speech.create');
      assert.deepEqual(slotArgs(speech).sort(), ['input', 'instructions']);
      const ev = (value) => catalog[lang].find((e) => e.match.eventObject && e.match.eventObject.value === value);
      assert.deepEqual(slotArgs(ev('session.update')), ['session.instructions', 'session.prompt']);
      assert.deepEqual(slotArgs(ev('response.create')), ['response.instructions', 'response.prompt', 'response.input']);
      for (const slot of [...ev('session.update').slots, ...ev('response.create').slots].filter((s) => s.arg.endsWith('.prompt'))) {
        assert.match(slot.remoteReason, /OpenAI dashboard/, 'a stored prompt reference is marked, never read as text');
      }
      assert.equal(ev('response.create').slots.find((s) => s.arg === 'response.input').shape, 'messages');
    }
    assert.equal(id(py('client.beta.assistants.create')), 'openai.beta.assistants.create');
    assert.equal(id(py('client.beta.assistants.update')), 'openai.beta.assistants.create');
    assert.equal(id(js('client.beta.assistants.update')), 'openai.beta.assistants.create');
    const update = catalog.matchersOf(catalog.javascript.find((e) => e.id === 'openai.beta.assistants.create')).find((m) => m.methodChain[1] === 'update');
    assert.equal(update.objectArg, 1, 'update(assistantId, { ... }) reads its options from argument 1');
  });

  test.it('OpenAI realtime sessions and calls, and Live sessions (checked in openai-python and openai-node, Oct 2026)', () => {
    const find = (lang, entryId) => catalog[lang].find((e) => e.id === entryId);
    assert.deepEqual(slotArgs(find('python', 'openai.realtime.client_secrets.create')), ['session.instructions', 'session.prompt']);
    assert.deepEqual(slotArgs(find('javascript', 'openai.realtime.clientSecrets.create')), ['session.instructions', 'session.prompt']);
    for (const lang of LANGS) {
      assert.deepEqual(slotArgs(find(lang, 'openai.realtime.calls.accept')), ['instructions', 'prompt']);
      assert.deepEqual(slotArgs(find(lang, 'openai.live.create')), ['session.instructions', 'session.input']);
      assert.equal(find(lang, 'openai.live.create').modelArg, 'session.model');
      assert.deepEqual(slotArgs(find(lang, 'openai.live.sessions.accept')), ['session.instructions']);
      assert.deepEqual(slotArgs(find(lang, 'openai.completions.create')), ['prompt', 'suffix']);
    }
    assert.equal(find('javascript', 'openai.live.sessions.accept').objectArg, 1, 'accept(sessionID, { session })');
    assert.equal(id(py('client.live.create', { pkg: 'openai' })), 'openai.live.create');
    assert.equal(py('client.live.create', { pkg: 'something_else' }), null, 'a generic chain needs the openai import');
    assert.equal(id(js('client.live.sessions.accept', { pkg: 'openai' })), 'openai.live.sessions.accept');
    assert.equal(id(js('client.realtime.calls.accept')), 'openai.realtime.calls.accept');
  });

  test.it('Anthropic Managed Agents session events: user.message, system.message, user.define_outcome', () => {
    for (const lang of LANGS) {
      const ev = (value) => catalog[lang].find((e) => e.match.eventObject && e.match.eventObject.value === value);
      assert.deepEqual(ev('user.message').slots.map((s) => [s.arg, s.role]), [['content', 'user']]);
      assert.deepEqual(ev('system.message').slots.map((s) => [s.arg, s.role]), [['content', 'system']]);
      const outcome = ev('user.define_outcome');
      assert.deepEqual(slotArgs(outcome), ['description', 'rubric.content', 'rubric.file_id']);
      assert.match(outcome.slots[2].remoteReason, /uploaded file/);
      for (const value of ['user.message', 'system.message', 'user.define_outcome']) {
        assert.equal(ev(value).requiresPackage, true, `${value} is too generic to trust without the anthropic import`);
        assert.equal(ev(value).provider, 'anthropic');
      }
    }
  });

  test.it("OpenAI threads.messages.create is OpenAI's, not Anthropic's messages.create", () => {
    assert.equal(id(py('client.beta.threads.messages.create')), 'openai.beta.threads.messages.create');
    assert.equal(id(js('client.beta.threads.messages.create')), 'openai.beta.threads.messages.create');
  });

  test.it('OpenAI Agents SDK: Agent(instructions=...)', () => {
    assert.equal(id(pyNew('Agent', 'agents')), 'openai.agents.Agent');
    assert.equal(id(jsNew('Agent', '@openai/agents')), 'openai.agents.Agent');
    assert.equal(id(pyCall('Runner.run_sync', 'agents')), 'openai.agents.Runner.run');
  });

  test.it('Google genai: generate_content (+stream), chats.create (contents, config.system_instruction)', () => {
    for (const chain of ['client.models.generate_content', 'client.models.generate_content_stream', 'client.aio.models.generate_content']) {
      assert.equal(id(py(chain)), 'google.genai.models.generate_content', chain);
    }
    for (const chain of ['ai.models.generateContent', 'ai.models.generateContentStream']) assert.equal(id(js(chain)), 'google.genai.models.generateContent', chain);
    assert.equal(id(py('client.chats.create')), 'google.genai.chats.create');
    assert.equal(id(js('ai.chats.create')), 'google.genai.chats.create');
    assert.ok(slotArgs(catalog.python.find((e) => e.id === 'google.genai.models.generate_content')).includes('config.system_instruction'));
    assert.ok(slotArgs(catalog.javascript.find((e) => e.id === 'google.genai.models.generateContent')).includes('config.systemInstruction'));
  });

  test.it('Google legacy: GenerativeModel(system_instruction=...) and generate_content', () => {
    assert.equal(id(pyNew('genai.GenerativeModel', 'google.generativeai')), 'google.generativeai.GenerativeModel');
    assert.equal(id(py('model.generate_content', { receiverFrom: 'GenerativeModel', pkg: 'google.generativeai' })), 'google.generativeai.generate_content');
    assert.equal(id(js('genAI.getGenerativeModel', { pkg: '@google/generative-ai' })), 'google.generativeai.getGenerativeModel');
    assert.equal(id(js('model.generateContent', { receiverFrom: 'getGenerativeModel', pkg: '@google/generative-ai' })), 'google.generativeai.generateContent');
  });

  test.it('LiteLLM (Python): completion / acompletion (messages)', () => {
    assert.equal(id(pyCall('litellm.completion', 'litellm')), 'litellm.completion');
    assert.equal(id(pyCall('acompletion', 'litellm')), 'litellm.completion');
  });

  test.it('LangChain and LangGraph templates, messages and agents', () => {
    const pyLc = 'langchain_core.prompts';
    assert.equal(id(pyCall('ChatPromptTemplate.from_messages', pyLc)), 'langchain.ChatPromptTemplate.from_messages');
    assert.equal(id(pyCall('ChatPromptTemplate.from_template', pyLc)), 'langchain.ChatPromptTemplate.from_template');
    assert.equal(id(pyCall('PromptTemplate.from_template', 'langchain.prompts')), 'langchain.PromptTemplate.from_template');
    assert.equal(id(pyNew('PromptTemplate', pyLc)), 'langchain.PromptTemplate');
    for (const [cls, expected] of [['SystemMessage', 'langchain.SystemMessage'], ['HumanMessage', 'langchain.HumanMessage'], ['AIMessage', 'langchain.AIMessage']]) {
      assert.equal(id(pyNew(cls, 'langchain_core.messages')), expected);
      assert.equal(id(jsNew(cls, '@langchain/core/messages')), expected);
    }
    assert.equal(id(pyCall('SystemMessagePromptTemplate.from_template', pyLc)), 'langchain.SystemMessagePromptTemplate.from_template');
    assert.equal(id(pyCall('HumanMessagePromptTemplate.from_template', pyLc)), 'langchain.HumanMessagePromptTemplate.from_template');
    assert.equal(id(pyCall('create_react_agent', 'langgraph.prebuilt')), 'langgraph.create_react_agent');
    assert.equal(id(pyCall('create_agent', 'langchain.agents')), 'langchain.create_agent');
    assert.ok(slotArgs(catalog.python.find((e) => e.id === 'langgraph.create_react_agent')).includes('prompt'));
    assert.ok(slotArgs(catalog.python.find((e) => e.id === 'langchain.create_agent')).includes('system_prompt'));
    assert.equal(id(jsCall('ChatPromptTemplate.fromMessages', '@langchain/core/prompts')), 'langchain.ChatPromptTemplate.fromMessages');
    assert.equal(id(jsCall('ChatPromptTemplate.fromTemplate', '@langchain/core/prompts')), 'langchain.ChatPromptTemplate.fromTemplate');
    assert.equal(id(jsCall('PromptTemplate.fromTemplate', '@langchain/core/prompts')), 'langchain.PromptTemplate.fromTemplate');
    assert.equal(id(jsNew('PromptTemplate', '@langchain/core/prompts')), 'langchain.PromptTemplate');
    assert.equal(id(jsCall('createReactAgent', '@langchain/langgraph/prebuilt')), 'langgraph.createReactAgent');
    assert.equal(id(jsCall('createAgent', 'langchain')), 'langchain.createAgent');
    assert.ok(slotArgs(catalog.javascript.find((e) => e.id === 'langchain.createAgent')).includes('systemPrompt'));
  });

  test.it("LangChain .invoke counts only on a chat model built in the code", () => {
    for (const cls of ['ChatOpenAI', 'ChatAnthropic', 'ChatGoogleGenerativeAI', 'init_chat_model']) {
      assert.equal(id(py('llm.invoke', { receiverFrom: cls, pkg: 'langchain_openai' })), 'langchain.chat_model.invoke', cls);
    }
    assert.equal(id(js('model.invoke', { receiverFrom: 'ChatOpenAI', pkg: '@langchain/openai' })), 'langchain.chat_model.invoke');
    assert.equal(py('chain.invoke', { receiverFrom: 'something_else', pkg: 'langchain_core' }), null);
    assert.equal(py('llm.invoke', { pkg: 'langchain_core' }), null);
  });

  test.it('LlamaIndex: PromptTemplate, ChatMessage, system_prompt on chat engines and agents', () => {
    assert.equal(id(pyNew('PromptTemplate', 'llama_index.core')), 'llamaindex.PromptTemplate');
    assert.equal(id(pyNew('ChatMessage', 'llama_index.core.llms')), 'llamaindex.ChatMessage');
    assert.equal(id(pyNew('FunctionAgent', 'llama_index.core.agent.workflow')), 'llamaindex.system_prompt');
    assert.equal(id(pyCall('SimpleChatEngine.from_defaults', 'llama_index.core.chat_engine')), 'llamaindex.system_prompt');
    assert.equal(id(py('index.as_chat_engine', { pkg: 'llama_index.core' })), 'llamaindex.system_prompt');
    const rich = pyNew('RichPromptTemplate', 'llama_index.core.prompts');
    assert.ok(rich.slots.every((s) => s.templateVars === 'jinja2'), 'Jinja {{ var }} is never read as f-string braces');
    assert.equal(id(jsNew('PromptTemplate', 'llamaindex')), 'llamaindex.PromptTemplate');
    assert.equal(id(jsCall('agent', '@llamaindex/workflow')), 'llamaindex.systemPrompt');
    assert.equal(id(jsNew('ContextChatEngine', 'llamaindex')), 'llamaindex.systemPrompt');
    assert.ok(slotArgs(catalog.javascript.find((e) => e.id === 'llamaindex.systemPrompt')).includes('systemPrompt'));
  });

  test.it('CrewAI (Python): Agent(role, goal, backstory) and Task(description, expected_output)', () => {
    const agent = pyNew('Agent', 'crewai');
    assert.equal(id(agent), 'crewai.Agent');
    for (const arg of ['role', 'goal', 'backstory']) assert.ok(slotArgs(agent).includes(arg));
    assert.deepEqual(slotArgs(pyNew('Task', 'crewai')), ['description', 'expected_output']);
  });

  test.it('Pydantic AI (Python): Agent(system_prompt, instructions) and decorated dynamic parts', () => {
    const agent = pyNew('Agent', 'pydantic_ai');
    assert.equal(id(agent), 'pydantic_ai.Agent');
    assert.deepEqual(slotArgs(agent).sort(), ['instructions', 'system_prompt']);
    assert.deepEqual(agent.dynamicDecorators.sort(), ['instructions', 'system_prompt']);
  });

  test.it('Vercel AI SDK (JS): generateText / streamText / generateObject / streamObject and Agent', () => {
    for (const fn of ['generateText', 'streamText']) assert.equal(id(jsCall(fn, 'ai')), 'vercel.generateText', fn);
    for (const fn of ['generateObject', 'streamObject']) assert.equal(id(jsCall(fn, 'ai')), 'vercel.generateObject', fn);
    const entry = catalog.javascript.find((e) => e.id === 'vercel.generateText');
    for (const arg of ['system', 'prompt', 'messages']) assert.ok(slotArgs(entry).includes(arg));
    for (const cls of ['Agent', 'Experimental_Agent', 'ToolLoopAgent']) assert.equal(id(jsNew(cls, 'ai')), 'vercel.Agent', cls);
    const agent = catalog.javascript.find((e) => e.id === 'vercel.Agent');
    assert.deepEqual(slotArgs(agent).sort(), ['instructions', 'system']);
  });

  test.it('Mastra (JS): new Agent({ instructions })', () => {
    const agent = jsNew('Agent', '@mastra/core/agent');
    assert.equal(id(agent), 'mastra.Agent');
    assert.ok(slotArgs(agent).includes('instructions'));
  });

  test.it('Raw HTTP to the OpenAI, Anthropic and Gemini hosts reads messages, system, instructions, input, contents, prompt', () => {
    for (const lang of LANGS) {
      const http = catalog[lang].filter((e) => e.kind === 'http');
      const hosts = http.flatMap((e) => e.match.httpHosts);
      for (const host of ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com']) assert.ok(hosts.includes(host), host);
      const keys = new Set(http.flatMap((e) => e.slots.map((s) => s.arg.split('.')[1])));
      for (const key of ['messages', 'system', 'instructions', 'input', 'contents', 'prompt']) assert.ok(keys.has(key), key);
    }
  });
});
