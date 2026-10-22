/* Recall, direction d2 "Flows". Vanilla JS prototype on the real sample scans (window.RC_DATA).
   Components are small functions that return HTML strings; one render() puts them on screen.
   window.D2 exposes a few calls for states.js. */
(function () {
  'use strict';
  const DATA = window.RC_DATA;
  const RC = window.RC;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const base = (f) => String(f || '').split('/').pop();
  const utf8 = (s) => new TextEncoder().encode(s).length;
  const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

  // ---------------------------------------------------------------- state
  const S = {
    pid: DATA.projects.slice().sort((a, b) => (b.flows || []).length - (a.flows || []).length)[0].id,
    open: null, review: false, compare: false, menu: false, palette: null, scan: null, toast: null,
    drafts: {}, order: [], confirmed: {}, snapshot: null,
  };
  const project = () => DATA.projects.find((p) => p.id === S.pid);
  const callsOf = (p) => p.inventory.calls;
  const callById = (p, id) => callsOf(p).find((c) => c.id === id);

  // Simulated Claude check: two projects have a key and are checked; one prompt in each reads differently.
  const CHECKED = { 'research-agents': true, 'sales-copilot': true };
  const MISMATCH = { cc2084be5aae2b16: true, b8ae1d2c606f7814: true };

  const PROVIDERS = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google Gemini', langchain: 'LangChain', litellm: 'LiteLLM', 'pydantic-ai': 'Pydantic AI', crewai: 'CrewAI', llamaindex: 'LlamaIndex', 'vercel-ai': 'Vercel AI SDK' };
  const STATUS = {
    ok: ['Double-checked', 'Claude read this prompt the same way.'],
    look: ['Needs a look', 'Claude read it differently, so compare the two.'],
    unchecked: ['Not checked yet', 'Add a Claude API key in Settings so Claude can double-check it.'],
    unread: ["Couldn't read", 'We found an AI call here but couldn\'t read its prompt.'],
  };
  const PART = {
    system: ['Instructions', 'how the AI should behave'], developer: ['Developer instructions', ''], instructions: ['Instructions', 'how the AI should behave'],
    user: ['Message', 'what the AI is asked'], assistant: ['Example answer', 'an answer the AI is shown as an example'], tool: ['Tool result', ''],
    template: ['Template', ''], prompt: ['Prompt', ''], input: ['Input', ''], role: ['Agent role', ''], goal: ['Agent goal', ''], backstory: ['Backstory', ''],
    description: ['Task', ''], expected_output: ['Expected result', ''], '*': ['Conversation so far', ''],
  };

  // ---------------------------------------------------------------- model
  const isTest = (f) => /(^|\/)(tests?|__tests__)\//.test(f) || /(\.test\.|_test\.|^test_)/.test(base(f));
  const GENERIC = new Set(['app', 'src', 'lib', 'features', 'workflows', 'jobs', 'api', 'services', 'routes', 'apps', 'server', 'core', 'utils', 'prompts', '']);
  const GENERIC_FILE = new Set(['pipeline', 'flow', 'steps', 'index', 'route', 'graph', 'main']);
  const human = (s) => cap(String(s).replace(/\.[a-z]+$/i, '').replace(/[-_]+/g, ' ').trim());

  function textSegs(call) { return RC.segmentsOf(call).map((x) => x.seg).filter((s) => s.type === 'text'); }
  function partText(call, role) { const p = call.prompt.parts.find((x) => x.role === role); return p ? p.segments.filter((s) => s.type === 'text').map((s) => s.value).join('') : ''; }
  function sentence(call) {
    const t = textSegs(call).map((s) => s.value).join('').replace(/\s+/g, ' ').trim();
    let first = (t.match(/^(.+?[.!?:])(\s|$)/) || [null, t])[1].replace(/[.:!?]$/, '');
    first = first.replace(/^You are (a|an|the) /i, '').replace(/^You /, '').replace(/^Your job is to /i, '');
    if (first.length > 64) first = first.slice(0, 64).replace(/\s+\S*$/, '');
    return cap(first);
  }
  function derivedName(call) {
    const role = partText(call, 'role').trim();
    if (role) return cap(role);
    let n = call.name || '';
    if (/\(\d+\)$/.test(n) || /^(routes|post|llm test)/i.test(n) || isTest(call.file)) {
      const s = sentence(call);
      if (s && s.length > 6) n = s;
    }
    return n.replace(/^Test /, '').replace(/ (prompt|step)$/i, '');
  }
  function firstWords(call, max) {
    let out = '';
    let last = null;
    for (const { part, seg } of RC.segmentsOf(call)) {
      if (last && part !== last) out += ' — ';
      last = part;
      if (seg.type === 'text') out += seg.value;
      else if (seg.type === 'placeholder') out += ' {' + (seg.label || RC.friendlyName(seg.expr)) + '} ';
      else out += ' [decided when your app runs] ';
      if (out.length > (max || 260)) break;
    }
    return out.replace(/\s+/g, ' ').trim().slice(0, max || 260);
  }
  function plainReason(r) {
    const m = /built by the function (\S+) when the agent runs/.exec(r || '');
    if (m) return 'Written by ' + m[1] + ' each time the agent runs.';
    return ({
      'built by a function call': 'Your code works this out with a function each time it runs.',
      'depends on a condition': 'Your code chooses this text while it runs, based on a condition.',
      'picked with a key computed at runtime': 'Your code picks one of several texts while it runs, for example in an A/B test.',
    })[r] || cap(r || 'Your code puts this together while it runs.') ;
  }
  function unreadReason(call, p) {
    const dyn = RC.segmentsOf(call).find((x) => x.seg.type === 'dynamic');
    if (dyn) return plainReason(dyn.seg.reason);
    const dir = call.file.split('/').slice(0, -1).join('/');
    const iss = p.inventory.issues.find((i) => i.file.startsWith(dir + '/') && i.kind === 'unsupported');
    if (iss) return 'Its wording is in ' + base(iss.file) + ', a config file this version can\'t read yet.';
    return 'The prompt text comes from somewhere we can\'t follow yet.';
  }
  function status(call) {
    if (S.confirmed[call.id]) return 'ok';
    if (call.prompt.status === 'unresolved') return 'unread';
    if (MISMATCH[call.id]) return CHECKED[S.pid] ? 'look' : 'unchecked';
    return CHECKED[S.pid] ? 'ok' : 'unchecked';
  }
  function provLine(calls) {
    return calls.map((c) => (PROVIDERS[c.api.provider] || c.api.provider) + (c.model && c.model.value ? ' · ' + c.model.value : '')).join(' or ');
  }

  const MODELS = {};
  function model(p) {
    if (MODELS[p.id]) return MODELS[p.id];
    const calls = callsOf(p);
    const used = new Set();
    const names = {};
    const where = {};
    const groups = [];
    const at = (file, line) => calls.filter((c) => c.file === file && c.line === line);
    (p.flows || []).forEach((f) => {
      const g = { kind: 'flow', name: f.name, description: f.description, where: f.entry ? 'Starts in ' + base(f.entry.file) : '', steps: [], also: [] };
      f.steps.forEach((st, i) => {
        const cs = at(st.file, st.line);
        cs.forEach((c) => { used.add(c.id); names[c.id] = st.name; where[c.id] = { g: f.name, label: 'Step ' + (i + 1) + ' of ' + f.steps.length }; });
        g.steps.push({ name: st.name, ids: cs.map((c) => c.id), file: st.file, line: st.line });
      });
      groups.push(g);
    });
    const solo = [];
    (p.standalone || []).forEach((s) => {
      const cs = at(s.file, s.line);
      cs.forEach((c) => { used.add(c.id); names[c.id] = s.name; where[c.id] = { g: 'On their own', label: '' }; });
      if (cs.length) solo.push({ name: s.name, description: s.description, ids: cs.map((c) => c.id) });
    });
    const rest = calls.filter((c) => !used.has(c.id) && !isTest(c.file));
    const tests = calls.filter((c) => !used.has(c.id) && isTest(c.file)).map((c) => ({ name: derivedName(c), ids: [c.id] }));
    tests.forEach((t) => { names[t.ids[0]] = t.name; where[t.ids[0]] = { g: 'In your tests', label: '' }; });
    const others = [];
    if (groups.length) {
      rest.forEach((c) => {
        const g = groups.find((x) => x.steps.some((st) => st.file === c.file));
        names[c.id] = derivedName(c);
        if (g) { g.also.push(c.id); where[c.id] = { g: g.name, label: 'Used by this workflow' }; }
        else { others.push({ name: names[c.id], ids: [c.id] }); where[c.id] = { g: 'Other prompts', label: '' }; }
      });
    } else {
      const perFile = {}; const perDir = {};
      const dirOf = (f) => f.split('/').slice(0, -1).join('/');
      rest.forEach((c) => { perFile[c.file] = (perFile[c.file] || 0) + 1; perDir[dirOf(c.file)] = (perDir[dirOf(c.file)] || 0) + 1; });
      const byKey = {};
      rest.forEach((c) => {
        const d = dirOf(c.file); const last = d.split('/').pop();
        let key = 'other';
        if (perFile[c.file] > 1) key = 'f:' + c.file;
        else if (perDir[d] > 1 && !GENERIC.has(last)) key = 'd:' + d;
        (byKey[key] = byKey[key] || []).push(c);
      });
      Object.keys(byKey).forEach((key) => {
        const cs = byKey[key].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
        cs.forEach((c) => { names[c.id] = derivedName(c); });
        if (key === 'other') { cs.forEach((c) => { others.push({ name: names[c.id], ids: [c.id] }); where[c.id] = { g: 'Other prompts', label: '' }; }); return; }
        const path = key.slice(2);
        let nm;
        if (key[0] === 'f') { const b = base(path).replace(/\.[a-z]+$/i, ''); nm = GENERIC_FILE.has(b) ? human(path.split('/').slice(-2, -1)[0]) : human(b); }
        else nm = human(path.split('/').pop());
        const g = { kind: 'group', name: nm, description: '', where: key[0] === 'f' ? 'In ' + path : 'In the ' + path + ' folder', steps: cs.map((c) => ({ name: names[c.id], ids: [c.id] })), also: [] };
        cs.forEach((c) => { where[c.id] = { g: nm, label: '' }; });
        groups.push(g);
      });
    }
    const m = { groups, solo, others, tests, names, where, issues: p.inventory.issues };
    MODELS[p.id] = m;
    return m;
  }
  const nameOf = (p, c) => model(p).names[c.id] || derivedName(c);

  // ---------------------------------------------------------------- small components
  function Status(st, big) {
    return `<span class="st ${st}${big ? ' big' : ''}" data-tip="${esc('<b>' + STATUS[st][0] + '</b>' + STATUS[st][1])}"><i class="dot"></i>${STATUS[st][0]}</span>`;
  }
  function Mark() { return '<span class="mark" aria-hidden="true">{ }</span>'; }
  const chevron = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
  const arrowSvg = '<svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true"><path d="M1 6h14M11 2l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
  const wrapSvg = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 3v5a3 3 0 0 0 3 3h9M11 7l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';

  function TopBar(p) {
    return `<header class="bar">
      <div class="brand">${Mark()}Recall</div>
      <button class="switch" data-act="menu" aria-haspopup="true" title="Switch project"><b>${esc(p.name)}</b><span>${esc(p.root)}</span>${chevron}</button>
      <button class="search" data-act="palette"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9.5 9.5L13 13" stroke="currentColor" stroke-width="1.5"/></svg><span>Search prompts</span><kbd>Ctrl K</kbd></button>
      <button class="bar-btn" data-act="scan">Scan again</button>
      <button class="bar-btn" data-act="settings">Settings</button>
    </header>`;
  }
  function ProjectMenu() {
    return `<div class="menu" role="menu">${DATA.projects.map((q) => `<button data-project="${q.id}" class="${q.id === S.pid ? 'on' : ''}"><b>${esc(q.name)}</b><small>${esc(q.root)}</small><em>${q.inventory.calls.length} prompts</em></button>`).join('')}</div>`;
  }

  function StepCard(p, step, n) {
    const cs = step.ids.map((id) => callById(p, id));
    const c = cs[0];
    const cur = c && S.open && step.ids.includes(S.open) ? ' cur' : '';
    if (!c) {
      return `<div class="step unread"><div class="top">${n ? `<span class="num">${n}</span>` : ''}${Status('unread')}</div><h3>${esc(step.name)}</h3><p class="first">No AI call found at ${esc(base(step.file))}, line ${step.line}.</p></div>`;
    }
    const st = status(c);
    const first = st === 'unread' ? unreadReason(c, p) : firstWords(c, 340);
    return `<button class="step${cur}${st === 'unread' ? ' unread' : ''}" data-open="${c.id}" title="${esc(step.name)}">
      <div class="top">${n ? `<span class="num">${n}</span>` : ''}<h3>${esc(step.name)}</h3></div>
      <p class="first">${esc(first)}</p>
      <div class="foot"><span class="prov">${esc(provLine(cs))}</span>${Status(st)}</div>
    </button>`;
  }
  // Pipeline rows: cards in run order with arrows; long workflows wrap into balanced rows.
  function PipeRows(p, g, per) {
    const n = g.steps.length;
    const rows = Math.max(1, Math.ceil(n / Math.max(1, per)));
    const each = Math.ceil(n / rows);
    let html = '';
    for (let r = 0; r < rows; r++) {
      let row = '';
      for (let k = 0; k < each; k++) {
        const i = r * each + k;
        if (i < n) row += StepCard(p, g.steps[i], g.kind === 'flow' ? i + 1 : 0);
        else row += '<div class="step" style="visibility:hidden"></div>';
        if (k < each - 1) row += `<span class="arrow">${g.kind === 'flow' && i < n - 1 ? arrowSvg : ''}</span>`;
        else if (r < rows - 1) row += `<span class="arrow wrap" title="Continues below">${g.kind === 'flow' ? wrapSvg : ''}</span>`;
        else if (rows > 1) row += '<span class="arrow"></span>';
      }
      html += `<div class="pipe-row">${row}</div>`;
    }
    return html;
  }
  function Row(p, item) {
    const c = callById(p, item.ids[0]);
    const st = status(c);
    const what = item.description ? esc(item.description) : `<span class="first">${esc(st === 'unread' ? unreadReason(c, p) : firstWords(c, 320))}</span>`;
    return `<button class="row${S.open === c.id ? ' cur' : ''}" data-open="${c.id}"><b>${esc(item.name)}</b><span class="what">${what}</span><span class="side">${Status(st)}<span>${esc(base(c.file))}:${c.line}</span></span></button>`;
  }
  function WorkflowPanel(p, g, gi) {
    const also = g.also.length ? `<div class="also"><h4>Also set up by this workflow</h4><div class="rows">${g.also.map((id) => Row(p, { name: nameOf(p, callById(p, id)), ids: [id] })).join('')}</div></div>` : '';
    const count = g.kind === 'flow' ? `${g.steps.length} steps, in run order` : `${g.steps.length} prompts`;
    return `<section class="panel${g.steps.length <= 3 ? ' short' : ''}">
      <div class="panel-head"><h2>${esc(g.name)}</h2>${g.description ? `<p>${esc(g.description)}</p>` : ''}<span class="where">${count} · ${esc(g.where)}</span></div>
      <div class="pipe" data-g="${gi}">${PipeRows(p, g, 4)}</div>${also}
    </section>`;
  }
  function ListPanel(title, sub, items, p) {
    if (!items.length) return '';
    return `<section class="panel"><div class="panel-head"><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div><div class="rows">${items.map((it) => Row(p, it)).join('')}</div></section>`;
  }
  function IssuesPanel(p, m) {
    if (!m.issues.length) return '';
    return `<section class="panel"><div class="panel-head"><h2>Couldn't read</h2><p>We found signs of AI here but couldn't read a prompt.</p></div>
      ${m.issues.map((i) => `<div class="issue"><i class="dot"></i><b>${esc(base(i.file))}</b><p>${esc(i.message)}</p><span class="mono">${esc(i.file)}, line ${i.line}</span></div>`).join('')}</section>`;
  }
  function TestsPanel(p, m) {
    if (!m.tests.length) return '';
    return `<section class="panel"><details class="tests"><summary>In your tests <span>${m.tests.length} prompts that your test files send</span></summary><div class="rows">${m.tests.map((t) => Row(p, t)).join('')}</div></details></section>`;
  }
  function Home(p) {
    const m = model(p);
    const calls = callsOf(p);
    const counts = { ok: 0, look: 0, unchecked: 0, unread: 0 };
    calls.forEach((c) => counts[status(c)]++);
    const flows = m.groups.filter((g) => g.kind === 'flow').length;
    const parts = [];
    if (counts.ok) parts.push(`<b>${counts.ok}</b> double-checked`);
    if (counts.look) parts.push(`<b>${counts.look}</b> needs a look`);
    if (counts.unchecked) parts.push(`<b>${counts.unchecked}</b> not checked yet`);
    if (counts.unread) parts.push(`<b>${counts.unread}</b> couldn't be read`);
    const look = calls.find((c) => status(c) === 'look');
    const main = look ? `<button class="btn fill" data-open="${look.id}" data-then="compare">Review the one that needs a look</button>`
      : counts.unchecked ? '<button class="btn fill" data-act="settings">Add a Claude API key</button>'
      : '<button class="btn fill" data-act="scan">Scan again</button>';
    const lead = `<b>${calls.length} prompts</b>${flows ? ` · <b>${flows}</b> workflow${flows > 1 ? 's' : ''}` : ''} · ${parts.join(' · ')}`;
    const side = [
      ListPanel('On their own', 'Prompts that run by themselves, not as a step in a workflow.', m.solo, p),
      ListPanel(m.groups.length && m.groups[0].kind === 'flow' ? 'Other prompts' : 'Other prompts', '', m.others, p),
      IssuesPanel(p, m), TestsPanel(p, m),
    ].join('');
    return `<div class="head"><div><h1>${esc(p.name)}</h1>${p.tagline ? `<p>${esc(p.tagline)}</p>` : ''}<div class="counts">${lead}</div></div>
        <div class="actions">${main}</div></div>
      ${flows ? '' : '<p class="note">Workflows for this project aren\'t worked out yet, so its prompts are grouped by where they live in your code.</p>'}
      <div class="cols"><div class="stack flows">${m.groups.map((g, i) => WorkflowPanel(p, g, i)).join('')}</div><div class="stack side-col">${side}</div></div>`;
  }

  function Rail(p) {
    const m = model(p);
    const btn = (id, n, label) => {
      const c = callById(p, id); if (!c) return '';
      return `<button class="${S.open === id ? 'cur' : ''}" data-open="${id}" title="${esc(label)}"><span class="n">${n}</span><span class="t">${esc(label)}</span><i class="dot ${status(c)}" title="${esc(STATUS[status(c)][0])}"></i></button>`;
    };
    const sec = (title, items, numbered) => items.length ? `<div class="group"><h5>${esc(title)}</h5><div class="${numbered ? 'line' : ''}">${items.map((it, i) => btn(it.ids[0], numbered ? i + 1 : esc(it.name.charAt(0)), it.name)).join('')}</div></div>` : '';
    let html = m.groups.map((g) => sec(g.name, g.steps.filter((s) => s.ids.length).map((s) => ({ name: s.name, ids: s.ids })), g.kind === 'flow')
      + (g.also.length ? sec('Also in ' + g.name, g.also.map((id) => ({ name: m.names[id], ids: [id] })), false) : '')).join('');
    html += sec('On their own', m.solo, false) + sec('Other prompts', m.others, false);
    if (m.tests.some((t) => t.ids[0] === S.open)) html += sec('In your tests', m.tests, false);
    return `<nav class="rail" aria-label="Prompts">${html}</nav>`;
  }

  // ---------------------------------------------------------------- the prompt document
  const keyOf = (seg) => seg.source.file + '@' + seg.source.start;
  function tokenTip(seg) {
    return `<b>Filled in by your code</b>Each time it runs, your code puts in <code>${esc(seg.expr)}</code> here, from ${esc(base(seg.source.file))}, line ${seg.source.line}.`;
  }
  function Segment(p, call, seg, opts, mark) {
    if (seg.type === 'placeholder') {
      const label = seg.label || RC.friendlyName(seg.expr);
      return `<span class="tok" tabindex="0" data-tip="${esc(tokenTip(seg))}">${esc(label)}</span>`;
    }
    if (seg.type === 'dynamic') {
      if (mark) return `<mark class="d">${esc(mark)}</mark>`;
      return `<span class="dyn${opts.diff === seg ? ' differs' : ''}" tabindex="0"><b>Decided when your app runs</b><span class="why">${esc(plainReason(seg.reason))}</span><code title="${esc(seg.expr)}">${esc(seg.expr)}</code></span>`;
    }
    const k = keyOf(seg);
    const d = S.drafts[k];
    const val = d ? d.value : seg.value;
    const shared = seg.sharedBy && seg.sharedBy.length ? ` shared" data-shared="${esc(seg.sharedBy.join(','))}` : '';
    if (opts.readonly || !seg.editable) {
      const why = seg.readonlyReason ? ` title="${esc(cap(seg.readonlyReason))}"` : '';
      return `<span class="t ro"${why}>${esc(val)}</span>`;
    }
    return `<span class="t${d ? ' edited' : ''}${shared}" data-k="${esc(k)}" contenteditable="plaintext-only" spellcheck="false">${esc(val)}</span>`;
  }
  function Parts(p, call, opts) {
    opts = opts || {};
    return call.prompt.parts.map((part, pi) => {
      const lab = PART[part.role] || [human(part.role), ''];
      const body = part.segments.map((seg, si) => Segment(p, call, seg, opts, opts.target && opts.target[0] === pi && opts.target[1] === si ? opts.replace : null)).join('');
      return `<section class="part"><div class="part-label">${esc(lab[0])}${lab[1] ? `<span>${esc(lab[1])}</span>` : ''}</div><div class="ptext">${body}</div></section>`;
    }).join('');
  }
  function Legend(call) {
    const segs = RC.segmentsOf(call).map((x) => x.seg);
    const has = (f) => segs.some(f);
    const items = ['<span><i class="k-fixed"></i>Fixed text: click to edit</span>'];
    if (has((s) => s.type === 'placeholder')) items.push('<span><i class="k-tok"></i>Filled in by your code</span>');
    if (has((s) => s.sharedBy && s.sharedBy.length)) items.push('<span><i class="k-shared"></i>Shared with other prompts</span>');
    if (has((s) => s.type === 'dynamic')) items.push('<span><i class="k-dyn"></i>Decided when your app runs</span>');
    return `<div class="legend">${items.join('')}</div>`;
  }
  function Doc(p, call, opts) {
    if (!call.prompt.parts.length) {
      return `<div class="doc"><div class="part" style="border:0"><div class="part-label">Couldn't read</div><div class="ptext">${esc(unreadReason(call, p))}\n\nThe AI call is in ${esc(call.file)}, line ${call.line}. Open the file there to see where its words come from.</div></div></div>`;
    }
    return `<div class="doc">${Legend(call)}${Parts(p, call, opts)}</div>`;
  }

  // Claude's simulated reading: the first part made while the app runs (or else the first value filled in) read as fixed text.
  function claudeTarget(call) {
    let t = null;
    call.prompt.parts.forEach((part, pi) => part.segments.forEach((seg, si) => { if (!t && seg.type === 'dynamic') t = [pi, si, seg]; }));
    if (!t) call.prompt.parts.forEach((part, pi) => part.segments.forEach((seg, si) => { if (!t && seg.type === 'placeholder') t = [pi, si, seg]; }));
    if (!t) return null;
    const seg = t[2];
    const def = (/default\s*=\s*["']([^"']*)["']/.exec(seg.expr) || [])[1];
    const key = (/["']([a-z][a-z_]+)["']/.exec(seg.expr) || [])[1];
    const what = key ? key.replace(/_/g, ' ') : RC.friendlyName(seg.expr);
    const replace = def != null ? def : '(nothing)';
    const how = def != null ? `the default your code uses when none is set` : 'nothing at all';
    return { target: [t[0], t[1]], replace, seg, what, how };
  }
  function ComparePane(p, call) {
    const ct = claudeTarget(call);
    if (!ct) return '';
    return `<div class="aside-pane">
      <h3>How Claude read it</h3>
      <p>Your copy on the left is exactly what your code sends. Claude read one part differently.</p>
      <div class="explain"><b>The difference</b>Claude read the ${esc(ct.what)} as <q>${esc(ct.replace)}</q>, ${esc(ct.how)}. We show this part as decided when your app runs, because your code looks it up each time. If that is what you expect, both readings are right.</div>
      <div class="reading">${Parts(p, call, { readonly: true, target: ct.target, replace: ct.replace })}</div>
      <div class="pane-actions"><button class="btn fill" data-act="confirm">Our reading is right</button><button class="btn" data-act="recheck">Check again</button><button class="btn ghost" data-act="compare">Close</button></div>
    </div>`;
  }

  // ---------------------------------------------------------------- code changes (exact, via RC.spliceLiteral)
  function rawFor(text, lit, value) {
    if (!lit.transforms || !lit.transforms.includes('dedent')) return value;
    const raw = text.slice(RC.charIndex(text, lit.contentStart), RC.charIndex(text, lit.contentEnd));
    const indent = ((/\n([ \t]+)\S/.exec(raw) || /^([ \t]+)\S/.exec(raw) || [])[1]) || '';
    const trailing = (/\n([ \t]*)$/.exec(raw) || [null, ''])[1];
    const lines = value.split('\n');
    return lines.map((l, i) => {
      if (i === lines.length - 1 && l === '') return trailing;
      if (!l) return '';
      if (i === 0 && !/^[ \t]/.test(raw)) return l;
      return indent + l;
    }).join('\n');
  }
  function changesByFile(p) {
    const byFile = {};
    Object.values(S.drafts).forEach((d) => { (byFile[d.seg.source.file] = byFile[d.seg.source.file] || []).push(d); });
    return Object.keys(byFile).map((file) => {
      const list = byFile[file].sort((a, b) => b.seg.source.literal.contentStart - a.seg.source.literal.contentStart);
      const before = p.sources[file];
      let after = before;
      const lines = [];
      list.forEach((d) => {
        const lit = d.seg.source.literal;
        const r = RC.spliceLiteral(after, lit, rawFor(after, lit, d.value));
        after = r.after; lines.push(r.startLine);
      });
      const shared = new Set();
      list.forEach((d) => (d.seg.sharedBy || []).forEach((id) => shared.add(id)));
      return { file, before, after, list, line: Math.min.apply(null, lines), shared: shared.size };
    });
  }
  function lineDiff(a, b) {
    const A = a.split('\n'); const B = b.split('\n');
    let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
    const x = A.slice(s, A.length - e); const y = B.slice(s, B.length - e);
    const L = Array.from({ length: x.length + 1 }, () => new Int32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    const ctx = 2;
    for (let k = Math.max(0, s - ctx); k < s; k++) out.push([' ', k + 1, A[k]]);
    let i = 0; let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push([' ', s + i + 1, x[i]]); i++; j++; }
      else if (j < y.length && (i >= x.length || L[i][j + 1] > L[i + 1][j])) { out.push(['+', s + j + 1, y[j]]); j++; }
      else { out.push(['-', s + i + 1, x[i]]); i++; }
    }
    for (let k = A.length - e; k < Math.min(A.length, A.length - e + ctx); k++) out.push([' ', k + 1 + (B.length - A.length), A[k]]);
    return out;
  }
  function ReviewPane(p) {
    const ch = changesByFile(p);
    if (!ch.length) return `<div class="aside-pane"><h3>Review changes</h3><p>No changes yet. Click any fixed text in the prompt to edit it.</p></div>`;
    return `<div class="aside-pane">
      <h3>Review changes</h3>
      <p>Exactly the lines Save writes into your code. Nothing in your project changes until you save.</p>
      ${ch.map((c) => { const df = lineDiff(c.before, c.after); const fl = (df.find((x) => x[0] !== ' ') || [0, c.line])[1]; return `<div class="change"><div class="change-head"><b>${esc(c.file)}</b><span>line ${fl}</span>${c.shared ? `<span class="sh">Also changes ${c.shared} other prompt${c.shared > 1 ? 's' : ''}</span>` : ''}</div>
        <div class="diff">${df.map(([sg, n, t]) => `<div class="${sg === '-' ? 'del' : sg === '+' ? 'add' : ''}"><span class="ln">${n}</span><span class="sg">${sg === ' ' ? '' : sg === '-' ? '−' : '+'}</span><span>${esc(t) || ' '}</span></div>`).join('')}</div></div>`; }).join('')}
    </div>`;
  }
  function EditBar(p) {
    const n = Object.keys(S.drafts).length;
    if (!n) return `<div class="editbar quiet"><div class="msg">Click any fixed text to edit it. Nothing in your project changes until you save.</div></div>`;
    const files = new Set(Object.values(S.drafts).map((d) => base(d.seg.source.file)));
    const main = S.review ? '<button class="btn fill" data-act="save">Save to code <kbd>Ctrl S</kbd></button>' : '<button class="btn fill" data-act="review">Review changes <kbd>Ctrl S</kbd></button>';
    return `<div class="editbar"><div class="msg"><b>Unsaved changes</b> <span>in ${n} place${n > 1 ? 's' : ''}, in ${esc(Array.from(files).join(', '))}. Nothing in your project changes until you save.</span></div>
      <button class="btn ghost" data-act="undo-edit">Undo</button>${S.review ? '<button class="btn" data-act="review">Back to editing</button>' : ''}${main}</div>`;
  }

  function Sheet(p) {
    const call = callById(p, S.open);
    const m = model(p);
    const w = m.where[call.id] || { g: '', label: '' };
    const st = status(call);
    const g = m.groups.find((x) => x.steps.some((s) => s.ids.includes(call.id)));
    const step = g && g.steps.find((s) => s.ids.includes(call.id));
    const versions = step && step.ids.length > 1 ? `<span class="versions" role="tablist" aria-label="Versions of this step">${step.ids.map((id) => `<button class="${id === call.id ? 'on' : ''}" data-open="${id}">${esc(PROVIDERS[callById(p, id).api.provider])}</button>`).join('')}</span>` : '';
    const textFiles = Array.from(new Set(textSegs(call).map((s) => base(s.source.file))));
    let banner = '';
    if (st === 'look') banner = `<div class="banner"><i class="dot"></i><p><b>Needs a look.</b> Claude read this prompt differently, so compare the two.</p>${S.compare ? '' : '<button class="btn" data-act="compare">Compare the readings</button>'}</div>`;
    else if (st === 'unchecked') banner = '<div class="banner unchecked"><i class="dot"></i><p><b>Not checked yet.</b> Add a Claude API key in Settings so Claude can double-check this prompt.</p><button class="btn" data-act="settings">Open Settings</button></div>';
    else if (st === 'unread') banner = `<div class="banner unread"><i class="dot"></i><p><b>Couldn't read all of it.</b> ${esc(unreadReason(call, p))}</p></div>`;
    const ct = S.compare ? claudeTarget(call) : null;
    const aside = S.review ? ReviewPane(p) : (S.compare && st === 'look' ? ComparePane(p, call) : '');
    const hint = S.compare && aside ? '<p class="hint"><span><b>Your copy:</b> exactly what your code sends</span></p>' : '';
    return `<section class="sheet" aria-label="Prompt">
      <div class="sheet-head">
        <div class="crumb"><b>${esc(w.g)}</b>${w.label ? `<span>${esc(w.label)}</span>` : ''}</div>
        <h2>${esc(nameOf(p, call))}</h2>
        <button class="btn ghost close" data-act="close" title="Close (Esc)">Close <kbd>Esc</kbd></button>
        <div class="meta">${Status(st, true)}${versions || `<span>${esc(provLine([call]))}</span>`}<span>AI called in <span class="mono">${esc(call.file)}</span>, line ${call.line}</span>${textFiles.length ? `<span>Words written in ${esc(textFiles.join(', '))}</span>` : ''}</div>
      </div>
      ${banner}
      <div class="sheet-body${aside ? ' two' : ''}"><div class="doc-wrap">${hint}<div id="sharednote" class="sharednote" hidden></div>${Doc(p, call, { diff: ct && ct.seg })}</div>${aside}</div>
      ${call.prompt.parts.length ? EditBar(p) : ''}
    </section>`;
  }

  function ScanScreen(p) {
    const sc = S.scan;
    const files = p.inventory.files;
    const cur = files[Math.min(sc.done, files.length - 1)];
    const doneFiles = new Set(files.slice(0, sc.done).map((f) => f.path));
    const found = callsOf(p).filter((c) => doneFiles.has(c.file) && !isTest(c.file));
    return `<div class="scan"><div class="scan-card">
      <h1>${sc.first ? 'Finding the prompts in ' : 'Scanning '}${esc(p.name)}</h1>
      <div class="path">${esc(p.root)}</div>
      <div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="${files.length}" aria-valuenow="${sc.done}"><i style="width:${Math.round(100 * sc.done / files.length)}%"></i></div>
      <div class="scan-now"><b>Reading ${sc.done} of ${files.length} files…</b><span>${esc(cur.path)}</span></div>
      <div class="found"><h2>Found ${found.length} prompt${found.length === 1 ? '' : 's'} so far</h2><div class="rows">${found.slice(-8).map((c) => `<div class="row"><b>${esc(nameOf(p, c))}</b><span class="what"><span class="first">${esc(firstWords(c, 300) || unreadReason(c, p))}</span></span><span class="side"><span>${esc(PROVIDERS[c.api.provider])}</span><span>${esc(base(c.file))}:${c.line}</span></span></div>`).join('')}</div></div>
      <div class="scan-foot">Recall only reads your files. Nothing in your project changes until you save. Next, Claude double-checks each prompt.</div>
    </div></div>`;
  }

  function Palette(p) {
    const q = (S.palette.q || '').toLowerCase();
    const m = model(p);
    const items = callsOf(p).map((c) => ({ c, name: nameOf(p, c), where: (m.where[c.id] || {}).g || '', first: firstWords(c, 140) }))
      .filter((it) => !q || (it.name + ' ' + it.first + ' ' + it.c.file).toLowerCase().includes(q))
      .sort((a, b) => (a.where === 'In your tests') - (b.where === 'In your tests'));
    S.palette.items = items.map((it) => it.c.id);
    const sel = Math.min(S.palette.sel || 0, Math.max(0, items.length - 1));
    return `<div class="scrim" data-act="palette-close"><div class="palette" role="dialog" aria-label="Search prompts">
      <input id="pq" placeholder="Search prompts by name or words" value="${esc(S.palette.q || '')}" autocomplete="off">
      <div class="res">${items.length ? items.slice(0, 40).map((it, i) => `<button class="${i === sel ? 'on' : ''}" data-open="${it.c.id}"><b>${esc(it.name)}</b><small>${esc(it.first)}</small><em>${esc(it.where)}</em></button>`).join('') : '<div class="empty">No prompt matches those words.</div>'}</div>
    </div></div>`;
  }
  function Toast() {
    if (!S.toast) return '';
    return `<div class="toast" role="status">${S.toast.html}${S.toast.undo ? '<button data-act="undo-save">Undo</button>' : ''}</div>`;
  }

  // ---------------------------------------------------------------- render
  function render() {
    const p = project();
    const app = $('#app');
    if (S.open && !callById(p, S.open)) S.open = null;
    app.className = 'app' + (S.open ? ' open' : '') + (S.open && (S.review || S.compare) ? ' aside' : '');
    let main;
    if (S.scan) main = ScanScreen(p);
    else main = `<div class="home">${Home(p)}</div>${S.open ? Rail(p) + Sheet(p) : ''}`;
    app.innerHTML = TopBar(p) + `<main class="main">${main}</main>` + (S.menu ? ProjectMenu() : '') + (S.palette ? Palette(p) : '') + Toast();
    $('#tip').hidden = true;
    layoutPipes();
    if (S.palette) { const i = $('#pq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }
  function layoutPipes() {
    const p = project(); const m = model(p);
    $$('.pipe[data-g]').forEach((el) => {
      const g = m.groups[+el.dataset.g];
      const w = el.clientWidth;
      const per = Math.max(1, Math.floor((w + 26) / (232 + 26)));
      if (+el.dataset.per !== per) { el.dataset.per = per; el.innerHTML = PipeRows(p, g, per); }
    });
  }
  function refreshEditing() {
    const p = project();
    const bar = $('.editbar'); if (bar) bar.outerHTML = EditBar(p);
    const pane = $('.aside-pane'); if (pane && S.review) pane.outerHTML = ReviewPane(p);
  }

  // ---------------------------------------------------------------- actions
  function open(id, then) {
    if (S.open !== id) { S.review = false; S.compare = false; }
    S.open = id; S.palette = null; S.menu = false;
    if (then === 'compare') S.compare = true;
    render();
    const cur = $('.rail .cur'); if (cur) cur.scrollIntoView({ block: 'nearest' });
    showDifference();
  }
  // When comparing, bring the one difference into view on both sides.
  function showDifference() {
    if (!S.compare) return;
    const a = $('.dyn.differs'); const b = $('.reading mark.d');
    [[a, '.doc-wrap'], [b, '.reading']].forEach(([el, box]) => {
      if (!el) return; const sc = el.closest(box);
      sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - sc.clientHeight * 0.35;
    });
  }
  function close() { S.open = null; S.review = false; S.compare = false; render(); }
  function setDraft(seg, value, callId) {
    const k = keyOf(seg);
    if (value === seg.value) { delete S.drafts[k]; S.order = S.order.filter((x) => x !== k); }
    else { S.drafts[k] = { seg, value, callId }; S.order = S.order.filter((x) => x !== k).concat(k); }
  }
  function findSeg(p, k) {
    for (const c of callsOf(p)) for (const { seg } of RC.segmentsOf(c)) if (seg.type === 'text' && keyOf(seg) === k) return seg;
    return null;
  }
  function save() {
    const p = project();
    const ch = changesByFile(p);
    if (!ch.length) return;
    S.snapshot = { pid: p.id, calls: JSON.parse(JSON.stringify(p.inventory.calls)), sources: Object.assign({}, p.sources) };
    ch.forEach((c) => {
      // apply each change from the end of the file backwards so earlier offsets stay right
      c.list.forEach((d) => {
        const lit = d.seg.source.literal;
        const text = p.sources[c.file];
        const raw = rawFor(text, lit, d.value);
        const enc = RC.encodeForPreview(raw, lit);
        const r = RC.spliceLiteral(text, lit, raw);
        const delta = utf8(enc) - (lit.contentEnd - lit.contentStart);
        const lineDelta = r.after.split('\n').length - text.split('\n').length;
        const oldEnd = lit.contentEnd; const startKey = d.seg.source.start;
        p.sources[c.file] = r.after;
        callsOf(p).forEach((call) => {
          if (call.file === c.file && call.line > r.endLine) { call.line += lineDelta; call.endLine += lineDelta; }
          RC.segmentsOf(call).forEach(({ seg }) => {
            const s = seg.source; if (!s || s.file !== c.file) return;
            if (s.start === startKey && seg.type === 'text') { seg.value = d.value; s.end += delta; s.endLine += lineDelta; if (s.literal) s.literal.contentEnd += delta; }
            else if (s.start >= oldEnd) {
              s.start += delta; s.end += delta; s.line += lineDelta; s.endLine += lineDelta;
              if (s.literal) { s.literal.contentStart += delta; s.literal.contentEnd += delta; }
            }
          });
        });
      });
    });
    const files = ch.map((c) => c.file);
    S.drafts = {}; S.order = []; S.review = false;
    toast(`Saved into <span class="mono">${esc(files.join(', '))}</span>`, true);
    render();
  }
  function undoSave() {
    const sn = S.snapshot; if (!sn) return;
    const p = DATA.projects.find((q) => q.id === sn.pid);
    p.inventory.calls = sn.calls; p.sources = sn.sources; S.snapshot = null;
    toast('Undone. Your file is back as it was.', false);
    render();
  }
  let toastTimer = null;
  function toast(html, undo) {
    S.toast = { html, undo }; clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { S.toast = null; const t = $('.toast'); if (t) t.remove(); }, 8000);
  }
  let scanTimer = null;
  function startScan(first, stopAt) {
    const p = project();
    clearInterval(scanTimer);
    S.open = null; S.scan = { done: 0, first: !!first };
    render();
    if (stopAt != null) { S.scan.done = stopAt; render(); return; }
    scanTimer = setInterval(() => {
      S.scan.done++;
      if (S.scan.done >= p.inventory.files.length) {
        clearInterval(scanTimer); S.scan = null;
        toast(`Scan finished. Found ${callsOf(p).length} prompts in ${p.inventory.files.length} files.`, false);
      }
      render();
    }, 70);
  }

  // ---------------------------------------------------------------- events
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-open],[data-act],[data-project]');
    if (S.menu && !(t && (t.dataset.project || t.dataset.act === 'menu'))) { S.menu = false; render(); if (!t) return; }
    if (!t) return;
    if (t.dataset.project) { S.pid = t.dataset.project; S.menu = false; S.open = null; S.drafts = {}; S.order = []; render(); return; }
    if (t.dataset.open) { e.stopPropagation(); open(t.dataset.open, t.dataset.then); return; }
    const a = t.dataset.act;
    if (a === 'palette-close' && e.target !== t) return;
    ({
      menu: () => { S.menu = !S.menu; render(); },
      palette: () => { S.palette = { q: '', sel: 0 }; render(); },
      'palette-close': () => { S.palette = null; render(); },
      close,
      review: () => { S.review = !S.review; S.compare = false; render(); },
      compare: () => { S.compare = !S.compare; S.review = false; render(); showDifference(); },
      save,
      'undo-edit': () => { const k = S.order.pop(); delete S.drafts[k]; render(); },
      'undo-save': undoSave,
      confirm: () => { const id = S.open; S.confirmed[id] = true; S.compare = false; toast('Marked as double-checked.', false); render(); },
      recheck: () => { toast('Asking Claude to read it again…', false); render(); },
      scan: () => startScan(false),
      settings: () => { toast('Settings: add your Claude API key there to double-check every prompt.', false); render(); },
    }[a] || (() => {}))();
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'pq') { S.palette.q = e.target.value; S.palette.sel = 0; const p = project(); const html = Palette(p); const tmp = document.createElement('div'); tmp.innerHTML = html; $('.palette .res').replaceWith($('.res', tmp)); return; }
    const el = e.target.closest('.t[data-k]'); if (!el) return;
    const p = project(); const seg = findSeg(p, el.dataset.k); if (!seg) return;
    setDraft(seg, el.textContent, S.open);
    el.classList.toggle('edited', !!S.drafts[el.dataset.k]);
    refreshEditing();
  });
  // Shared text note and tooltips on hover or focus.
  function showShared(el) {
    const note = $('#sharednote'); if (!note) return;
    const p = project(); const ids = el.dataset.shared.split(',');
    const names = ids.map((id) => { const c = callById(p, id); return c ? nameOf(p, c) : null; }).filter(Boolean);
    note.innerHTML = `<b>Also used in ${ids.length} other prompt${ids.length > 1 ? 's' : ''}:</b> ${esc(names.slice(0, 4).join(', '))}${names.length > 4 ? ' and more' : ''}. Changing it changes them too.`;
    note.hidden = false;
  }
  function showTip(el) {
    const tip = $('#tip'); tip.innerHTML = el.dataset.tip; tip.hidden = false;
    const r = el.getBoundingClientRect(); const tw = tip.offsetWidth; const th = tip.offsetHeight;
    let x = Math.min(Math.max(8, r.left), innerWidth - tw - 8);
    let y = r.bottom + 8; if (y + th > innerHeight - 8) y = r.top - th - 8;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  document.addEventListener('focusin', (e) => {
    const s = e.target.closest('.t.shared'); if (s) showShared(s);
    const t = e.target.closest('[data-tip]'); if (t) showTip(t);
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.closest('.t.shared')) { const n = $('#sharednote'); if (n) n.hidden = true; }
    if (e.target.closest('[data-tip]')) $('#tip').hidden = true;
  });
  document.addEventListener('mouseover', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); });
  document.addEventListener('mouseout', (e) => { const t = e.target.closest('[data-tip]'); if (t && !t.contains(e.relatedTarget) && document.activeElement !== t) $('#tip').hidden = true; });
  document.addEventListener('keydown', (e) => {
    const k = e.key; const ctrl = e.ctrlKey || e.metaKey;
    const editing = e.target.isContentEditable || /INPUT|TEXTAREA/.test(e.target.tagName);
    if (ctrl && k.toLowerCase() === 'k') { e.preventDefault(); S.palette = { q: '', sel: 0 }; render(); return; }
    if (ctrl && k.toLowerCase() === 's') { e.preventDefault(); if (!Object.keys(S.drafts).length) return; if (S.review) save(); else { S.review = true; S.compare = false; render(); } return; }
    if (S.palette) {
      const n = (S.palette.items || []).length;
      if (k === 'Escape') { S.palette = null; render(); }
      else if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); S.palette.sel = Math.max(0, Math.min(n - 1, (S.palette.sel || 0) + (k === 'ArrowDown' ? 1 : -1))); $$('.palette .res button').forEach((b, i) => b.classList.toggle('on', i === S.palette.sel)); const on = $('.palette .res .on'); if (on) on.scrollIntoView({ block: 'nearest' }); }
      else if (k === 'Enter' && n) { e.preventDefault(); open(S.palette.items[S.palette.sel || 0]); }
      return;
    }
    if (k === 'Escape') {
      if (S.menu) { S.menu = false; render(); }
      else if (editing) e.target.blur();
      else if (S.review || S.compare) { S.review = false; S.compare = false; render(); }
      else if (S.open) close();
      return;
    }
    if (editing || !/^Arrow/.test(k)) return;
    if (S.open && (k === 'ArrowDown' || k === 'ArrowUp')) {
      const order = $$('.rail [data-open]').map((b) => b.dataset.open);
      const i = order.indexOf(S.open); const nx = order[i + (k === 'ArrowDown' ? 1 : -1)];
      if (nx) { e.preventDefault(); open(nx); $('.rail .cur') && $('.rail .cur').focus(); }
      return;
    }
    const items = $$('.home [data-open]'); if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const nx = items[i < 0 ? 0 : Math.max(0, Math.min(items.length - 1, i + (k === 'ArrowRight' || k === 'ArrowDown' ? 1 : -1)))];
    e.preventDefault(); nx.focus();
  });
  let rz = null;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(layoutPipes, 60); });

  // ---------------------------------------------------------------- hooks for states.js
  window.D2 = {
    project(id) { S.pid = id; S.open = null; S.drafts = {}; S.order = []; S.scan = null; render(); },
    open(id, then) { open(id, then); },
    edit(callId, partIndex, segIndex, fn) {
      const p = project(); const c = callById(p, callId); const seg = c.prompt.parts[partIndex].segments[segIndex];
      setDraft(seg, fn(seg.value), callId); render();
    },
    review() { S.review = true; S.compare = false; render(); },
    compare() { S.compare = true; S.review = false; render(); showDifference(); },
    scan(first, stopAt) { startScan(first, stopAt); },
    focus(sel) { const el = $(sel); if (!el) return; el.focus(); if (el.dataset.tip) showTip(el); if (el.dataset.shared) showShared(el); },
    state: S,
  };
  render();
})();
