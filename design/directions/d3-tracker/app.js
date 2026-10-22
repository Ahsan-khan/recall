/* Recall, direction d3 "Tracker": every prompt in one sortable, filterable table,
   with the prompt document, editing and the exact code-change review in a panel on the right.
   Vanilla JS, no network. Components are small functions returning HTML strings so they can
   be ported into the real app's renderer. Data: window.RC_DATA (real scans), helpers: window.RC. */
(function () {
  'use strict';
  const DATA = window.RC_DATA;
  const RC = window.RC;

  // ======================================================================
  // Model: turn a scan into plain rows (names, groups, status, editability)
  // ======================================================================

  const PROVIDERS = {
    anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google Gemini', litellm: 'LiteLLM', crewai: 'CrewAI',
    langchain: 'LangChain', llamaindex: 'LlamaIndex', 'pydantic-ai': 'Pydantic AI', 'vercel-ai': 'Vercel AI SDK',
  };
  const ROLE_WORDS = {
    system: 'Instructions', instructions: 'Instructions', developer: 'Developer instructions', user: 'Message',
    assistant: 'Earlier answer', tool: 'Tool result', template: 'Prompt', prompt: 'Prompt', input: 'Text to speak',
    role: 'Role', goal: 'Goal', backstory: 'Backstory', description: 'Task', expected_output: 'Expected result', '*': 'Conversation',
  };
  const ROLE_HINTS = {
    assistant: 'An answer your code adds as an example of what it wants back',
    tool: 'What your code sends back after the model asks for a tool',
    '*': 'The chat so far, sent by your code',
  };
  const STATUS = {
    ok: { cls: 'ok', text: 'Double-checked', order: 3 },
    look: { cls: 'look', text: 'Needs a look', order: 0 },
    wait: { cls: 'wait', text: 'Not checked yet', order: 2 },
    checking: { cls: 'wait', text: 'Checking now...', order: 2 },
    cant: { cls: 'cant', text: "Couldn't read", order: 1 },
  };
  // The simulated 'Needs a look' prompt per project (one that also has parts decided when the app runs).
  const MISMATCH = { 'research-agents': 'cc2084' };
  const GENERIC_FILES = new Set(['route', 'routes', 'index', 'main', 'flow', 'pipeline', 'steps', 'crew', 'handler', 'handlers', 'api', 'app', 'service', 'llm', 'client', 'prompts', 'config', 'graph']);
  const GENERIC_DIRS = new Set(['src', 'app', 'lib', 'features', 'api', 'apps', 'jobs', 'workflows', 'services', 'worker', 'server', 'prompts', 'utils', 'core', 'pages', 'routes']);

  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const human = (s) => cap(String(s).replace(/\.[a-z]+$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase().trim());
  const isTestFile = (f) => /(^|\/)(tests?|__tests__|spec)\//.test(f) || /\.(test|spec)\.[jt]sx?$/.test(f) || /(^|\/)test_[^/]+\.py$/.test(f);
  const dirOf = (f) => f.split('/').slice(0, -1).join('/');
  const baseOf = (f) => f.split('/').pop();
  const segKey = (seg) => seg.source.file + '@' + seg.source.literal.contentStart;
  const canEdit = (seg) => seg.type === 'text' && seg.editable && seg.source && seg.source.literal && seg.source.literal.contentStart != null;

  function featureOf(file) {
    const parts = file.split('/');
    const base = parts.pop().replace(/\.[^.]+$/, '');
    const dirs = parts.filter((d) => !GENERIC_DIRS.has(d) && !/^(briefhound|tallyfern)$/i.test(d));
    if (GENERIC_FILES.has(base.toLowerCase())) return human(dirs.slice(-2).join(' ') || base);
    return human(dirs.length ? dirs[dirs.length - 1] : base);
  }

  function textOf(call) {
    return RC.segmentsOf(call).filter((x) => x.seg.type === 'text').map((x) => x.seg.value).join('');
  }

  /** A short plain name from the start of a prompt's own words. */
  function nameFromText(text) {
    const line = text.trim().replace(/^#+\s*/, '').split('\n')[0].trim();
    const sentence = line.split(/(?<=[.!?:])\s/)[0].replace(/[.!?:]+$/, '');
    let m = sentence.match(/^You are (?:the|a|an) (.+?)(?:\s+(?:at|for|in|on|of|who|that|and|from)\b|[,;]|$)/i);
    if (m) return cap(m[1].split(' ').slice(0, 4).join(' '));
    m = sentence.match(/^You (\w+) (.+)$/i);
    if (m && !/^(are|will|must|should|can)$/i.test(m[1])) {
      const words = [];
      for (const w of m[2].split(/\s+/)) {
        if (/^(for|in|to|from|that|who|which|so|before|on|at|into|when|about|with|written|of)$/i.test(w) && words.length >= 1) break;
        words.push(w.replace(/[,;]$/, ''));
        if (words.length >= 5 || /[,;]$/.test(w)) break;
      }
      return cap(m[1].toLowerCase() + ' ' + words.join(' '));
    }
    return cap(sentence.split(/\s+/).slice(0, 6).join(' '));
  }

  function goodName(n) {
    if (!n || /\(\d+\)$/.test(n)) return null;
    if (/^(run|process|test|build|post|get|put|routes?|handle|llm)\b/i.test(n) || /\btest$/i.test(n)) return null;
    const stripped = n.replace(/\s+(prompt|step)$/i, '');
    if (stripped !== n && stripped.split(' ').length < 2) return null;
    return stripped;
  }

  function plainReason(seg) {
    const r = seg.reason || '';
    const e = seg.expr || '';
    if (/condition/.test(r)) {
      const c = (e.match(/^(.+?)\s*\?/) || e.match(/\bif\s+(.+?)\s+else\b/) || [])[1];
      if (/^await /.test(e)) return 'Your code fetches this text, and what comes back depends on the user, so it is only known when the app runs.';
      return 'Your code picks one of two texts depending on ' + (c ? '"' + c.trim() + '"' : 'a condition') + ', so which one is sent is only known when the app runs.';
    }
    if (/key computed/.test(r)) {
      const k = (e.match(/\[(.+)\]/) || [])[1];
      return 'Your code picks this text from a list by ' + (k ? '"' + k + '"' : 'a key') + ', which is only known when the app runs.';
    }
    if (/function/.test(r)) {
      const calls = [...e.matchAll(/([A-Za-z_$][\w$.]*)\s*\(/g)].map((x) => x[1]).filter((x) => x !== 'await');
      const fn = calls.length ? calls[calls.length - 1] : e;
      return 'Your code runs ' + fn + '() to make this part each time, so its words are only known when the app runs.';
    }
    return cap(r || 'It is put together while your app runs') + '.';
  }

  function buildModel(project, opts) {
    const inv = project.inventory;
    const calls = inv.calls;
    const flows = project.flows || [];
    const standalone = project.standalone || [];
    const fileOrder = new Map(inv.files.map((f, i) => [f.path, i]));
    const byCallId = new Map();
    const lits = {};
    const rows = [];

    for (const call of calls) {
      const segs = RC.segmentsOf(call).map((x) => x.seg);
      const texts = segs.filter((s) => s.type === 'text');
      const dyns = segs.filter((s) => s.type === 'dynamic');
      const phs = segs.filter((s) => s.type === 'placeholder');
      const allText = texts.map((s) => s.value).join('');
      const nonSpace = (t) => (t.match(/\S/g) || []).length;
      const textChars = nonSpace(allText);
      const editChars = texts.filter(canEdit).reduce((a, s) => a + nonSpace(s.value), 0);
      const shared = new Set();
      for (const s of texts) {
        for (const id of s.sharedBy || []) if (id !== call.id) shared.add(id);
        if (canEdit(s)) {
          const k = segKey(s);
          (lits[k] = lits[k] || { file: s.source.file, literal: s.source.literal, value: s.value, calls: new Set() }).calls.add(call.id);
        }
      }
      const row = {
        id: call.id, call, file: call.file, line: call.line, isTest: isTestFile(call.file),
        provider: PROVIDERS[call.api.provider] || cap(call.api.provider), model: call.model && call.model.value,
        apiLabel: call.api.label, tokens: textChars ? RC.tokens(call) : 0, dynCount: dyns.length, phCount: phs.length,
        shared: [...shared], cant: null, flow: null, step: null, group: null,
      };
      const ratio = textChars ? editChars / (textChars + 220 * dyns.length) : 0;
      row.editRatio = ratio;
      row.edit = !textChars ? 'None' : ratio >= 0.999 ? 'All of it' : ratio >= 0.7 ? 'Most of it' : ratio >= 0.3 ? 'Some of it' : ratio > 0 ? 'A little' : 'None';
      row.editBars = { 'All of it': 4, 'Most of it': 3, 'Some of it': 2, 'A little': 1, None: 0 }[row.edit];
      if (!textChars && call.prompt.status === 'unresolved') {
        row.cant = dyns.length ? 'The whole prompt is decided when your app runs. ' + plainReason(dyns[0]) : 'We found the AI call, but its words come from somewhere this version cannot follow yet.';
      }
      // Name and place: hand-made workflows and stand-alone lists first.
      flows.forEach((f, fi) => f.steps.forEach((st, si) => {
        if (st.file === call.file && st.line === call.line) { row.flow = { f, fi }; row.step = { n: si + 1, of: f.steps.length }; row.name = st.name; }
      }));
      if (!row.flow) {
        const fi = flows.findIndex((f) => f.steps.some((st) => st.file === call.file) || (f.entry && f.entry.file === call.file));
        if (fi >= 0) row.flow = { f: flows[fi], fi };
      }
      const sa = standalone.find((s) => s.file === call.file && s.line === call.line);
      if (sa) { row.name = sa.name; row.description = sa.description; row.standalone = true; row.flow = null; row.step = null; }
      if (!row.name) row.name = goodName(call.name) || (allText.trim() ? nameFromText(allText) : cap(String(call.name).replace(/\s*\(\d+\)$/, '')));
      row.start = allText.replace(/^\s*#+\s*/, '').replace(/\s+/g, ' ').trim();
      byCallId.set(call.id, row);
      rows.push(row);
    }
    // Tests: name them after the product prompt they copy.
    for (const row of rows) {
      if (!row.isTest || row.step || row.standalone) continue;
      const first = textOf(row.call).trim().slice(0, 200);
      const twin = first && rows.find((r) => !r.isTest && textOf(r.call).trim().slice(0, 200) === first);
      if (twin) { row.name = twin.name; row.twin = twin.id; }
      row.flow = null;
    }
    // Issues: attach to an unreadable call nearby, otherwise list them on their own.
    const unread = rows.filter((r) => r.cant);
    const issueByCall = new Map();
    for (const iss of inv.issues) {
      const near = unread.find((r) => dirOf(iss.file).startsWith(dirOf(r.file)));
      if (near && iss.kind === 'unsupported') {
        (issueByCall.get(near.id) || issueByCall.set(near.id, []).get(near.id)).push(iss);
        for (const r of unread) if (r !== near && dirOf(r.file) === dirOf(near.file) && !issueByCall.has(r.id)) issueByCall.set(r.id, issueByCall.get(near.id));
      } else {
        rows.push({
          id: 'issue:' + iss.file + ':' + iss.line, call: null, file: iss.file, line: iss.line, isTest: false,
          name: iss.kind === 'possible-call' ? 'Possible AI call in ' + baseOf(iss.file) : 'Unread file ' + baseOf(iss.file),
          cant: iss.message, start: iss.message, provider: '', model: null, tokens: 0, dynCount: 0, phCount: 0, shared: [],
          edit: 'None', editBars: 0, editRatio: 0, issueOnly: true,
        });
      }
    }
    for (const [id, list] of issueByCall) {
      const r = byCallId.get(id);
      const files = [...new Set(list.map((i) => i.file.split('/').slice(-2).join('/')))];
      r.cant = 'Its words are kept in ' + files.join(' and ') + '. This version cannot read prompts kept in YAML or JSON config files yet.';
    }
    // Status (simulated: Claude has checked everything except prompts in tests, and one reads differently).
    const pick = MISMATCH[project.id] && rows.find((r) => r.id.startsWith(MISMATCH[project.id]));
    const mismatch = (pick && pick.id) || (rows.find((r) => r.call && !r.isTest && r.dynCount && r.tokens > 60 && !r.cant) || {}).id;
    for (const r of rows) {
      r.status = r.cant ? 'cant' : opts.noKey ? 'wait' : r.id === mismatch ? 'look' : r.isTest ? 'wait' : 'ok';
      r.order = r.issueOnly ? 1e6 : (fileOrder.get(r.file) || 0) * 1000 + r.line;
    }
    // Groups.
    for (const r of rows) {
      if (r.issueOnly) r.group = { key: 'zz-issues', title: "Couldn't read", kind: 'Found while scanning', sort: 9e6 };
      else if (r.isTest) r.group = { key: 'zy-tests', title: 'In your tests', kind: 'Test code that sends copies of the prompts above', sort: 8e6 };
      else if (r.flow) r.group = { key: 'f' + r.flow.fi, title: r.flow.f.name, kind: 'Workflow, ' + r.flow.f.steps.length + ' steps', desc: r.flow.f.description, sort: r.flow.fi };
      else if (r.standalone) r.group = { key: 's', title: 'On their own', kind: 'Prompts that are not part of a workflow', sort: 1000 };
      else {
        const feat = featureOf(r.file);
        r.group = { key: 'g:' + feat, title: feat, kind: 'Feature', sort: 2000 + r.order / 1e6 };
      }
      if (r.flow && r.step) r.order = r.step.n;
      else if (r.flow) r.order = 100 + r.line;
    }
    return { project, rows, byId: new Map(rows.map((r) => [r.id, r])), lits, mismatch };
  }

  function richestProject() {
    return DATA.projects.slice().sort((a, b) => (b.inventory.calls.length + 5 * (b.flows || []).length) - (a.inventory.calls.length + 5 * (a.flows || []).length))[0].id;
  }

  // ======================================================================
  // State
  // ======================================================================
  const S = {
    projectId: null, M: null, sel: null, cursor: null, view: 'all', q: '', groupBy: 'workflow', provider: '',
    sort: null, dir: 1, tab: 'prompt', mode: 'doc', pending: {}, committed: {}, history: [], noKey: false,
    scan: null, popOpen: false,
  };

  function loadProject(id, opts) {
    S.projectId = id;
    S.M = buildModel(DATA.projects.find((p) => p.id === id), { noKey: S.noKey, ...(opts || {}) });
    S.sel = null; S.cursor = null; S.mode = 'doc'; S.tab = 'prompt'; S.pending = {}; S.committed = {}; S.history = [];
  }

  const valueOf = (seg) => {
    if (!canEdit(seg)) return seg.value;
    const k = segKey(seg);
    return k in S.pending ? S.pending[k] : k in S.committed ? S.committed[k] : seg.value;
  };
  const rowDirty = (r) => r.call && RC.segmentsOf(r.call).some(({ seg }) => canEdit(seg) && segKey(seg) in S.pending);

  // ======================================================================
  // Small helpers
  // ======================================================================
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const shortPath = (f) => { const p = f.split('/'); return p.length > 3 ? p.slice(-3).join('/') : f; };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  function visibleRows() {
    const M = S.M;
    let rows = M.rows;
    if (S.scan) {
      const order = new Map(M.project.inventory.files.map((f, i) => [f.path, i]));
      rows = rows.filter((r) => !r.issueOnly && (order.get(r.file) || 0) < S.scan.files);
    }
    if (S.view === 'look') rows = rows.filter((r) => r.status === 'look');
    if (S.view === 'dirty') rows = rows.filter(rowDirty);
    if (S.view === 'cant') rows = rows.filter((r) => r.status === 'cant');
    if (S.provider) rows = rows.filter((r) => r.provider === S.provider);
    if (S.q) {
      const q = S.q.toLowerCase();
      rows = rows.filter((r) => (r.name + ' ' + (r.description || '') + ' ' + r.start + ' ' + r.file + ' ' + (r.flow ? r.flow.f.name : '') + ' ' + r.provider + ' ' + (r.model || '')).toLowerCase().includes(q));
    }
    const key = {
      name: (r) => r.name.toLowerCase(), flow: (r) => (r.flow ? r.flow.f.name + (r.step ? r.step.n : 99) : 'zz'), model: (r) => r.provider + (r.model || ''),
      status: (r) => STATUS[r.status].order, size: (r) => r.tokens, edit: (r) => r.editRatio, shared: (r) => r.shared.length, issue: (r) => (r.cant ? 0 : r.dynCount ? 1 : 2),
    }[S.sort];
    const groupKey = {
      workflow: (r) => [r.group.sort, r.group.key],
      status: (r) => [STATUS[r.status].order, r.status],
      file: (r) => [0, r.file],
      none: () => [0, ''],
    }[S.groupBy];
    return rows.slice().sort((a, b) => {
      const ga = groupKey(a), gb = groupKey(b);
      if (ga[0] !== gb[0]) return ga[0] - gb[0];
      if (ga[1] !== gb[1]) return ga[1] < gb[1] ? -1 : 1;
      if (key) { const ka = key(a), kb = key(b); if (ka !== kb) return (ka < kb ? -1 : 1) * S.dir; }
      return a.order - b.order;
    });
  }

  function groupOf(r) {
    if (S.groupBy === 'workflow') return r.group;
    if (S.groupBy === 'status') return { key: r.status, title: STATUS[r.status].text, kind: '' };
    if (S.groupBy === 'file') return { key: r.file, title: baseOf(r.file), kind: dirOf(r.file), mono: true };
    return null;
  }

  // ======================================================================
  // Components
  // ======================================================================

  function StatusPill(status) {
    const s = STATUS[status];
    return `<span class="status ${s.cls}">${s.text}</span>`;
  }

  function ProjectSwitcher() {
    const p = S.M.project;
    return `<span class="p-name">${esc(p.name)}</span><span class="p-path">Desktop / Recall samples / ${esc(p.id)}</span>
      <svg class="caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  }

  function ProjectMenu() {
    return `<div class="pop-h">Your projects</div>` + DATA.projects.map((p) => `
      <button class="opt ${p.id === S.projectId ? 'cur' : ''}" data-project="${esc(p.id)}" role="option">
        <b>${esc(p.name)}</b><span class="cnt">${plural(p.inventory.calls.length, 'prompt')}</span>
        <span>${esc(p.tagline || 'Desktop / Recall samples / ' + p.id)}</span>
      </button>`).join('');
  }

  function ScanLine() {
    if (S.scan) return `<span class="live-dot"></span><span>Reading <b>${S.scan.files} of ${S.scan.total}</b> files...</span>`;
    const inv = S.M.project.inventory;
    return `<span><b>${plural(inv.calls.length, 'prompt')}</b> in ${plural(inv.stats.aiFiles, 'file')} · scanned just now</span>`;
  }

  function ViewTabs() {
    const rows = S.M.rows;
    const n = { all: rows.length, look: rows.filter((r) => r.status === 'look').length, dirty: rows.filter(rowDirty).length, cant: rows.filter((r) => r.status === 'cant').length };
    const tab = (id, label, cls) => `<button class="view ${cls || ''}" role="tab" data-view="${id}" aria-selected="${S.view === id}">${label}<span class="n ${n[id] ? 'has' : ''}">${n[id]}</span></button>`;
    return `<div class="views" role="tablist" aria-label="Saved views">${tab('all', 'All')}${tab('look', 'Needs a look', 'look')}${tab('dirty', 'Changed, not saved')}${tab('cant', "Couldn't read", 'cant')}</div>`;
  }

  function TableOptions() {
    const providers = [...new Set(S.M.rows.map((r) => r.provider).filter(Boolean))].sort();
    const opt = (v, t, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`;
    return `<div class="t-opts">
      <select class="select" id="groupBy" aria-label="Group">${opt('workflow', 'Group by workflow', S.groupBy)}${opt('status', 'Group by status', S.groupBy)}${opt('file', 'Group by file', S.groupBy)}${opt('none', 'No groups', S.groupBy)}</select>
      <select class="select" id="provider" aria-label="Provider">${opt('', 'Every provider', S.provider)}${providers.map((p) => opt(p, p, S.provider)).join('')}</select>
    </div>`;
  }

  function ColumnHead() {
    const th = (id, label, cls) => `<button class="th ${cls || ''} col-${id}" data-sort="${id}" ${S.sort === id ? `aria-sort="${S.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${label}</button>`;
    return `<div class="t-colhead cols" role="row">
      ${th('name', 'Prompt')}${th('flow', 'Workflow and step')}${th('model', 'Provider and model')}${th('status', 'Status')}
      ${th('size', 'Size', 'num')}${th('edit', 'You can edit')}${th('shared', 'Shared text')}${th('issue', 'Issues')}
    </div>`;
  }

  function GroupHeading(g, count) {
    return `<div class="group-h" role="presentation"><h2 class="${g.mono ? 'mono' : ''}">${esc(g.title)}</h2>
      <span class="kind ${g.mono ? 'mono' : ''}">${esc(g.kind || '')}${g.kind ? ' · ' : ''}${plural(count, 'prompt')}</span>
      ${g.desc ? `<span class="desc">${esc(g.desc)}</span>` : ''}</div>`;
  }

  function Row(r) {
    const sub = r.cant ? r.cant : r.description || r.start;
    const flowCell = r.step
      ? (S.groupBy === 'workflow' ? `Step ${r.step.n} of ${r.step.of}<span class="sub">${esc(r.flow.f.name)}</span>` : `${esc(r.flow.f.name)}<span class="sub">Step ${r.step.n} of ${r.step.of}</span>`)
      : r.flow ? `Used by its steps<span class="sub">${esc(r.flow.f.name)}</span>` : r.isTest ? `<span class="quiet">Test code</span>` : `<span class="quiet">On its own</span>`;
    const compact = r.step ? ' · Step ' + r.step.n : '';
    const issue = r.cant ? `<span class="issue-txt">Couldn't read</span><span class="sub">${r.issueOnly ? 'No prompt found' : 'See the reason'}</span>`
      : r.dynCount ? `<span class="dyn-txt">${plural(r.dynCount, 'part')} decided</span><span class="sub">when your app runs</span>` : '<span class="quiet" aria-label="None">—</span>';
    const meter = '<span class="edit-meter">' + [1, 2, 3, 4].map((i) => `<i class="${i <= r.editBars ? 'on' : ''}"></i>`).join('') + '</span>';
    const checkNow = r.status === 'wait' && !S.noKey ? `<button class="check-now" data-check="${esc(r.id)}">Check now</button>` : '';
    return `<div class="row cols ${S.sel === r.id ? 'sel' : ''} ${S.cursor === r.id ? 'cur' : ''}" role="row" tabindex="-1" data-id="${esc(r.id)}">
      <div class="r-name"><div class="r-title"><b>${esc(r.name)}</b>${r.isTest ? '<span class="tag test">Test</span>' : ''}${rowDirty(r) ? '<span class="tag unsaved">Unsaved</span>' : ''}</div>
        <div class="r-sub">${esc(sub)}<span class="compact-meta">${esc(compact)}</span></div></div>
      <div class="cell col-flow">${flowCell}</div>
      <div class="cell col-model">${r.provider ? esc(r.provider) + `<span class="sub">${esc(r.model || 'Model set elsewhere')}</span>` : '<span class="quiet">Unknown</span>'}</div>
      <div class="col-status" data-tip="${esc(statusTip(r))}">${StatusPill(r.status)}${checkNow}</div>
      <div class="cell num col-size">${r.tokens ? 'about ' + r.tokens : '<span class="quiet">None</span>'}<span class="sub">${r.tokens ? 'tokens' : ''}</span></div>
      <div class="cell col-edit">${esc(r.edit)}${meter}</div>
      <div class="cell col-shared">${r.shared.length ? `Also in ${r.shared.length}<span class="sub">other prompt${r.shared.length > 1 ? 's' : ''}</span>` : '<span class="quiet" aria-label="None">—</span>'}</div>
      <div class="cell col-issue">${issue}</div>
    </div>`;
  }

  function statusTip(r) {
    if (r.status === 'ok') return 'Double-checked: Claude read this prompt the same way.';
    if (r.status === 'look') return 'Needs a look: Claude read this prompt differently, so compare the two readings.';
    if (r.status === 'cant') return "Couldn't read: " + esc(r.cant);
    if (S.noKey) return 'Not checked yet: add a Claude API key in Settings.';
    return 'Not checked yet: prompts in tests are double-checked only when you ask. Hover the row and choose Check now.';
  }

  function Notices() {
    let out = '';
    if (S.scan) {
      const found = visibleRows().length;
      const pct = Math.round((S.scan.files / S.scan.total) * 100);
      out += `<div class="notice progress" role="status"><div class="grow"><b>Reading ${S.scan.files} of ${S.scan.total} files...</b> Found ${plural(found, 'prompt')} so far. You can open them while the scan runs.
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div></div></div>`;
    }
    if (S.noKey) {
      out += `<div class="notice"><div class="grow"><b>Not checked yet.</b> Add a Claude API key in Settings and Claude will double-check how every prompt reads.</div><button class="btn" data-act="settings">Open Settings</button></div>`;
    }
    return out;
  }

  function Tracker() {
    const p = S.M.project;
    const rows = visibleRows();
    let body = '';
    let lastKey = null;
    const counts = {};
    rows.forEach((r) => { const g = groupOf(r); if (g) counts[g.key] = (counts[g.key] || 0) + 1; });
    for (const r of rows) {
      const g = groupOf(r);
      if (g && g.key !== lastKey) { body += GroupHeading(g, counts[g.key]); lastKey = g.key; }
      body += Row(r);
    }
    if (S.scan) body += '<div class="skeleton"><i></i><i></i></div><div class="skeleton"><i></i><i></i></div>';
    if (!rows.length && !S.scan) body = EmptyView();
    return `<div class="t-head">
        <div class="t-title"><h1>${esc(p.name)}</h1>${p.tagline ? `<span class="tagline">${esc(p.tagline)}</span>` : ''}</div>
        <div class="t-tools">${ViewTabs()}${TableOptions()}</div>
      </div>
      ${Notices()}
      <div class="t-scroll" id="tscroll" role="grid" aria-label="Prompts">${ColumnHead()}${body}</div>`;
  }

  function EmptyView() {
    if (S.q) return `<div class="empty"><b>No prompt matches "${esc(S.q)}"</b>Try a word from the prompt's text, or a file name.</div>`;
    return {
      look: '<div class="empty"><b>Nothing needs a look</b>Claude read every checked prompt the same way.</div>',
      dirty: '<div class="empty"><b>No unsaved changes</b>Prompts you edit show up here until you save them.</div>',
      cant: '<div class="empty"><b>Every prompt was read</b>Nothing in this project was skipped.</div>',
    }[S.view] || '<div class="empty"><b>No prompts here</b>Choose another provider or view.</div>';
  }

  // ---------- Detail ----------

  function Detail(r) {
    const tabs = r.call ? `<div class="d-tabs" role="tablist">
        <button class="view" role="tab" data-tab="prompt" aria-selected="${S.tab === 'prompt' && S.mode === 'doc'}">The real prompt</button>
        <button class="view" role="tab" data-tab="code" aria-selected="${S.tab === 'code' && S.mode === 'doc'}">The actual file</button>
        ${S.mode === 'review' ? '<button class="view" role="tab" aria-selected="true">Review changes</button>' : ''}
        ${S.mode === 'compare' ? '<button class="view" role="tab" aria-selected="true">Compare readings</button>' : ''}
      </div>` : '<div style="height:12px"></div>';
    let main;
    if (!r.call) main = CantDoc(r);
    else if (S.mode === 'review') main = ChangeReview();
    else if (S.mode === 'compare') main = CompareReadings(r);
    else if (S.tab === 'code') main = CodeView(r);
    else main = StatusBanner(r) + PromptDocument(r);
    return `${DetailHeader(r)}${tabs}</div>
      <div class="d-body"><div class="d-main" id="dmain">${main}</div>${r.call && S.mode === 'doc' ? Aside(r) : ''}</div>
      ${ActionBar(r)}`;
  }

  function DetailHeader(r) {
    const crumb = r.step ? `${esc(r.flow.f.name)} · Step ${r.step.n} of ${r.step.of}` : r.flow ? esc(r.flow.f.name) : esc(r.group.title);
    const meta = [StatusPill(r.status)];
    if (r.provider) meta.push(`<span>${esc(r.provider)}${r.model ? ' · ' + esc(r.model) : ''}</span>`);
    if (r.tokens) meta.push(`<span>about ${r.tokens} tokens</span>`);
    if (r.shared.length) meta.push(`<span style="color:var(--shared);font-weight:600">Shared text: also used in ${plural(r.shared.length, 'other prompt')}</span>`);
    meta.push(`<button class="filelink" data-tab="code" title="Show the actual file">${esc(shortPath(r.file))}:${r.line}</button>`);
    return `<div class="d-head"><div class="d-crumb"><span>${crumb}</span><span class="grow"></span>
        <button class="icon-btn" data-act="close" aria-label="Close (Esc)" data-tip="Close  (Esc)"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>
      <h2 class="d-name">${esc(r.name)}</h2>
      ${r.description ? `<p class="d-purpose">${esc(r.description)}</p>` : ''}
      <div class="d-meta">${meta.join('')}</div>`;
  }

  function StatusBanner(r) {
    if (r.status === 'look') return `<div class="banner look"><div class="grow"><b>Needs a look.</b> Claude read this prompt differently. Compare the two readings to see where.</div><button class="btn primary" data-act="compare">Compare readings</button></div>`;
    if (r.status === 'cant') return `<div class="banner cant"><div class="grow"><b>Couldn't read this prompt.</b> ${esc(r.cant)}</div></div>`;
    if (r.status === 'wait' && S.noKey) return `<div class="banner wait"><div class="grow"><b>Not checked yet.</b> Add a Claude API key in Settings to have Claude double-check this prompt.</div></div>`;
    return '';
  }

  function PromptDocument(r) {
    const parts = r.call.prompt.parts;
    if (!parts.length) return CantDoc(r);
    return `<div class="doc">${parts.map((p) => Part(p, r)).join('')}</div>`;
  }

  function Part(part, r) {
    const word = ROLE_WORDS[part.role] || cap(part.role);
    const hint = ROLE_HINTS[part.role] || '';
    const segs = part.segments;
    const html = segs.map((s, i) => Segment(s, r, segs[i - 1], segs[i + 1])).join('');
    const shared = new Set();
    for (const s of segs) for (const id of s.sharedBy || []) if (id !== r.id) shared.add(id);
    const note = shared.size ? `<span class="shared-note">Shared text: also used in ${plural(shared.size, 'other prompt')}. Changing it changes them too.</span>` : '';
    return `<section class="part"><div class="part-h"><h3>${esc(word)}</h3>${note}${hint && !note ? `<span class="hint">${esc(hint)}</span>` : ''}</div><div class="prose ${shared.size ? 'has-shared' : ''}">${html}</div></section>`;
  }

  function Segment(seg, r, prev, next) {
    if (seg.type === 'placeholder') return Token(seg);
    if (seg.type === 'dynamic') {
      const own = (!prev || (prev.type === 'text' && /\n$/.test(valueOf(prev)))) && (!next || (next.type === 'text' && /^\n/.test(valueOf(next))));
      return DecidedBlock(seg, !prev && !next ? true : own);
    }
    const v = valueOf(seg);
    if (!v) return '';
    if (!v.trim()) return esc(v);
    const sharedIds = (seg.sharedBy || []).filter((id) => id !== r.id);
    const cls = ['seg'];
    let tip = '';
    if (sharedIds.length) {
      cls.push('shared');
      const names = sharedIds.map((id) => (S.M.byId.get(id) || {}).name).filter(Boolean);
      tip = `<b>Shared text.</b> Also used in ${plural(sharedIds.length, 'other prompt')}${names.length ? ': ' + esc([...new Set(names)].join(', ')) : ''}. Changing it changes them too.`;
    }
    if (canEdit(seg)) {
      const k = segKey(seg);
      if (k in S.pending) cls.push('changed');
      return `<span class="${cls.join(' ')}" contenteditable="plaintext-only" spellcheck="false" data-key="${esc(k)}"${tip ? ` data-tip="${esc(tip)}"` : ''}>${esc(v)}</span>`;
    }
    cls.push('locked');
    tip = (tip ? tip + '<br>' : '') + "You can't edit this part here: " + esc(seg.readonlyReason || 'Recall cannot map it back to one place in the code') + '.';
    return `<span class="${cls.join(' ')}" data-tip="${esc(tip)}">${esc(v)}</span>`;
  }

  function Token(seg) {
    const label = seg.label || RC.friendlyName(seg.expr);
    const where = seg.source ? `${esc(shortPath(seg.source.file))}, line ${seg.source.line}` : '';
    const tip = `<b>Filled in by your code</b> each time it runs.<br>It comes from <span class="mono">${esc(seg.expr)}</span>${where ? '<br>' + where : ''}.`;
    return `<span class="tok" tabindex="0" data-tip="${esc(tip)}">${esc(label)}</span>`;
  }

  function DecidedBlock(seg, block) {
    return `<span class="dynblock ${block ? '' : 'dyn-inline'}"><b>Decided when your app runs.</b> <span class="why">${esc(plainReason(seg))}</span>${block ? ` <code>${esc(seg.expr)}</code>` : ''}</span>`;
  }

  function CantDoc(r) {
    return `<div class="cant-doc">${r.call ? '' : `<div class="banner cant" style="margin:0 0 16px"><div class="grow"><b>Couldn't read.</b> ${esc(r.cant)}</div></div>`}
      <p>${r.call ? 'There is no fixed text to show for this prompt.' : 'We noticed something that looks like an AI call, but found no prompt to show.'}</p>
      <p>Where it is: <button class="filelink" data-tab="code">${esc(r.file)}:${r.line}</button></p></div>`;
  }

  function Aside(r) {
    const segs = RC.segmentsOf(r.call).map((x) => x.seg);
    const phs = segs.filter((s) => s.type === 'placeholder');
    const dyns = segs.filter((s) => s.type === 'dynamic');
    const seen = new Set();
    const tokens = phs.filter((s) => { const k = s.label || s.expr; if (seen.has(k)) return false; seen.add(k); return true; });
    const via = (r.call.via || [])[0];
    let out = `<aside class="d-aside"><section><h3>Where it is</h3>
      <div class="fact">${esc(r.apiLabel)}<span class="mono">${esc(r.file)}, line ${r.line}</span></div>
      ${via ? `<div class="fact">Sent through ${esc(via.function)}()<span class="mono">${esc(via.file)}, line ${via.line}</span></div>` : ''}</section>`;
    if (tokens.length) out += `<section><h3>Filled in by your code</h3>${tokens.map((s) => `<div class="fact"><span class="tok" style="cursor:default">${esc(s.label || RC.friendlyName(s.expr))}</span><span class="mono">${esc(s.expr)}</span></div>`).join('')}</section>`;
    if (dyns.length) out += `<section><h3>Decided when your app runs</h3>${dyns.map((s) => `<div class="fact">${esc(plainReason(s))}</div>`).join('')}</section>`;
    if (r.shared.length) out += `<section><h3>Shared text</h3><div class="fact">Also used in these prompts. Changing it changes them too.</div>${r.shared.map((id) => S.M.byId.get(id)).filter(Boolean).map((o) => `<div class="fact"><button class="linkish" data-open="${esc(o.id)}">${esc(o.name)}</button><span class="mono">${esc(shortPath(o.file))}:${o.line}</span></div>`).join('')}</section>`;
    return out + '</aside>';
  }

  function ActionBar(r) {
    const n = Object.keys(S.pending).length;
    if (S.mode === 'review') {
      const files = [...new Set(Object.keys(S.pending).map((k) => S.M.lits[k].file))];
      return `<div class="d-foot dirty"><div class="msg">Save writes these lines into <b>${esc(files.map(shortPath).join(', '))}</b>. Nothing in your project changes until you save.</div>
        <button class="btn" data-act="back">Back to editing</button><button class="btn primary" data-act="save">Save to code<span class="k">Ctrl S</span></button></div>`;
    }
    if (S.mode === 'compare') {
      return `<div class="d-foot"><div class="msg">Saving only ever changes the fixed text, so the difference does not affect what you edit.</div>
        <button class="btn" data-act="back">Back to the prompt</button><button class="btn primary" data-act="resolve">Mark as checked</button></div>`;
    }
    if (n) {
      return `<div class="d-foot dirty"><div class="msg"><b>Unsaved changes</b> in ${plural(n, 'place')}. Nothing in your project changes until you save.</div>
        <button class="btn" data-act="undo-pending">Undo</button><button class="btn primary" data-act="review">Review changes</button></div>`;
    }
    if (!r.call || !r.call.prompt.parts.length) return '';
    return `<div class="d-foot"><div class="msg">Click any fixed text to edit it. Nothing in your project changes until you save.</div></div>`;
  }

  // ---------- Code: the actual file, and the exact change review ----------

  function fileText(file, withPending) {
    let text = DATA.projects.find((p) => p.id === S.projectId).sources[file] || '';
    const edits = [];
    for (const [k, v] of Object.entries(S.committed)) if (S.M.lits[k] && S.M.lits[k].file === file) edits.push([k, v]);
    if (withPending) for (const [k, v] of Object.entries(S.pending)) if (S.M.lits[k].file === file) edits.push([k, v]);
    const map = new Map(edits);
    [...map].sort((a, b) => S.M.lits[b[0]].literal.contentStart - S.M.lits[a[0]].literal.contentStart)
      .forEach(([k, v]) => { text = applyEdit(text, S.M.lits[k].literal, S.M.lits[k].value, v); });
    return text;
  }

  /** Replace the changed words of one line (with a little context) in the raw literal source. */
  function replaceOnce(raw, a, b, from, lit) {
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let q = 0;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const l = a.slice(Math.max(0, p - 16), p), r = a.slice(a.length - q, Math.min(a.length, a.length - q + 16));
    const needle = l + a.slice(p, a.length - q) + r;
    if (!needle) return null;
    const at = raw.indexOf(needle, from);
    if (at < 0) return null;
    const ins = l + RC.encodeForPreview(b.slice(p, b.length - q), lit) + r;
    return { raw: raw.slice(0, at) + ins + raw.slice(at + needle.length), pos: at + ins.length };
  }

  /** Write a new value into a literal, changing only the words that changed so line breaks,
      continuations and indentation in the source stay as they are. Falls back to RC.spliceLiteral. */
  function applyEdit(text, lit, oldVal, newVal) {
    const s = RC.charIndex(text, lit.contentStart), e = RC.charIndex(text, lit.contentEnd);
    const raw = text.slice(s, e);
    // Same number of lines: change each edited line on its own, in order.
    const ol = oldVal.split('\n'), nl = newVal.split('\n');
    if (ol.length === nl.length) {
      let out = raw, from = 0, ok = true;
      for (let i = 0; i < ol.length && ok; i++) {
        if (ol[i] === nl[i]) continue;
        const res = replaceOnce(out, ol[i], nl[i], from, lit);
        if (res) { out = res.raw; from = res.pos; } else ok = false;
      }
      if (ok) return text.slice(0, s) + out + text.slice(e);
    }
    let p = 0;
    while (p < oldVal.length && p < newVal.length && oldVal[p] === newVal[p]) p++;
    let q = 0;
    while (q < oldVal.length - p && q < newVal.length - p && oldVal[oldVal.length - 1 - q] === newVal[newVal.length - 1 - q]) q++;
    const lineStart = oldVal.lastIndexOf('\n', p - 1) + 1;
    const lineEnd = oldVal.indexOf('\n', oldVal.length - q);
    const l = oldVal.slice(Math.max(lineStart, p - 16), p);
    const r = oldVal.slice(oldVal.length - q, Math.min(lineEnd < 0 ? oldVal.length : lineEnd, oldVal.length - q + 16));
    const needle = l + oldVal.slice(p, oldVal.length - q) + r;
    const at = needle ? raw.indexOf(needle) : -1;
    if (at >= 0 && raw.indexOf(needle, at + 1) < 0 && !/[\\\n]/.test(needle.slice(l.length, needle.length - r.length))) {
      const mid = RC.encodeForPreview(newVal.slice(p, newVal.length - q), lit);
      return text.slice(0, s) + raw.slice(0, at) + l + mid + r + raw.slice(at + needle.length) + text.slice(e);
    }
    return RC.spliceLiteral(text, lit, newVal).after;
  }

  function diffLines(a, b) {
    let s = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length, eb = b.length;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    const A = a.slice(s, ea), B = b.slice(s, eb);
    const dp = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1));
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = [];
    for (let i = 0; i < s; i++) ops.push({ t: '=', a: i, b: i });
    let i = 0, j = 0;
    while (i < A.length || j < B.length) {
      if (i < A.length && j < B.length && A[i] === B[j]) { ops.push({ t: '=', a: s + i, b: s + j }); i++; j++; }
      else if (j < B.length && (i >= A.length || dp[i][j + 1] > dp[i + 1][j])) { ops.push({ t: '+', b: s + j }); j++; }
      else { ops.push({ t: '-', a: s + i }); i++; }
    }
    for (let k = 0; k < a.length - ea; k++) ops.push({ t: '=', a: ea + k, b: eb + k });
    return ops;
  }

  function markPair(x, y) {
    let p = 0;
    while (p < x.length && p < y.length && x[p] === y[p]) p++;
    let q = 0;
    while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
    const m = (s) => esc(s.slice(0, p)) + '<mark>' + esc(s.slice(p, s.length - q)) + '</mark>' + esc(s.slice(s.length - q));
    return [m(x), m(y)];
  }

  function Hunks(file, before, after) {
    const a = before.split('\n'), b = after.split('\n');
    const ops = diffLines(a, b);
    const changed = ops.map((o, i) => (o.t !== '=' ? i : -1)).filter((i) => i >= 0);
    if (!changed.length) return '';
    const keep = new Set();
    for (const i of changed) for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < ops.length) keep.add(k);
    let html = `<div class="code hunk"><div class="file-h"><span class="mono">${esc(file)}</span></div>`;
    let last = -1;
    for (let i = 0; i < ops.length; i++) {
      if (!keep.has(i)) continue;
      if (last >= 0 && i > last + 1) html += `<div class="gap">${i - last - 1} unchanged lines</div>`;
      const o = ops[i];
      if (o.t === '-' ) {
        // pair a run of removed lines with the following run of added lines to mark the exact words
        let j = i; const dels = [], adds = [];
        while (j < ops.length && ops[j].t === '-') dels.push(ops[j++]);
        while (j < ops.length && ops[j].t === '+') adds.push(ops[j++]);
        const pairs = dels.length === adds.length;
        dels.forEach((d, k) => { const t = pairs ? markPair(a[d.a], b[adds[k].b])[0] : esc(a[d.a]); html += `<div class="ln del"><span class="no">${d.a + 1}</span><span class="sign">-</span><span>${t || ' '}</span></div>`; });
        adds.forEach((d, k) => { const t = pairs ? markPair(a[dels[k].a], b[d.b])[1] : esc(b[d.b]); html += `<div class="ln add"><span class="no">${d.b + 1}</span><span class="sign">+</span><span>${t || ' '}</span></div>`; });
        last = j - 1; i = j - 1; continue;
      }
      if (o.t === '+') html += `<div class="ln add"><span class="no">${o.b + 1}</span><span class="sign">+</span><span>${esc(b[o.b]) || ' '}</span></div>`;
      else html += `<div class="ln"><span class="no">${o.a + 1}</span><span class="sign"></span><span>${esc(a[o.a]) || ' '}</span></div>`;
      last = i;
    }
    return html + '</div>';
  }

  function ChangeReview() {
    const keys = Object.keys(S.pending);
    const files = [...new Set(keys.map((k) => S.M.lits[k].file))];
    const others = new Set();
    for (const k of keys) for (const id of S.M.lits[k].calls) if (id !== S.sel) others.add(id);
    const otherNames = [...others].map((id) => S.M.byId.get(id)).filter(Boolean).map((r) => r.name);
    return `<div class="review"><h3>Review changes</h3>
      <p class="lead">These are the exact lines Save will change, from the real source. ${plural(keys.length, 'change')} in ${plural(files.length, 'file')}.</p>
      ${files.map((f) => Hunks(f, fileText(f, false), fileText(f, true))).join('')}
      ${otherNames.length ? `<p class="also">This text is shared, so the change also reaches ${esc([...new Set(otherNames)].join(', '))}.</p>` : ''}</div>`;
  }

  function CodeView(r) {
    if (!r.call) return '';
    const groups = new Map();
    const add = (file, from, to) => { const g = groups.get(file) || { from: Infinity, to: 0, hl: [] }; g.from = Math.min(g.from, from); g.to = Math.max(g.to, to); g.hl.push([from, to]); groups.set(file, g); };
    add(r.file, r.line, r.call.endLine || r.line);
    for (const { seg } of RC.segmentsOf(r.call)) if (seg.source && seg.source.line) add(seg.source.file, seg.source.line, seg.source.endLine || seg.source.line);
    let html = '<div class="codeview">';
    for (const [file, g] of groups) {
      const lines = fileText(file, false).split('\n');
      const from = Math.max(1, g.from - 3), to = Math.min(lines.length, g.to + 3);
      html += `<div class="code hunk" style="margin-bottom:16px"><div class="file-h"><span class="mono">${esc(file)}</span><span style="color:var(--ink-2);font-weight:500">lines ${from} to ${to}</span></div>`;
      for (let n = from; n <= to; n++) {
        const hl = g.hl.some(([a, b]) => n >= a && n <= b);
        html += `<div class="ln ${hl ? 'hl' : ''}"><span class="no">${n}</span><span class="sign"></span><span>${esc(lines[n - 1]) || ' '}</span></div>`;
      }
      html += '</div>';
    }
    return html + '</div>';
  }

  // ---------- Needs a look: both readings side by side ----------

  function readings(r) {
    const ours = [], claude = [];
    let explained = null;
    for (const part of r.call.prompt.parts) {
      const head = `<span class="ph">${esc(ROLE_WORDS[part.role] || cap(part.role))}</span>`;
      let o = head, c = head;
      for (const seg of part.segments) {
        if (seg.type === 'text') { const t = esc(valueOf(seg)); o += t; c += t; }
        else if (seg.type === 'placeholder') { const t = `<span class="tok" style="cursor:default">${esc(seg.label || RC.friendlyName(seg.expr))}</span>`; o += t; c += t; }
        else {
          const def = (seg.expr.match(/default\s*=\s*["']([^"']*)["']/) || [])[1];
          o += `<span class="diff">[Decided when your app runs]</span>`;
          if (!explained) {
            c += def != null ? `<span class="diff">${esc(def)}</span>` : `<span class="diff fade">(left out)</span>`;
            const fn = plainReason(seg).replace(/^Your code runs (.+?)\(\).*$/, '$1');
            explained = def != null
              ? `Claude read the workspace preferences as the fixed text "${esc(def)}". Recall shows that part as decided when your app runs, because ${esc(fn)}() returns each workspace's saved preferences and uses "${esc(def)}" only when there are none. Recall's reading is the one that matches what your code sends.`
              : `Claude left one part out. Recall shows it as decided when your app runs: ${esc(plainReason(seg))}`;
          } else c += `<span class="fade">[Decided when your app runs]</span>`;
        }
      }
      ours.push(o); claude.push(c);
    }
    return { ours, claude, explained };
  }

  function CompareReadings(r) {
    const { ours, claude, explained } = readings(r);
    return `<div class="compare"><div class="banner look" style="margin:0 0 14px"><div class="grow"><b>Needs a look.</b> Claude read this prompt differently. The difference is marked in both readings.</div></div>
      <p class="why"><b>Why they differ.</b> ${explained || 'Claude read the prompt differently.'}</p>
      <div class="cmp-cols">
        <div class="cmp-col"><h4>What Recall read</h4><div class="body">${ours.join('\n\n')}</div></div>
        <div class="cmp-col"><h4>What Claude read</h4><div class="body">${claude.join('\n\n')}</div></div>
      </div></div>`;
  }

  // ======================================================================
  // Render
  // ======================================================================
  function render() {
    const app = $('#app');
    const r = S.sel && S.M.byId.get(S.sel);
    app.classList.toggle('has-detail', !!r);
    $('#switcher').innerHTML = ProjectSwitcher();
    $('#scanline').innerHTML = ScanLine();
    renderTracker();
    if (r) {
      const prev = $('#dmain');
      const keepScroll = prev && prev.dataset.for === S.sel + S.mode + S.tab ? prev.scrollTop : 0;
      $('#detail').innerHTML = Detail(r);
      const m = $('#dmain');
      m.dataset.for = S.sel + S.mode + S.tab;
      m.scrollTop = keepScroll;
    }
  }

  function renderTracker() {
    const sc = $('#tscroll');
    const top = sc ? sc.scrollTop : 0;
    $('#tracker').innerHTML = Tracker();
    $('#tscroll').scrollTop = top;
  }

  function renderFoot() {
    const r = S.M.byId.get(S.sel);
    const foot = $('#detail .d-foot');
    const html = ActionBar(r);
    if (foot) foot.outerHTML = html; else $('#detail').insertAdjacentHTML('beforeend', html);
  }

  function scrollRowIntoView(id) {
    const el = document.querySelector(`.row[data-id="${CSS.escape(id)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  // ======================================================================
  // Actions
  // ======================================================================
  function open(id) {
    if (!S.M.byId.has(id)) return;
    if (S.sel !== id) { S.mode = 'doc'; S.tab = 'prompt'; }
    S.sel = id; S.cursor = id;
    render();
    scrollRowIntoView(id);
  }
  function close() { S.sel = null; S.mode = 'doc'; render(); }

  let toastTimer = null;
  function toast(html, action) {
    const t = $('#toast');
    t.innerHTML = `<span>${html}</span>${action ? `<button id="toastAct">${esc(action.label)}</button>` : ''}`;
    t.classList.remove('hidden');
    if (action) $('#toastAct').onclick = () => { t.classList.add('hidden'); action.run(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), action ? 8000 : 3500);
  }

  function save() {
    const keys = Object.keys(S.pending);
    if (!keys.length) return;
    const files = [...new Set(keys.map((k) => S.M.lits[k].file))];
    const entry = keys.map((k) => ({ k, prev: S.committed[k], had: k in S.committed, next: S.pending[k] }));
    for (const k of keys) S.committed[k] = S.pending[k];
    S.pending = {};
    S.history.push(entry);
    S.mode = 'doc';
    render();
    toast(`Saved into <span class="mono">${esc(files.join(', '))}</span>`, { label: 'Undo', run: () => undoSave(entry, files) });
  }
  function undoSave(entry, files) {
    for (const e of entry) { if (e.had) S.committed[e.k] = e.prev; else delete S.committed[e.k]; }
    S.history = S.history.filter((h) => h !== entry);
    render();
    toast(`Undone. <span class="mono">${esc(files.join(', '))}</span> is back as it was.`);
  }
  function undoPending() {
    const was = { ...S.pending };
    S.pending = {};
    S.mode = 'doc';
    render();
    toast('Your changes are undone.', { label: 'Bring them back', run: () => { S.pending = was; render(); } });
  }

  function setStatus(id, status) { const r = S.M.byId.get(id); if (r) r.status = status; }

  function checkNow(id) {
    setStatus(id, 'checking');
    render();
    setTimeout(() => { setStatus(id, 'ok'); render(); toast('Double-checked: Claude read this prompt the same way.'); }, 1300);
  }

  function startScan(opts) {
    const total = S.M.project.inventory.files.length;
    S.scan = { files: (opts && opts.files) || 0, total };
    render();
    if (opts && opts.freeze) return;
    const tick = () => {
      if (!S.scan) return;
      S.scan.files = Math.min(total, S.scan.files + 2);
      if (S.scan.files >= total) {
        S.scan = null; render();
        toast(`Scan finished: ${plural(S.M.rows.filter((r) => r.call).length, 'prompt')} in ${plural(S.M.project.inventory.stats.aiFiles, 'file')}.`);
        return;
      }
      render();
      setTimeout(tick, 140);
    };
    setTimeout(tick, 140);
  }

  function moveCursor(d) {
    const rows = visibleRows();
    if (!rows.length) return;
    let i = rows.findIndex((r) => r.id === (S.cursor || S.sel));
    i = i < 0 ? (d > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + d));
    S.cursor = rows[i].id;
    if (S.sel) open(S.cursor); else { renderTracker(); scrollRowIntoView(S.cursor); markCursor(); }
  }
  function markCursor() {
    document.querySelectorAll('.row').forEach((el) => el.classList.toggle('sel', el.dataset.id === S.cursor || el.dataset.id === S.sel));
  }

  // ======================================================================
  // Events
  // ======================================================================
  function bind() {
    document.addEventListener('click', (e) => {
      const t = e.target;
      const pop = $('.pop');
      if (pop && !pop.contains(t) && !t.closest('#switcher')) closePop();
      const proj = t.closest('[data-project]');
      if (proj) { closePop(); switchProject(proj.dataset.project); return; }
      if (t.closest('#switcher')) { S.popOpen ? closePop() : openPop(); return; }
      const chk = t.closest('[data-check]');
      if (chk) { e.stopPropagation(); checkNow(chk.dataset.check); return; }
      const v = t.closest('[data-view]');
      if (v) { S.view = v.dataset.view; renderTracker(); return; }
      const so = t.closest('[data-sort]');
      if (so) { const k = so.dataset.sort; if (S.sort === k) { if (S.dir > 0) S.dir = -1; else { S.sort = null; S.dir = 1; } } else { S.sort = k; S.dir = 1; } renderTracker(); return; }
      const tab = t.closest('[data-tab]');
      if (tab) { S.tab = tab.dataset.tab; S.mode = 'doc'; render(); return; }
      const op = t.closest('[data-open]');
      if (op) { open(op.dataset.open); return; }
      const act = t.closest('[data-act]');
      if (act) { doAct(act.dataset.act); return; }
      const row = t.closest('.row');
      if (row) open(row.dataset.id);
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'groupBy') { S.groupBy = e.target.value; renderTracker(); }
      if (e.target.id === 'provider') { S.provider = e.target.value; renderTracker(); }
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'search') { S.q = t.value.trim(); renderTracker(); return; }
      if (t.dataset && t.dataset.key) {
        const k = t.dataset.key;
        const base = k in S.committed ? S.committed[k] : S.M.lits[k].value;
        const val = t.textContent;
        if (val === base) delete S.pending[k]; else S.pending[k] = val;
        t.classList.toggle('changed', k in S.pending);
        document.querySelectorAll(`[data-key="${CSS.escape(k)}"]`).forEach((o) => { if (o !== t) o.textContent = val; });
        renderFoot();
        renderTracker();
      }
    });
    document.addEventListener('keydown', (e) => {
      const inText = e.target.isContentEditable || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); const s = $('#search'); s.focus(); s.select(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
      if (e.key === 'Escape') {
        hideTip();
        if (S.popOpen) return closePop();
        if (e.target.id === 'search') { if (S.q) { e.target.value = ''; S.q = ''; renderTracker(); } else e.target.blur(); return; }
        if (e.target.isContentEditable) { e.target.blur(); return; }
        if (S.mode !== 'doc') { S.mode = 'doc'; render(); return; }
        if (S.sel) close();
        return;
      }
      if (e.target.id === 'search' && (e.key === 'ArrowDown' || e.key === 'Enter')) {
        e.preventDefault(); e.target.blur();
        const first = visibleRows()[0];
        if (first) { if (e.key === 'Enter') open(first.id); else { S.cursor = first.id; markCursor(); } }
        return;
      }
      if (inText) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveCursor(e.key === 'ArrowDown' ? 1 : -1); }
      if (e.key === 'Enter' && S.cursor) { e.preventDefault(); open(S.cursor); }
    });
    // Tooltips: on hover and on keyboard focus.
    document.addEventListener('mouseover', (e) => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); });
    document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); });
    document.addEventListener('focusout', hideTip);
    $('#rescan').onclick = () => startScan();
    $('#settings').onclick = () => doAct('settings');
  }

  function doAct(a) {
    if (a === 'close') close();
    if (a === 'review') { S.mode = 'review'; render(); }
    if (a === 'back') { S.mode = 'doc'; render(); }
    if (a === 'save') save();
    if (a === 'undo-pending') undoPending();
    if (a === 'compare') { S.mode = 'compare'; render(); }
    if (a === 'settings') toast('Settings are not part of this prototype. In the app, this is where the Claude API key goes.');
    if (a === 'resolve') {
      const id = S.sel;
      setStatus(id, 'ok'); S.mode = 'doc'; render();
      toast('Marked as checked.', { label: 'Undo', run: () => { setStatus(id, 'look'); render(); } });
    }
  }

  function showTip(el) {
    const tip = $('#tip');
    tip.innerHTML = el.dataset.tip;
    tip.classList.remove('hidden');
    const b = el.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = Math.min(window.innerWidth - w - 8, Math.max(8, b.left));
    let y = b.bottom + 8;
    if (y + h > window.innerHeight - 8) y = b.top - h - 8;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function hideTip() { $('#tip').classList.add('hidden'); }

  function openPop() {
    S.popOpen = true;
    const b = $('#switcher').getBoundingClientRect();
    document.body.insertAdjacentHTML('beforeend', `<div class="pop" role="listbox" style="left:${b.left}px;top:${b.bottom + 6}px">${ProjectMenu()}</div>`);
    $('#switcher').setAttribute('aria-expanded', 'true');
  }
  function closePop() { S.popOpen = false; const p = $('.pop'); if (p) p.remove(); $('#switcher').setAttribute('aria-expanded', 'false'); }

  function switchProject(id) {
    loadProject(id);
    S.view = 'all'; S.q = ''; S.provider = ''; $('#search').value = '';
    autoOpenWide();
    render();
  }
  function autoOpenWide() { if (window.innerWidth >= 2000 && !S.sel) { const f = visibleRows()[0]; if (f) { S.sel = f.id; S.cursor = f.id; } } }

  function layoutVars() {
    const w = window.innerWidth;
    const tw = w >= 2000 ? Math.round(w * 0.47) : Math.max(500, Math.round(w * 0.4));
    document.documentElement.style.setProperty('--tracker-w', tw + 'px');
  }

  // ======================================================================
  // Prototype API (used by states.js to stage screenshots)
  // ======================================================================
  const find = (q) => S.M.rows.find((r) => r.id.startsWith(q) || r.name === q);
  window.D3 = {
    state: S,
    project(id) { switchProject(id); },
    open(q) { const r = find(q); if (r) open(r.id); return !!r; },
    edit(q, from, to) {
      const r = find(q); open(r.id);
      for (const { seg } of RC.segmentsOf(r.call)) if (canEdit(seg) && valueOf(seg).includes(from)) { S.pending[segKey(seg)] = valueOf(seg).replace(from, to); break; }
      render();
    },
    review() { S.mode = 'review'; render(); },
    compare() { S.mode = 'compare'; render(); },
    firstRun(files) { S.noKey = true; loadProject(S.projectId); S.view = 'all'; startScan({ files, freeze: true }); },
    scrollDoc(y) { const m = $('#dmain'); if (m) m.scrollTop = y; },
  };

  // Boot
  loadProject(richestProject());
  layoutVars();
  autoOpenWide();
  window.addEventListener('resize', layoutVars);
  bind();
  render();
})();
