/* Iris renderer: the workflow board's model (swimlanes), built from an inventory.
 *
 * Pure functions, no DOM. Home is a map: each workflow (inventory.flows) is a line of step
 * nodes in run order; below come Standalone (inventory.standalone), Other prompts (anything
 * else, grouped by file, plus the places the scanner couldn't read) and In tests
 * (inventory.testCalls). Until the core provides flows, every prompt outside test files is an
 * Other prompt, grouped by file. Nothing here invents an order: a step is on a line only
 * because the core listed it there.
 *
 * In the page it sets window.RCMapModel; under Node it is required by the tests.
 */
(function (root) {
  'use strict';

  const L = typeof module === 'object' && module.exports ? require('./logic.js') : root.RCLogic;

  // Short provider names, lower case, for the mono line under a node.
  const PROVIDER_SHORT = { google: 'gemini', 'google-genai': 'gemini', gemini: 'gemini', 'vercel-ai': 'ai-sdk', 'aws-bedrock': 'bedrock', pydantic_ai: 'pydantic-ai' };

  // Issue kinds that mark a place the scanner couldn't read (shown as "couldn't read" nodes).
  // reader-extra is informational (Claude didn't list a call the scanner read), so it is not one.
  const UNREAD_KINDS = new Set(['unresolved-call', 'possible-call', 'reader-missed', 'parse-error', 'read-error', 'unsupported']);

  // Section labels of the prompt panel, in the editor's short words.
  const SECTION_LABELS = {
    system: 'System', developer: 'Developer', user: 'User', human: 'User', assistant: 'Assistant', ai: 'Assistant',
    model: 'Assistant', instructions: 'Instructions', input: 'Input', template: 'Template', prompt: 'Prompt',
    role: 'Role', goal: 'Goal', backstory: 'Backstory', description: 'Task', expected_output: 'Expected output',
    tool: 'Tool result', function: 'Function result',
  };

  /**
   * Whether a path is a test file, by the contract's rule: a tests/, test/, __tests__/ or spec/
   * folder, *.test.*, *.spec.*, test_*.py or *_test.py.
   * @param {string} file  a slash path relative to the project
   * @returns {boolean}
   */
  function isTestFile(file) {
    const f = String(file || '');
    const name = f.slice(f.lastIndexOf('/') + 1);
    return /(^|\/)(tests?|__tests__|spec)\//.test(f) || /\.(test|spec)\.[^.]+$/.test(name) || /^test_.*\.py$/.test(name) || /_test\.py$/.test(name);
  }

  /**
   * The provider of a call in short lower-case words ("openai", "gemini", "ai-sdk").
   * @param {object} call
   * @returns {string}
   */
  function providerShort(call) {
    const p = String((call && call.api && call.api.provider) || '').toLowerCase();
    return PROVIDER_SHORT[p] || p || 'unknown';
  }

  function discoveryOf(call) {
    const value = call && call.analysis && call.analysis.discovery;
    return value && typeof value === 'object' ? value : null;
  }

  function isPossibleDiscovery(call) {
    const discovery = discoveryOf(call);
    return Boolean(discovery && (discovery.confidence === 'possible' || discovery.sourceChecked !== true));
  }

  // A speculative reading cannot restrict an independently grounded reading of
  // the same bytes. Ordinary readonly transforms still participate in edit locks.
  function editLockRecords(records) {
    return (records || []).filter((call) => !isPossibleDiscovery(call));
  }

  // A request can use imported prompt definitions. Save destinations come from
  // editable literal pieces, never from the request's own file alone.
  function promptSourceFiles(call, locks) {
    if (!call) return { sourceFiles: [], editableFiles: [] };
    const sourceFiles = new Set();
    const editableFiles = new Set();
    const pieces = L.piecesOf(call, locks);
    for (const { seg, part, index } of L.segmentsOf(call)) {
      if (seg.type !== 'text' || !seg.source || typeof seg.source.file !== 'string' || !seg.source.file) continue;
      sourceFiles.add(seg.source.file);
      const piece = L.pieceAt(pieces, seg, part, index);
      if (!isPossibleDiscovery(call) && seg.editable && seg.source.literal && piece && !piece.locked) editableFiles.add(seg.source.file);
    }
    return { sourceFiles: [...sourceFiles], editableFiles: [...editableFiles] };
  }

  function promptName(call) {
    const discovery = discoveryOf(call);
    return call.name || (discovery && typeof discovery.title === 'string' && discovery.title.trim()) || 'Prompt';
  }

  function discoveryCoverage(inventory) {
    const discovery = inventory && inventory.discovery;
    if (!discovery || typeof discovery !== 'object') return null;
    const count = (key) => Number.isInteger(discovery[key]) && discovery[key] >= 0 ? discovery[key] : 0;
    const state = ['complete', 'partial', 'disabled', 'unavailable', 'reused'].includes(discovery.state) ? discovery.state : 'unavailable';
    return { state, totalFiles: count('totalFiles'), reviewedFiles: count('reviewedFiles'), totalChunks: count('totalChunks'),
      reviewedChunks: count('reviewedChunks'), cachedChunks: count('cachedChunks'), contextLimited: discovery.contextLimited === true,
      message: typeof discovery.message === 'string' ? discovery.message : '',
      files: Array.isArray(discovery.files) ? discovery.files.filter((f) => f && typeof f.file === 'string') : [] };
  }

  /**
   * A prompt part's section label (System, User, Assistant...).
   * @param {{role?: string, slot?: string}} part
   * @returns {string}
   */
  function sectionLabel(part) {
    const role = String((part && part.role) || '');
    if (Object.prototype.hasOwnProperty.call(SECTION_LABELS, role.toLowerCase())) return SECTION_LABELS[role.toLowerCase()];
    return L.roleLabel(role, part && part.slot);
  }

  /**
   * The state a call's node shows, from the real verification and the scanner's reading:
   * 'bad' couldn't read (no text readable), 'look' the readers disagree, 'ok' double-checked,
   * 'pending' being checked, 'error' the check failed, 'new' not checked yet.
   * @param {object} call
   * @returns {'bad'|'look'|'ok'|'pending'|'error'|'new'}
   */
  function callState(call) {
    if (call && call.prompt && call.prompt.status === 'unresolved') return 'bad';
    const v = L.verifyState(call);
    if (v === 'mismatch') return 'look';
    if (v === 'verified') return 'ok';
    if (v === 'pending') return 'pending';
    if (v === 'error') return 'error';
    return 'new';
  }

  /**
   * The state of an item (a call, or a place the scanner couldn't read).
   * @param {object} item
   * @returns {string}
   */
  function itemState(item) {
    return item.kind === 'issue' ? 'bad' : callState(item.call);
  }

  /**
   * The state a node (a step, possibly with several calls) shows: couldn't read first, then
   * needs a look, else normal.
   * @param {{items: object[]}} step
   * @returns {'bad'|'look'|'ok'}
   */
  function stepState(step) {
    const states = step.items.map(itemState);
    if (states.includes('bad')) return 'bad';
    if (states.includes('look')) return 'look';
    return 'ok';
  }

  /**
   * The opening words of a prompt for a tooltip: its first sentence, values shown as {expr}.
   * Null when the prompt starts with nothing readable.
   * @param {object} call
   * @param {number} [max]
   * @returns {string|null}
   */
  function firstLine(call, max = 96) {
    let text = '';
    for (const part of (call && call.prompt && call.prompt.parts) || []) {
      for (const seg of part.segments || []) {
        if (seg.type === 'text') text += seg.value;
        else if (seg.type === 'placeholder') text += `{${seg.expr}}`;
        else text += ' … ';
      }
      if (text.trim()) break;
    }
    const flat = text.split('\n').filter((l) => !/^\s*#/.test(l)).join(' ').replace(/\s+/g, ' ').trim();
    if (!flat || flat === '…') return null;
    const sentence = flat.split(/(?<=[.!?])\s/)[0];
    const chars = Array.from(sentence);
    return chars.length > max ? chars.slice(0, max - 1).join('').replace(/\s\S*$/, '') + '…' : sentence;
  }

  // Provider marks: the providers with their own hue on the board (styles.css --pv-<key>);
  // every other provider gets the quiet "other" mark.
  const PROVIDER_MARKS = new Set(['openai', 'anthropic', 'gemini', 'langchain', 'llamaindex', 'crewai', 'litellm']);

  /**
   * The provider mark key of a short provider name: one of PROVIDER_MARKS, else 'other'.
   * @param {string} short  from providerShort
   * @returns {string}
   */
  function providerKey(short) {
    const k = String(short || '').toLowerCase().replace(/[s_]/g, '-');
    if (k === 'llama-index') return 'llamaindex';
    return PROVIDER_MARKS.has(k) ? k : 'other';
  }

  /**
   * The number of step columns on the board: the longest workflow's step count (at least 1).
   * @param {object} m  from buildModel
   * @returns {number}
   */
  function boardColumns(m) {
    return Math.max(1, ...((m && m.flows) || []).map((g) => g.steps.length));
  }

  /**
   * Where the arrow keys move on the board. Lanes are lists of card centres ({x, y}); Left and
   * Right stay in the lane (and stop at its ends), Up and Down go to the nearest lane above or
   * below that has cards, to the card nearest the current one.
   * @param {Array<Array<{x: number, y: number}>>} lanes
   * @param {number} li  current lane
   * @param {number} ci  current card in that lane
   * @param {'ArrowLeft'|'ArrowRight'|'ArrowUp'|'ArrowDown'} key
   * @returns {{lane: number, card: number}}
   */
  function boardMove(lanes, li, ci, key) {
    const lane = lanes[li] || [];
    if (key === 'ArrowRight') return { lane: li, card: Math.min(lane.length - 1, ci + 1) };
    if (key === 'ArrowLeft') return { lane: li, card: Math.max(0, ci - 1) };
    const step = key === 'ArrowDown' ? 1 : -1;
    let to = li + step;
    while (to >= 0 && to < lanes.length && !lanes[to].length) to += step;
    if (to < 0 || to >= lanes.length) return { lane: li, card: ci };
    const at = lane[ci] || { x: 0, y: 0 };
    let best = 0;
    let score = Infinity;
    lanes[to].forEach((p, k) => {
      const s = Math.abs(p.x - at.x) + Math.abs(p.y - at.y) * 0.5;
      if (s < score - 0.5) { score = s; best = k; }
    });
    return { lane: to, card: best };
  }

  /**
   * Builds the map from an inventory.
   * @param {object} inv  an Inventory, with flows, standalone and testCalls when the core gives them
   * @returns {{groups: object[], flows: object[], items: object[], byId: Map<string, object>, shares: Map<string, Set<string>>, hasFlows: boolean}}
   */
  function buildModel(inv) {
    const calls = (inv && inv.calls) || [];
    const templates = (inv && inv.templates) || [];
    const byCall = new Map(calls.concat(templates).map((c) => [c.id, c]));
    const used = new Set();
    const items = [];
    const byId = new Map();
    const take = (id) => {
      if (!byCall.has(id) || used.has(id)) return null;
      used.add(id);
      return byCall.get(id);
    };
    const mkItem = (call, extra) => {
      const it = Object.assign({ id: call.id, kind: 'call', call, name: call.name || 'Prompt', provider: providerShort(call), file: call.file, line: call.line }, extra);
      if (discoveryOf(call)) it.name = promptName(call);
      byId.set(it.id, it);
      return it;
    };

    const flows = [];
    for (const f of Array.isArray(inv && inv.flows) ? inv.flows : []) {
      const g = { id: 'flow:' + (f.id || f.name), kind: 'flow', name: f.name || 'Workflow', entry: f.entry || null, source: f.source || 'calls', steps: [] };
      for (const s of f.steps || []) {
        const step = { id: '', name: s.name, fn: s.function || '', file: s.file, line: s.line, group: g, items: [] };
        for (const cid of s.callIds || []) {
          const call = take(cid);
          if (call) step.items.push(mkItem(call, { name: s.name || call.name, step, group: g, version: step.items.length }));
        }
        if (step.items.length) g.steps.push(step);
      }
      g.steps.forEach((st, i) => { st.no = i + 1; st.count = g.steps.length; st.id = `${g.id}#${i}`; });
      if (g.steps.length) flows.push(g);
    }

    const loose = (id, kind, name) => ({ id, kind, name, steps: [], files: [] });
    const standalone = loose('standalone', 'standalone', 'Standalone');
    const other = loose('other', 'other', 'Other prompts');
    const tests = loose('tests', 'tests', 'In tests');
    const sources = loose('templates', 'templates', 'Source templates');
    const addLoose = (g, it) => {
      const step = { id: `${g.id}#${g.steps.length}`, name: it.name, fn: '', file: it.file, line: it.line, group: g, items: [it], no: g.steps.length + 1 };
      it.step = step;
      it.group = g;
      g.steps.push(step);
    };
    for (const cid of Array.isArray(inv && inv.standalone) ? inv.standalone : []) {
      const call = take(cid);
      if (call) addLoose(standalone, mkItem(call));
    }
    const testIds = Array.isArray(inv && inv.testCalls) ? inv.testCalls : null;
    for (const cid of testIds || []) {
      const call = take(cid);
      if (call) addLoose(tests, mkItem(call));
    }
    // Everything left: test files go to In tests when the core didn't list tests; the rest are
    // Other prompts, with the places the scanner couldn't read, in file order.
    const rest = [];
    for (const call of calls) {
      if (used.has(call.id)) continue;
      used.add(call.id);
      if (!testIds && isTestFile(call.file)) addLoose(tests, mkItem(call));
      else rest.push(mkItem(call));
    }
    ((inv && inv.issues) || []).forEach((issue, index) => {
      if (!UNREAD_KINDS.has(issue.kind) || (issue.callId && byCall.has(issue.callId))) return;
      const it = { id: `issue:${index}`, kind: 'issue', issue, name: L.issueTitle(issue.kind), provider: `line ${issue.line}`, file: issue.file, line: issue.line };
      byId.set(it.id, it);
      if (isTestFile(issue.file)) addLoose(tests, it);
      else rest.push(it);
    });
    rest.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
    for (const it of rest) {
      let fg = other.files[other.files.length - 1];
      if (!fg || fg.file !== it.file) { fg = { file: it.file, steps: [] }; other.files.push(fg); }
      addLoose(other, it);
      fg.steps.push(it.step);
    }

    for (const template of templates) addLoose(sources, mkItem(template));

    const groups = flows.concat([sources, standalone, other, tests].filter((g) => g.steps.length));
    for (const g of groups) for (const s of g.steps) for (const it of s.items) items.push(it);
    const shares = new Map();
    for (const it of items) {
      const set = new Set();
      if (it.kind === 'call') {
        for (const { seg } of L.segmentsOf(it.call)) for (const id of seg.sharedBy || []) if (id !== it.id && byId.has(id)) set.add(id);
      }
      shares.set(it.id, set);
    }
    const promptItems = items.filter((it) => it.kind === 'call' && !isTestItem(it) && hasPromptText(it.call));
    const promptIds = new Set(promptItems.map((it) => it.id));
    const promptFlows = flows.map((g) => ({ ...g, steps: g.steps.map((s) => ({ ...s, items: s.items.filter((it) => promptIds.has(it.id) && !isPossibleDiscovery(it.call)) })).filter((s) => s.items.length) }))
      .filter((g) => g.steps.length >= 2);
    for (const g of promptFlows) g.steps.forEach((s, i) => { s.no = i + 1; s.count = g.steps.length; });
    const detailItems = items.filter((it) => !promptIds.has(it.id));
    const connections = ((inv && inv.connections) || []).filter((e) => byId.has(e.from) && byId.has(e.to));
    const model = { groups, flows, items, byId, shares, promptItems, promptFlows, detailItems, connections, hasFlows: Array.isArray(inv && inv.flows) };
    model.overview = buildOverview(model);
    return model;
  }

  function isTestItem(item) {
    return isTestFile(item.file) || Boolean(item.group && item.group.kind === 'tests');
  }

  // An unknown request body is a scan result, not recovered prompt text. Keep it
  // available in Scan details, with its original reason, instead of naming it a prompt.
  function hasPromptText(call) {
    if (discoveryOf(call)) return true;
    if (call && call.analysis && call.analysis.kind === 'model-input' && call.prompt.parts.length) return true;
    return ((call && call.prompt && call.prompt.parts) || []).some((p) => (p.segments || []).some((s) =>
      s.type === 'text' ? Boolean(String(s.value || '').trim()) : s.type === 'placeholder' || (s.type === 'dynamic' && p.role && p.role !== '*')));
  }

  /** Group prompts by their real source file; only the core's flows get arrows. */
  function promptGroups(model, view) {
    const byFile = (items, prefix) => {
      const files = new Map();
      for (const it of items.slice().sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
        if (!files.has(it.file)) files.set(it.file, { id: `${prefix}:${it.file}`, kind: 'file', name: it.file, steps: [] });
        const g = files.get(it.file);
        g.steps.push({ id: `${g.id}#${g.steps.length}`, name: it.name, no: g.steps.length + 1, items: [it] });
      }
      return [...files.values()];
    };
    if (view === 'details') {
      const testItems = model.detailItems.filter(isTestItem);
      const tests = testItems.length ? [{ id: 'tests', kind: 'tests', name: 'In tests',
        steps: testItems.map((it, i) => ({ id: `tests#${i}`, name: it.name, no: i + 1, items: [it] })) }] : [];
      return byFile(model.detailItems.filter((it) => !isTestItem(it)), 'details').concat(tests);
    }
    if (view === 'sources') return byFile(model.promptItems.filter((it) => it.call.sourceOnly), 'sources');
    if (view === 'all') return byFile(model.promptItems, 'prompts');
    const inFlow = new Set(model.promptFlows.flatMap((g) => g.steps.flatMap((s) => s.items.map((it) => it.id))));
    return model.promptFlows.concat(byFile(model.promptItems.filter((it) => !inFlow.has(it.id)), 'prompts'));
  }

  function libraryGroups(model, query = '') {
    const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
    return promptGroups(model, 'workflows').map((g) => {
      const file = g.kind === 'file' ? g.name : '';
      const stem = file.split('/').pop().replace(/\.[^.]+$/, '');
      const title = g.kind === 'file' ? stem.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : g.name;
      const list = g.steps.flatMap((s) => s.items).filter((it) => words.every((w) =>
        `${title} ${it.name} ${it.file} ${(discoveryOf(it.call) || {}).summary || ''}`.toLowerCase().includes(w) || L.callMatches(it.call, w)));
      return { id: g.id, name: title, items: list, flow: g.kind === 'flow' };
    }).filter((g) => g.items.length);
  }

  function readableSectionLabel(part) {
    return ({ system: 'Rules for the AI', developer: 'Additional instructions', user: 'Message sent to the AI', human: 'Message sent to the AI',
      assistant: 'Earlier AI reply', ai: 'Earlier AI reply', model: 'Earlier AI reply', tool: 'Information from a tool', function: 'Information from a tool',
      instructions: 'Rules for the AI', input: 'Information sent to the AI', template: 'Prompt text', prompt: 'Prompt text', negative_prompt: 'What the image should avoid' })[part.role] || sectionLabel(part);
  }

  /** Jobs are code-established flows or request-owning functions, never source-file groups. */
  function buildOverview(model) {
    const possible = model.promptItems.filter((it) => isPossibleDiscovery(it.call));
    const definitions = model.promptItems.filter((it) => it.call.sourceOnly && !isPossibleDiscovery(it.call));
    const requests = model.promptItems.filter((it) => !it.call.sourceOnly && !isPossibleDiscovery(it.call));
    const byId = new Map(requests.map((it) => [it.id, it]));
    const claimed = new Set();
    const jobs = [];
    const excerpt = (items) => {
      for (const it of items) {
        const parts = it.call.prompt.parts || [];
        const rules = parts.filter((p) => ['system', 'developer', 'instructions', 'prompt'].includes(p.role));
        const line = firstLine({ prompt: { parts: rules.length ? rules : parts } }, 180);
        if (line) return line;
      }
      return null;
    };
    for (const flow of model.promptFlows) {
      const steps = flow.steps.map((s) => ({ name: s.name, callIds: s.items.map((it) => it.id).filter((id) => byId.has(id)) }))
        .filter((s) => s.callIds.length);
      if (steps.length < 2) continue;
      const callIds = [...new Set(steps.flatMap((s) => s.callIds))];
      callIds.forEach((id) => claimed.add(id));
      const list = callIds.map((id) => byId.get(id));
      jobs.push({ id: flow.id, name: flow.name, kind: 'sequence', steps, callIds, excerpt: excerpt(list), summary: discoverySummary(list), sharedWith: [] });
    }
    const owners = new Map();
    for (const it of requests) {
      if (claimed.has(it.id)) continue;
      const owner = it.call.enclosing;
      const analysis = it.call.analysis;
      const key = analysis && analysis.kind === 'model-input' ? `image:${analysis.graph || it.file + ':' + (owner && owner.qualname || '')}`
        : owner && ['function', 'method'].includes(owner.kind) ? `${it.file}\0${owner.qualname || owner.name}` : it.id;
      if (!owners.has(key)) owners.set(key, []);
      owners.get(key).push(it);
    }
    for (const list of owners.values()) {
      const first = list[0];
      const image = first.call.analysis && first.call.analysis.kind === 'model-input';
      jobs.push({ id: 'job:' + first.id, name: image && list.length > 1 ? 'Generate images' : first.name, kind: 'request', image: Boolean(image),
        steps: [], callIds: list.map((it) => it.id), excerpt: excerpt(list), summary: discoverySummary(list), sharedWith: [] });
    }
    const ownerOf = new Map(jobs.flatMap((j) => j.callIds.map((id) => [id, j.id])));
    for (const job of jobs) {
      const shared = new Set();
      for (const id of job.callIds) for (const other of model.shares.get(id) || []) {
        const otherJob = ownerOf.get(other);
        if (otherJob && otherJob !== job.id) shared.add(otherJob);
      }
      job.sharedWith = [...shared];
    }
    const visible = new Set(model.promptItems.map((it) => it.id));
    const connections = (model.connections || []).filter((e) => visible.has(e.from) && visible.has(e.to));
    return { jobs, sequences: jobs.filter((j) => j.kind === 'sequence'), requests: jobs.filter((j) => j.kind === 'request'), connections,
      definitions, possible, requestCount: requests.length, reviewCount: model.detailItems.filter((it) => !isTestItem(it)).length };
  }

  function discoverySummary(items) {
    for (const it of items) {
      const discovery = discoveryOf(it.call);
      if (discovery && typeof discovery.summary === 'string' && discovery.summary.trim()) return discovery.summary.trim();
    }
    return null;
  }

  /**
   * Counts for the quiet stats line.
   * @param {object} m  from buildModel
   * @returns {{prompts: number, workflows: number, providers: number, ok: number, look: number, bad: number, fresh: number, pending: number}}
   */
  function statsOf(m) {
    const calls = m.items.filter((it) => it.kind === 'call' && !it.call.sourceOnly);
    const out = { prompts: calls.length, workflows: m.flows.length, providers: new Set(calls.map((it) => it.provider)).size, ok: 0, look: 0, bad: 0, fresh: 0, pending: 0 };
    for (const it of m.items) {
      if (it.call && it.call.sourceOnly) continue;
      const st = itemState(it);
      if (st === 'ok') out.ok++;
      else if (st === 'look') out.look++;
      else if (st === 'bad') out.bad++;
      else if (st === 'pending') out.pending++;
      else out.fresh++;
    }
    return out;
  }

  /**
   * How the order of a workflow's steps was found, in plain words.
   * @param {object} g  a flow group
   * @returns {string}
   */
  function orderWords(g) {
    const fn = g.entry && g.entry.function ? `${g.entry.function}()` : 'its entry function';
    if (g.source === 'langgraph') return `In the order of the LangGraph edges in ${fn}`;
    if (g.source === 'crewai') return `In the order of the Crew’s tasks in ${fn}`;
    return `In the order ${fn} calls them`;
  }

  /**
   * The new text of a file region after the edits, from the lines rc.readSource gave, and the
   * pieces whose code can't be previewed exactly (shown as new text instead). Follows
   * core/edit.js through logic.previewEncode; nothing is guessed: a piece that can't be lined up
   * with the file, or encoded exactly, becomes a fallback.
   * @param {object} view  logic.makeView of the region
   * @param {Array<{source: object, value: string}>} pieces
   * @returns {{rows: object[], fallbacks: object[]}}
   */
  function regionDiff(view, pieces) {
    const starts = [];
    let acc = 0;
    for (const l of view.lines) { starts.push(acc); acc += l.length + 1; }
    const at = (p) => starts[p.line - view.firstLine] + p.index;
    const cuts = [];
    const fallbacks = [];
    for (const p of pieces) {
      const pos = L.mapRef(view, p.source);
      const encoded = L.previewEncode(p.value, p.source.literal);
      const from = pos && pos.contentStart ? at(pos.contentStart) : NaN;
      const to = pos && pos.contentEnd ? at(pos.contentEnd) : NaN;
      if (encoded == null || !Number.isInteger(from) || !Number.isInteger(to)) { fallbacks.push(p); continue; }
      cuts.push({ from, to, text: encoded.replace(/\r\n/g, '\n') });
    }
    let text = view.lines.join('\n');
    for (const cut of cuts.sort((a, b) => b.from - a.from)) text = text.slice(0, cut.from) + cut.text + text.slice(cut.to);
    const rows = cuts.length ? L.lineDiff(view.lines, text.split('\n'), view.firstLine) : [];
    return { rows, fallbacks };
  }

  /**
   * Git-style hunks of diff rows: each change with up to `context` unchanged lines around it,
   * and its @@ -a,b +c,d @@ header numbers. Rows that pair a removed line with an added one get
   * `marks` (the changed characters).
   * @param {Array<{type: string, text: string, oldLine?: number, newLine?: number}>} rows
   * @param {number} [context]
   * @returns {Array<{oldStart: number, oldLines: number, newStart: number, newLines: number, rows: object[]}>}
   */
  function hunksOf(rows, context = 3) {
    const changed = rows.map((r) => r.type !== 'same');
    const keep = rows.map(() => false);
    rows.forEach((r, i) => { if (changed[i]) for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) keep[k] = true; });
    const hunks = [];
    let cur = null;
    rows.forEach((r, i) => {
      if (!keep[i]) { cur = null; return; }
      if (!cur) { cur = { rows: [], at: i }; hunks.push(cur); }
      cur.rows.push(Object.assign({}, r));
    });
    // old and new line numbers: rows carry their own; a side with no line in the hunk starts after the line before it
    for (const h of hunks) {
      let oldLine = null;
      let newLine = null;
      for (const r of h.rows) {
        if (oldLine == null && r.oldLine != null) oldLine = r.oldLine;
        if (newLine == null && r.newLine != null) newLine = r.newLine;
      }
      if (oldLine == null) oldLine = prevNumber(rows, h.at, 'oldLine') + 1;
      if (newLine == null) newLine = prevNumber(rows, h.at, 'newLine') + 1;
      delete h.at;
      h.oldLines = h.rows.filter((r) => r.type !== 'add').length;
      h.newLines = h.rows.filter((r) => r.type !== 'del').length;
      h.oldStart = h.oldLines ? oldLine : oldLine - 1;
      h.newStart = h.newLines ? newLine : newLine - 1;
      markPairs(h.rows);
    }
    return hunks;
  }

  /**
   * The line number field of the last row before index i that has one (0 when none).
   * @param {object[]} rows
   * @param {number} i
   * @param {'oldLine'|'newLine'} field
   * @returns {number}
   */
  function prevNumber(rows, i, field) {
    for (let k = i - 1; k >= 0; k--) if (rows[k][field] != null) return rows[k][field];
    const next = rows.slice(i).find((r) => r[field] != null);
    return next ? next[field] - 1 : 0;
  }

  /**
   * Gives each removed line that has a matching added line (in the same run of changes, in
   * order) the runs of changed characters, and the same for the added line.
   * @param {object[]} rows
   */
  function markPairs(rows) {
    let i = 0;
    while (i < rows.length) {
      if (rows[i].type === 'same') { i++; continue; }
      const dels = [];
      const adds = [];
      while (i < rows.length && rows[i].type !== 'same') { (rows[i].type === 'del' ? dels : adds).push(rows[i]); i++; }
      for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
        const d = L.charDiff(dels[k].text, adds[k].text);
        dels[k].runs = d.a;
        adds[k].runs = d.b;
      }
    }
  }

  /**
   * The lines (1-based, inclusive) to read for a file's edits: every edited source with three
   * lines around it.
   * @param {Array<{source: object}>} pieces  all in one file
   * @returns {{startLine: number, endLine: number}}
   */
  function regionFor(pieces) {
    let a = Infinity;
    let z = 0;
    for (const p of pieces) {
      a = Math.min(a, p.source.line || 1);
      z = Math.max(z, p.source.endLine || p.source.line || 1);
    }
    return { startLine: Math.max(1, a - 3), endLine: z + 3 };
  }

  const api = {
    isTestFile, providerShort, sectionLabel, callState, itemState, stepState, firstLine,
    buildModel, statsOf, orderWords, regionDiff, hunksOf, regionFor, UNREAD_KINDS, hasPromptText, promptGroups, libraryGroups, readableSectionLabel, buildOverview,
    providerKey, boardColumns, boardMove, PROVIDER_MARKS, discoveryOf, isPossibleDiscovery, discoveryCoverage, promptName, editLockRecords, promptSourceFiles,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RCMapModel = api;
})(typeof globalThis === 'object' ? globalThis : this);
