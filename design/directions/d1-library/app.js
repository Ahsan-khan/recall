// Recall, direction d1 "Library". Vanilla JS; every screen part is a small function
// that returns HTML for one region, so the winning parts can be ported into the real app.
(function () {
  'use strict';
  const D = window.RC_DATA;
  const RC = window.RC;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const base = (f) => String(f || '').split('/').pop();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const utf8 = (s) => new TextEncoder().encode(s).length;

  // ---------------------------------------------------------------- state
  const S = {
    pid: null, model: null, view: 'home', sel: null,
    edits: {},            // literal key -> { value, orig, file, literal }
    review: false, compare: false, saved: null, query: '',
    closed: { tests: true }, hasKey: true, resolved: {}, checking: {},
    showCode: false, scan: null, menu: null,
  };
  const P = () => D.projects.find((p) => p.id === S.pid);

  // ---------------------------------------------------------------- model: names and groups
  const GENERIC_DIRS = new Set(['src', 'app', 'apps', 'lib', 'features', 'feature', 'services', 'service', 'jobs', 'workflows', 'workflow', 'prompts', 'api', 'server', 'routes', 'core', 'utils', 'packages', 'modules', 'worker', 'web', 'crews', 'agents', 'tasks', 'chains']);
  const GENERIC_FILES = new Set(['flow', 'pipeline', 'index', 'route', 'routes', 'steps', 'main', 'graph', 'crew', 'prompts', 'handler', 'agent', 'agents', 'llm', 'api', 'service', 'app']);
  const GENERIC_NAME = /^(run|routes?|post|get|process|handle|build|configure|main|index|call|invoke)\b/i;
  const isTest = (f) => /(^|\/)(tests?|__tests__|spec)\//.test(f) || /(\.test|\.spec|_test)\.\w+$/.test(f) || /(^|\/)test_[^/]+$/.test(f);
  const human = (s) => cap(String(s).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim());

  function featureOf(file, project) {
    const parts = file.split('/');
    const b = parts.pop().replace(/\.[^.]+$/, '');
    const own = String(project.name || '').toLowerCase();
    const parent = parts[parts.length - 1] || '';
    const okDir = (d) => d && !GENERIC_DIRS.has(d.toLowerCase()) && d.toLowerCase() !== own;
    if (okDir(parent)) return human(parent);
    if (!GENERIC_FILES.has(b.toLowerCase())) return human(b);
    return 'General';
  }

  function textOf(call) {
    return call.prompt.parts.flatMap((p) => p.segments).filter((s) => s.type === 'text').map((s) => s.value).join('');
  }
  function opening(text) {
    return text.split('\n').filter((l) => !/^\s*#/.test(l)).join(' ').replace(/\s+/g, ' ').trim();
  }
  function nameFromText(text) {
    const t = opening(text).split(/(?<=[.!?:])\s/)[0] || '';
    const STOP = '(?=\\s(?:for|at|in|on|of|who|that|used|to|so|before|from|into|when|with|written)\\b|[.,;:]|$)';
    let m = t.match(new RegExp('^You are (?:the|a|an) (.+?)' + STOP, 'i'));
    if (m) return cap(m[1]);
    m = t.match(new RegExp('^You (\\w+) (.+?)' + STOP, 'i'));
    if (m) return cap(m[1] + ' ' + m[2]).split(' ').slice(0, 6).join(' ');
    m = t.match(new RegExp('^([A-Z]\\w+ .+?)' + STOP));
    if (m && m[1].split(' ').length <= 6) return m[1];
    return '';
  }
  function nameOf(call, text) {
    let n = String(call.name || '').replace(/\s+step$/i, '');
    const roleText = (call.prompt.parts.find((p) => p.role === 'role') || { segments: [] }).segments.find((s) => s.type === 'text');
    if (roleText && roleText.value.trim().length < 48) return roleText.value.trim();
    if (call.prompt.parts.length === 1 && call.prompt.parts[0].role === 'tool') return 'Tool result sent back';
    if (GENERIC_NAME.test(n) || /\(\d+\)$/.test(n) || /\sprompt$/i.test(n)) {
      const d = nameFromText(text);
      if (d) return d;
      n = n.replace(/\s*\(\d+\)$/, '').replace(/\sprompt$/i, '');
    }
    return n.replace(/\bsms\b/i, 'SMS').replace(/\bllm\b/i, 'LLM');
  }

  function mkItem(call, extra) {
    const text = textOf(call);
    return Object.assign({
      id: call.id, call, text,
      name: nameOf(call, text),
      preview: opening(text).slice(0, 220),
      chars: text.length,
    }, extra);
  }

  function buildModel(p) {
    const calls = p.inventory.calls;
    const used = new Set();
    const groups = [];
    for (const f of p.flows || []) {
      const g = { id: 'flow:' + f.name, kind: 'flow', name: f.name, desc: f.description, items: [] };
      f.steps.forEach((st, i) => {
        let m = calls.filter((c) => c.file === st.file && c.line === st.line && !used.has(c.id));
        if (!m.length) m = calls.filter((c) => c.file === st.file && !used.has(c.id) && Math.abs(c.line - st.line) <= 3).slice(0, 1);
        m.forEach((c, j) => {
          used.add(c.id);
          g.items.push(mkItem(c, { name: st.name + (j ? ` (version ${j + 1})` : ''), stepNo: i + 1, stepCount: f.steps.length, group: g }));
        });
      });
      groups.push(g);
    }
    const sa = new Map((p.standalone || []).map((s) => [s.file + ':' + s.line, s]));
    const byFeature = new Map();
    const tests = { id: 'tests', kind: 'tests', name: 'In your tests', items: [] };
    for (const c of calls) {
      if (used.has(c.id)) continue;
      if (isTest(c.file)) { tests.items.push(mkItem(c, { group: tests, name: human(String(c.name).replace(/^test\s+/i, '')) })); continue; }
      const s = sa.get(c.file + ':' + c.line);
      const fname = featureOf(c.file, p);
      if (!byFeature.has(fname)) byFeature.set(fname, { id: 'f:' + fname, kind: 'feature', name: fname, items: [] });
      const g = byFeature.get(fname);
      g.items.push(mkItem(c, Object.assign({ group: g }, s ? { name: s.name, desc: s.description } : {})));
    }
    groups.push(...byFeature.values());
    if (tests.items.length) groups.push(tests);
    const items = groups.flatMap((g) => g.items);
    // Simulated check results: one "Needs a look" per project, on a workflow prompt with a part decided at runtime.
    const hasDyn = (it) => it.call.prompt.parts.some((pt) => pt.segments.some((s) => s.type === 'dynamic')) && it.call.prompt.status !== 'unresolved';
    const pick = items.find((it) => it.stepNo && hasDyn(it)) || items.find((it) => it.group.kind !== 'tests' && hasDyn(it)) || items.find((it) => it.group.kind !== 'tests' && it.call.prompt.status === 'complete');
    return { groups, items, mismatchId: pick && pick.id };
  }

  function statusOf(it) {
    if (it.call.prompt.status === 'unresolved') return 'bad';
    if (S.checking[it.id]) return 'busy';
    if (!S.hasKey || S.view === 'scan') return 'none';
    if (it.id === S.model.mismatchId && !S.resolved[it.id]) return 'look';
    return 'ok';
  }
  const STATUS_LABEL = { ok: 'Double-checked', look: 'Needs a look', none: 'Not checked yet', bad: "Couldn't read", busy: 'Checking with Claude…' };
  const STATUS_HELP = {
    ok: 'Claude read this prompt the same way.',
    look: 'Claude read it differently, so compare the two.',
    none: 'Add a Claude API key in Settings to double-check it.',
    bad: 'We found an AI call but couldn’t read its prompt.',
    busy: 'Claude is reading this prompt again.',
  };

  // ---------------------------------------------------------------- wording
  const ROLE = {
    system: ['Instructions', 'Sent first. Tells the model how to behave.'],
    instructions: ['Instructions', 'Sent first. Tells the model how to behave.'],
    developer: ['Extra instructions', 'Rules from your app, sent after the instructions.'],
    user: ['User message', 'What the model is asked to answer.'],
    input: ['User message', 'What the model is asked to answer.'],
    assistant: ['Example answer', 'Placed in the conversation as if the model wrote it.'],
    tool: ['Tool result', 'Data your app hands back to the model.'],
    template: ['Prompt', 'The whole prompt, sent as one text.'],
    prompt: ['Prompt', 'Text sent along with the audio.'],
    role: ['Agent role', 'Who the agent is.'],
    goal: ['Agent goal', 'What the agent is trying to do.'],
    backstory: ['Agent background', 'Context that shapes how the agent works.'],
    description: ['Task', 'What the agent is asked to do.'],
    expected_output: ['Expected result', 'What a finished answer looks like.'],
    '*': ['Conversation so far', 'The chat history your app passes in.'],
  };
  const roleLabel = (r) => ROLE[r] || [human(r), ''];
  function plainReason(seg) {
    const r = seg.reason || '';
    if (r === 'built by a function call') return 'Your code builds this part by calling a function, so its text is only known when the app runs.';
    if (r === 'depends on a condition') return 'Your code picks this part with a condition, so which text is sent is only known when the app runs.';
    if (r === 'picked with a key computed at runtime') return 'Your code looks this text up with a key it works out while running, so it can’t be shown here.';
    return cap(r) + (/[.]$/.test(r) ? '' : '.');
  }
  // A plain name for a code expression: the last function it calls, else its last word.
  function exprName(expr) {
    const calls = [...String(expr).matchAll(/([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]).filter((n) => !/^(str|String|JSON|stringify|format|join|get)$/.test(n));
    return RC.friendlyName(calls.length ? calls[calls.length - 1] : expr);
  }
  const tokName = (seg) => (seg.label ? RC.friendlyName(seg.label) : exprName(seg.expr)) || seg.expr;
  const tokTip = (seg) => `<b>Filled in by your code</b> each time it runs.<br>Comes from <code>${esc(seg.expr)}</code> in ${esc(base(seg.source.file))}, line ${seg.source.line}.`;
  const sharedTip = (seg) => `<b>Also used in ${plural(seg.sharedBy.length, 'other prompt')}.</b> Changing it changes them too.`;
  const keyOf = (seg) => seg.source.file + ':' + seg.source.literal.contentStart;

  function agoText(iso) {
    const d = new Date(iso);
    return 'Scanned today at ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  // ---------------------------------------------------------------- components: bar
  const ICON = {
    chev: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>',
    gear: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="2.6"/><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4"/></svg>',
    check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>',
  };
  function Bar() {
    const p = P();
    const st = S.scan
      ? `<span class="bar-status"><i class="live"></i>Scanning ${esc(base(p.root))}…</span>`
      : S.rescan
        ? `<span class="bar-status"><i class="live"></i>${esc(S.rescan)}</span>`
        : `<span class="bar-status">${esc(agoText(p.inventory.scannedAt))} · ${plural(p.inventory.stats.files, 'file')} read</span>`;
    return `<div class="brand"><span class="mark" aria-hidden="true">{ }</span>Recall</div>
      <button class="switcher" data-act="menu-projects" aria-haspopup="menu" title="${esc(p.root)}"><b>${esc(p.name)}</b>${p.tagline ? `<span>${esc(p.tagline)}</span>` : `<span>${esc(p.root.split('/').slice(-2, -1)[0] || '')}</span>`}${ICON.chev}</button>
      <div class="bar-gap"></div>${st}
      <button class="bar-btn" data-act="rescan"${S.scan ? ' disabled' : ''}>Scan again</button>
      <button class="bar-btn icon-btn" data-act="menu-settings" aria-label="Settings" title="Settings">${ICON.gear}</button>`;
  }
  function ProjectMenu() {
    return D.projects.map((p) => {
      const n = p.inventory.calls.length;
      return `<button class="menu-item${p.id === S.pid ? ' on' : ''}" data-act="pick-project" data-pid="${p.id}"><b>${esc(p.name)}</b><span>${p.tagline ? esc(p.tagline) + ' · ' : ''}${plural(n, 'prompt')} · ${esc(p.root.replace(/^.*\/Desktop\//, 'Desktop/'))}</span></button>`;
    }).join('') + '<div class="menu-sep"></div><button class="menu-item" data-act="toast" data-msg="Pick a code folder to scan. Nothing in it changes until you save."><b>Scan another folder…</b><span>Recall only reads your files.</span></button>';
  }
  function SettingsMenu() {
    return `<div class="menu-row"><div><b>Claude API key</b><p>${S.hasKey ? 'Added. Every prompt is double-checked with Claude after each scan.' : 'Not added. Prompts stay “Not checked yet”.'}</p></div>
      <button class="btn" data-act="toggle-key">${S.hasKey ? 'Remove' : 'Add key'}</button></div>`;
  }

  // ---------------------------------------------------------------- components: list
  function StatusMark(st) {
    if (st === 'ok') return `<span class="st st-ok" aria-label="Double-checked" title="Double-checked">${ICON.check}</span>`;
    if (st === 'look') return '<span class="st st-look"><i></i>Needs a look</span>';
    if (st === 'bad') return '<span class="st st-bad"><i></i>Couldn’t read</span>';
    if (st === 'busy') return '<span class="st st-busy" title="Checking with Claude"><i></i></span>';
    return '<span class="st st-none" title="Not checked yet"><i></i></span>';
  }
  function Row(it, fresh) {
    const lead = it.stepNo ? `<span class="num" aria-label="Step ${it.stepNo}">${it.stepNo}</span>` : '<span class="dot-slot"><span class="bul"></span></span>';
    const prev = it.call.prompt.status === 'unresolved' && !it.preview ? 'We found an AI call here but couldn’t read its prompt.' : (it.preview || ' ');
    return `<button class="row${S.sel === it.id && S.view === 'prompt' ? ' on' : ''}${fresh ? ' new' : ''}" role="option" data-act="open" data-id="${it.id}" aria-selected="${S.sel === it.id}">
      ${lead}<span class="r-main"><span class="r-name">${esc(it.name)}</span><span class="r-prev">${esc(prev)}</span></span><span class="r-stat">${StatusMark(statusOf(it))}</span></button>`;
  }
  function GroupHead(g, count) {
    const steps = g.kind === 'flow' && g.items.length ? g.items[0].stepCount : count;
    const kind = g.kind === 'flow' ? `Workflow · ${plural(steps, 'step')}` : plural(count, 'prompt');
    return `<button class="g-head" data-act="toggle-group" data-gid="${esc(g.id)}" aria-expanded="${!S.closed[g.id]}"><svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg><h3>${esc(g.name)}</h3><span class="g-kind">${kind}</span></button>`;
  }
  function matches(it, q) {
    if (!q) return true;
    q = q.toLowerCase();
    return it.name.toLowerCase().includes(q) || it.text.toLowerCase().includes(q) || it.group.name.toLowerCase().includes(q) || it.call.file.toLowerCase().includes(q);
  }
  function visibleItems() {
    return S.model.groups.flatMap((g) => (S.closed[g.id] && !S.query ? [] : g.items.filter((it) => matches(it, S.query))));
  }
  function ListBody() {
    if (S.view === 'scan') {
      const found = S.model.items.filter((it) => it.group.kind !== 'tests').slice(0, S.scan.found);
      return `<div class="g"><div class="g-head"><h3>Found so far</h3><span class="g-kind">${plural(found.length, 'prompt')}</span></div><div class="rows">${found.map((it, i) => Row(it, i === found.length - 1)).join('')}</div></div>`;
    }
    const n = S.model.items.length;
    let html = `<button class="home-link${S.view === 'home' ? ' on' : ''}" data-act="home">Overview<span class="n">${plural(n, 'prompt')}</span></button>`;
    let any = false;
    for (const g of S.model.groups) {
      const its = g.items.filter((it) => matches(it, S.query));
      if (!its.length) continue;
      any = true;
      const closed = S.closed[g.id] && !S.query;
      html += `<div class="g${closed ? ' closed' : ''}">${GroupHead(g, g.kind === 'flow' && !S.query ? its.length : its.length)}<div class="rows">${its.map((it) => Row(it)).join('')}</div></div>`;
    }
    if (!any) html += `<p class="list-empty">No prompts match “${esc(S.query)}”.</p>`;
    return html;
  }

  // ---------------------------------------------------------------- components: prompt document
  function Seg(seg, partial) {
    if (seg.type === 'placeholder') return `<span class="tok" tabindex="0" data-tip="${esc(tokTip(seg))}">${esc(tokName(seg))}</span>`;
    if (seg.type === 'dynamic') return Dyn(seg);
    const shared = seg.sharedBy && seg.sharedBy.length;
    if (shared && partial) return Seg(Object.assign({}, seg, { sharedBy: null }), false).replace('class="t', `data-tip="${esc(sharedTip(seg))}" class="t shared mark`);
    if (seg.editable && seg.source && seg.source.literal) {
      const k = keyOf(seg);
      const e = S.edits[k];
      return `<span class="t${shared ? ' shared' : ''}${e ? ' edited' : ''}" contenteditable="plaintext-only" spellcheck="false" data-k="${esc(k)}"${shared ? ` data-tip="${esc(sharedTip(seg))}"` : ''}>${esc(e ? e.value : seg.value)}</span>`;
    }
    return `<span class="t ro" data-tip="${esc('<b>Can’t be edited here:</b> ' + esc(seg.readonlyReason || 'this text is not written as one piece in your code') + '.')}">${esc(seg.value)}</span>`;
  }
  function Dyn(seg, cls) {
    return `<span class="dyn${cls ? ' ' + cls : ''}" contenteditable="false"><b>Decided when your app runs</b><span>${esc(plainReason(seg))}</span><br><code>${esc(seg.expr)}</code></span>`;
  }
  function Part(part, i) {
    const [label, sub] = roleLabel(part.role);
    // Shared text: a chip on the section when most of it is shared, an underline when only a piece is.
    const texts = part.segments.filter((s) => s.type === 'text');
    const sharedSegs = texts.filter((s) => s.sharedBy && s.sharedBy.length);
    const sharedChars = sharedSegs.reduce((a, s) => a + s.value.length, 0);
    const allChars = texts.reduce((a, s) => a + s.value.length, 0) || 1;
    const mostly = sharedChars / allChars > 0.5;
    const n = Math.max(0, ...sharedSegs.map((s) => s.sharedBy.length));
    const chip = mostly ? `<span class="chip" tabindex="0" data-tip="${esc(sharedTip(sharedSegs[0]))}">Also used in ${plural(n, 'other prompt')}</span>` : '';
    return `<section class="part"><header class="part-h"><span class="part-n">${i + 1}</span><h2>${esc(label)}</h2><span class="part-sub">${esc(sub)}</span>${chip}</header>
      <div class="prose">${part.segments.map((s) => Seg(s, !mostly)).join('')}</div></section>`;
  }
  function Kicker(it) {
    if (it.stepNo) return `<div class="kicker"><b>${esc(it.group.name)}</b><span>Step ${it.stepNo} of ${it.stepCount}</span></div>`;
    return `<div class="kicker"><b>${esc(it.group.name)}</b></div>`;
  }
  function Badge(st) { return `<span class="badge ${st}"><i></i>${STATUS_LABEL[st]}</span>`; }
  function unreadReason(it) {
    const dir = it.call.file.replace(/[^/]+$/, '');
    const issue = P().inventory.issues.find((x) => x.file.startsWith(dir));
    if (issue) return cap(issue.message.replace(/;.*$/, '')) + '. Recall can’t read those yet.';
    return 'The prompt is put together somewhere Recall can’t follow yet, such as a setting loaded from another file.';
  }
  function PromptDoc(it) {
    const st = statusOf(it);
    const parts = it.call.prompt.parts;
    let body = '';
    if (st === 'look') {
      body += `<div class="callout"><h3>Claude read this prompt differently</h3><p>Recall and Claude each read your code. They differ on one part of this prompt. Compare the two readings before you rely on it.</p>
        <div class="btns"><button class="btn primary" data-act="compare">Compare the two readings</button></div></div>`;
    }
    if (!parts.length) {
      body += `<div class="callout bad"><h3>Couldn’t read this prompt</h3><p>We found an AI call here (${esc(it.call.api.label)}) but couldn’t read its prompt. ${esc(unreadReason(it))}</p>
        <div class="btns"><button class="btn" data-act="open-file">Open the actual file</button></div></div>`;
    }
    body += parts.map(Part).join('');
    const hint = parts.some((pt) => pt.segments.some((s) => s.editable))
      ? '<span class="hint">Click any text to edit it. Nothing in your project changes until you save.</span>' : '';
    return `<div class="measure">${Kicker(it)}<h1>${esc(it.name)}</h1>${it.desc ? `<p class="purpose">${esc(it.desc)}</p>` : ''}
      <div class="doc-meta">${Badge(st)}${hint}</div>${body}</div>`;
  }

  // Simulated second reading: Claude reads the first part decided at runtime as a value filled in by code.
  function CompareDoc(it) {
    const parts = it.call.prompt.parts;
    let target = null;
    parts.forEach((pt, pi) => pt.segments.forEach((s, si) => { if (!target && s.type === 'dynamic') target = { pi, si, seg: s }; }));
    const col = (who) => {
      const ours = who === 'ours';
      return parts.map((pt, pi) => {
        const [label] = roleLabel(pt.role);
        const text = pt.segments.map((s) => (s.type === 'text' ? s.value : '')).join('');
        if (!target || pi !== target.pi) {
          return `<div class="cmp-part"><h4>${pi + 1}. ${esc(label)} <span>Same in both</span></h4><div class="cmp-text cmp-fade">${esc(opening(text).slice(0, 150))}…</div></div>`;
        }
        const segs = pt.segments.map((s, si) => {
          if (si === target.si) {
            return ours ? Dyn(s, 'diff')
              : `<span class="dyn diff" contenteditable="false"><b>Filled in by your code</b><span>Claude read this as one value your code inserts each time: <span class="tok diff">${esc(exprName(s.expr) || 'value')}</span>, the text returned by <code>${esc(s.expr)}</code>.</span></span>`;
          }
          if (Math.abs(si - target.si) > 2) return '';
          if (s.type === 'text') { const v = s.value; return esc(si < target.si ? '…' + v.slice(-160) : v.slice(0, 160) + (v.length > 160 ? '…' : '')); }
          if (s.type === 'placeholder') return `<span class="tok">${esc(tokName(s))}</span>`;
          return Dyn(s);
        }).join('');
        return `<div class="cmp-part"><h4>${pi + 1}. ${esc(label)} <span>One difference</span></h4><div class="cmp-text">${segs}</div></div>`;
      }).join('');
    };
    const reason = target ? plainReason(target.seg).replace(/\.$/, '') : '';
    return `<div class="measure">${Kicker(it)}<h1>${esc(it.name)}</h1>
      <div class="doc-meta">${Badge('look')}<span class="hint">Recall says one part is decided when your app runs. Claude read it as a value your code fills in.</span></div>
      <div class="cmp">
        <div class="cmp-col"><header><h3>What Recall read</h3><p>The real prompt, as shown on the prompt page.</p></header><div class="cmp-body">${col('ours')}</div></div>
        <div class="cmp-col"><header><h3>What Claude read</h3><p>Claude read the same code on its own.</p></header><div class="cmp-body">${col('claude')}</div></div>
      </div>
      <div class="callout info" style="margin-top:16px"><h3>Which one matches your code?</h3><p>${esc(reason)}. If that is right, mark it as checked. If not, open the actual file at line ${target ? target.seg.source.line : it.call.line}.</p>
        <div class="btns"><button class="btn primary" data-act="resolve">Mark as checked</button><button class="btn" data-act="open-file">Open the actual file</button><button class="btn quiet" data-act="close-compare">Back to the prompt <kbd>Esc</kbd></button></div></div></div>`;
  }

  // ---------------------------------------------------------------- components: home
  function HomeDoc() {
    const p = P();
    const its = S.model.items;
    const count = (st) => its.filter((it) => statusOf(it) === st).length;
    const look = its.find((it) => statusOf(it) === 'look');
    const sum = [['ok', 'var(--accent)'], ['look', 'var(--amber)'], ['none', 'transparent'], ['bad', 'var(--red)']]
      .filter(([st]) => count(st))
      .map(([st, c]) => `<li><i style="background:${c}${st === 'none' ? ';border:2px solid var(--grey-dot)' : ''}"></i><b>${count(st)}</b> ${STATUS_LABEL[st]}</li>`).join('');
    const cards = S.model.groups.filter((g) => g.kind !== 'tests').map((g) => `<div class="card"><h3>${esc(g.name)}<span>${g.kind === 'flow' ? 'Workflow · ' + plural(g.items[0] ? g.items[0].stepCount : 0, 'step') : plural(g.items.length, 'prompt')}</span></h3>
      ${g.desc ? `<p>${esc(g.desc)}</p>` : ''}
      <${g.kind === 'flow' ? 'ol' : 'ul'}>${g.items.map((it) => `<li><button data-act="open" data-id="${it.id}">${it.stepNo ? `<span class="sn">${it.stepNo}</span>` : '<span class="bul"></span>'}<span class="nm">${esc(it.name)}</span>${StatusMark(statusOf(it))}</button></li>`).join('')}</${g.kind === 'flow' ? 'ol' : 'ul'}></div>`).join('');
    const bad = its.filter((it) => statusOf(it) === 'bad');
    const issues = bad.map((it) => `<li><span class="st st-bad"><i></i>Couldn’t read</span><b><button class="btn quiet" style="padding:0;height:auto" data-act="open" data-id="${it.id}">${esc(it.name)}</button></b><span class="why">${esc(unreadReason(it))}</span><span class="where">${esc(it.call.file)}, line ${it.call.line}</span></li>`)
      .concat(p.inventory.issues.map((x) => `<li><span class="st st-bad"><i></i>Couldn’t read</span><b>${esc(base(x.file))}</b><span class="why">${esc(cap(x.message))}</span><span class="where">${esc(x.file)}, line ${x.line}</span></li>`)).join('');
    const flows = S.model.groups.filter((g) => g.kind === 'flow').length;
    const lead = `${plural(its.length, 'prompt')} in ${plural(p.inventory.stats.aiFiles, 'file')}${flows ? `, ${flows === 1 ? 'one of them a workflow' : `in ${flows} workflows and ${S.model.groups.length - flows - (S.model.groups.some((g) => g.kind === 'tests') ? 1 : 0)} features`}` : ''}.`;
    return `<div class="measure" style="max-width:none">
      <div class="kicker"><b>Overview</b></div>
      <h1>${esc(p.name)}</h1><p class="purpose">${esc(p.tagline ? p.tagline + ' ' : '')}Recall found ${esc(lead)}</p>
      <ul class="home-sum">${sum}</ul>
      <div class="home-act">${look ? `<button class="btn primary" data-act="open" data-id="${look.id}">Look at “${esc(look.name)}”</button><span class="hint" style="margin-left:12px;color:var(--ink-2)">Claude read it differently.</span>`
        : S.hasKey ? '<span class="hint" style="color:var(--ink-2)">Every prompt Recall could read is double-checked.</span>'
          : '<button class="btn primary" data-act="menu-settings">Add a Claude API key</button><span class="hint" style="margin-left:12px;color:var(--ink-2)">Then every prompt is double-checked.</span>'}</div>
      <div class="home-cols"><div><h2 class="h2">${flows ? 'Workflows and features' : 'Features'}</h2><div class="cards">${cards}</div></div>
      ${issues ? `<div><h2 class="h2">Couldn’t read</h2><ul class="issues">${issues}</ul></div>` : ''}</div></div>`;
  }
  function HomeCtx() {
    const p = P();
    const st = p.inventory.stats;
    const models = [...new Set(p.inventory.calls.map((c) => c.model && c.model.value).filter(Boolean))];
    const apis = [...new Set(p.inventory.calls.map((c) => c.api.label.split(' ')[0]))];
    return `<div class="ctx-sec"><h3>About this scan</h3><dl class="facts">
        <dt>Folder</dt><dd>${esc(p.root)}</dd>
        <dt>When</dt><dd>${esc(agoText(p.inventory.scannedAt).replace('Scanned ', ''))}, took ${(p.inventory.durationMs / 1000).toFixed(1)} s</dd>
        <dt>Files</dt><dd>${st.files} read, ${st.aiFiles} with prompts</dd>
        <dt>Sends to</dt><dd>${esc(apis.join(', '))}</dd>
        ${models.length ? `<dt>Models</dt><dd>${esc(models.join(', '))}</dd>` : ''}
        <dt>Claude check</dt><dd>${S.hasKey ? 'On, after every scan' : 'Off: add a key in Settings'}</dd></dl></div>
      <div class="ctx-sec"><h3>How editing works</h3><p class="note">Open a prompt and click its text to change it. Values your code fills in and parts decided when your app runs stay as they are.</p>
        <p class="note">Nothing in your project changes until you save. Save writes the new text into the actual file, and Undo puts it back.</p></div>
      <div class="ctx-sec"><h3>Keys</h3><dl class="facts keys"><dt><kbd>Ctrl K</kbd></dt><dd>Search prompts</dd><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Move through the list</dd><dt><kbd>Enter</kbd></dt><dd>Start editing the open prompt</dd><dt><kbd>Ctrl S</kbd></dt><dd>Save to code</dd><dt><kbd>Esc</kbd></dt><dd>Close or go back</dd></dl></div>`;
  }

  // ---------------------------------------------------------------- components: scanning
  function ScanDoc() {
    const sc = S.scan;
    const pct = Math.round((sc.read / sc.total) * 100);
    return `<div class="scan-card"><div class="kicker"><b>First scan</b><span>${esc(P().root)}</span></div><h1>Finding the prompts in ${esc(base(P().root))}</h1>
      <div class="prog" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div style="width:${pct}%"></div></div>
      <div class="prog-text">Reading ${sc.read} of ${sc.total} files…</div>
      <div class="prog-sub">Found ${plural(sc.found, 'prompt')} so far. They appear in the list as they are found.</div>
      <div class="callout info" style="margin-top:28px"><h3>Nothing in your project changes</h3><p>Recall only reads your files. You can open a prompt as soon as it shows up in the list.</p></div></div>`;
  }
  function ScanCtx() {
    return `<div class="ctx-sec"><h3>What happens now</h3><ol class="steps">
      <li class="now"><span class="sn">1</span><div><b>Read your files</b><p>Looking for every place your code calls an AI model.</p></div></li>
      <li><span class="sn">2</span><div><b>Put each prompt together</b><p>The text exactly as your code sends it, in order.</p></div></li>
      <li><span class="sn">3</span><div><b>Double-check with Claude</b><p>${S.hasKey ? 'Claude reads each prompt on its own, to catch anything we read wrong.' : 'Skipped for now. Add a Claude API key in Settings, and prompts stay “Not checked yet” until then.'}</p></div></li></ol></div>`;
  }

  // ---------------------------------------------------------------- components: context + code
  function PromptCtx(it) {
    const c = it.call;
    const segs = RC.segmentsOf(c).map((x) => x.seg);
    const toks = segs.filter((s) => s.type === 'placeholder');
    const uniq = [...new Map(toks.map((t) => [t.expr, t])).values()];
    const dyn = segs.filter((s) => s.type === 'dynamic');
    const shared = segs.filter((s) => s.sharedBy && s.sharedBy.length);
    const via = (c.via || []).map((v) => `<code>${esc(v.function)}()</code> in ${esc(base(v.file))}, line ${v.line}`).join(', then ');
    const textFile = (segs.find((s) => s.type === 'text') || { source: { file: c.file } }).source.file;
    let html = Object.keys(S.edits).length ? ChangeCard() : '';
    html += `<div class="ctx-sec"><h3>Where it lives</h3><dl class="facts">
      <dt>File</dt><dd>${esc(c.file)}, line ${c.line}</dd>
      ${textFile !== c.file ? `<dt>Text in</dt><dd>${esc(textFile)}</dd>` : ''}
      <dt>Function</dt><dd><code>${esc(c.enclosing.qualname === '<module>' ? 'top of the file' : c.enclosing.qualname)}</code></dd>
      <dt>Model</dt><dd>${c.model && c.model.value ? `<code>${esc(c.model.value)}</code>` : 'Chosen elsewhere in your code'}</dd>
      <dt>Sent with</dt><dd>${esc(c.api.label)}</dd>
      ${via ? `<dt>Goes through</dt><dd>${via}</dd>` : ''}
      <dt>Size</dt><dd>About ${RC.tokens(c).toLocaleString('en')} tokens</dd></dl>
      <div class="btns" style="margin-top:12px"><button class="btn" data-act="open-file">Open the actual file</button><button class="btn quiet code-ondemand" data-act="show-code">${S.showCode ? 'Hide the code' : 'Show the code'}</button></div>
      ${S.showCode ? `<div class="code-ondemand" style="margin-top:12px">${CodeExcerpt(it, 14)}</div>` : ''}</div>`;
    html += `<div class="ctx-sec"><h3>Check</h3><p class="note">${Badge(statusOf(it))}</p><p class="note">${esc(STATUS_HELP[statusOf(it)])}</p></div>`;
    if (uniq.length) html += `<div class="ctx-sec"><h3>Filled in by your code<span class="sub">${uniq.length}</span></h3><ul class="tok-list">${uniq.map((t) => `<li><span class="tok" tabindex="0" data-tip="${esc(tokTip(t))}">${esc(tokName(t))}</span><code>${esc(t.expr)} · line ${t.source.line}</code></li>`).join('')}</ul></div>`;
    if (dyn.length) html += `<div class="ctx-sec"><h3>Decided when your app runs<span class="sub">${dyn.length}</span></h3>${dyn.map((d) => `<p class="note">${esc(plainReason(d))} <code>${esc(d.expr)}</code></p>`).join('')}</div>`;
    if (shared.length) html += `<div class="ctx-sec"><h3>Shared text</h3><p class="note">Some of this text is also used in ${plural(Math.max(...shared.map((s) => s.sharedBy.length)), 'other prompt')}. Changing it changes them too.</p></div>`;
    return html;
  }

  function lineDiff(a, b) {
    const A = a.split('\n');
    const B = b.split('\n');
    let p = 0;
    while (p < A.length && p < B.length && A[p] === B[p]) p++;
    let s = 0;
    while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
    return { start: p + 1, del: A.slice(p, A.length - s), add: B.slice(p, B.length - s), before: A[p - 1], after: A[A.length - s] };
  }
  // Lines as HTML with the changed characters (between a and b in the joined text) marked.
  function markLines(lines, a, b) {
    let off = 0;
    return lines.map((l) => {
      const s = Math.max(a, off) - off;
      const e = Math.min(b, off + l.length) - off;
      off += l.length + 1;
      if (e <= s) return esc(l);
      return esc(l.slice(0, s)) + '<mark>' + esc(l.slice(s, e)) + '</mark>' + esc(l.slice(e));
    });
  }
  function ln(n, sign, html, cls) { return `<div class="ln ${cls}"><span class="n">${n}</span><span class="s">${sign}</span><span class="c">${html || ' '}</span></div>`; }
  function Hunk(text, after) {
    const d = lineDiff(text, after);
    const R = d.del.join('\n');
    const A = d.add.join('\n');
    let cp = 0;
    while (cp < R.length && cp < A.length && R[cp] === A[cp]) cp++;
    let cs = 0;
    while (cs < R.length - cp && cs < A.length - cp && R[R.length - 1 - cs] === A[A.length - 1 - cs]) cs++;
    const dl = markLines(d.del, cp, R.length - cs);
    const al = markLines(d.add, cp, A.length - cs);
    let h = '';
    if (d.before !== undefined) h += ln(d.start - 1, '', esc(d.before), 'ctxl');
    dl.forEach((x, i) => { h += ln(d.start + i, '−', x, 'del'); });
    al.forEach((x, i) => { h += ln(d.start + i, '+', x, 'add'); });
    if (d.after !== undefined) h += ln(d.start + d.del.length, '', esc(d.after), 'ctxl');
    return `<div class="hunk">${h}</div>`;
  }
  function editsByFile() {
    const m = new Map();
    for (const e of Object.values(S.edits)) { if (!m.has(e.file)) m.set(e.file, []); m.get(e.file).push(e); }
    return m;
  }
  function applyEdits(text, list) {
    return list.slice().sort((a, b) => b.literal.contentStart - a.literal.contentStart).reduce((t, e) => RC.spliceLiteral(t, e.literal, e.value).after, text);
  }
  function Diffs() {
    const p = P();
    let html = '';
    for (const [file, list] of editsByFile()) {
      const text = p.sources[file];
      const hunks = list.slice().sort((a, b) => a.literal.contentStart - b.literal.contentStart).map((e) => Hunk(text, RC.spliceLiteral(text, e.literal, e.value).after)).join('');
      html += `<div class="code" style="margin-top:12px"><div class="code-h"><code>${esc(file)}</code><span class="tag">${plural(list.length, 'change')}</span></div><div class="code-scroll" style="max-height:${S.review ? 'none' : '220px'}">${hunks}</div></div>`;
    }
    return html;
  }
  function ChangeCard() {
    const n = Object.keys(S.edits).length;
    const files = [...editsByFile().keys()];
    if (S.review) {
      return `<div class="ctx-sec ctx-review"><h2>Review changes</h2><p class="lead">Exactly what Save writes into ${esc(files.map(base).join(', '))}. The lines marked − are replaced by the lines marked +.</p>${Diffs()}
        <p class="note" style="margin-top:14px">Nothing in your project changes until you save.</p>
        <div class="btns" style="margin-top:12px"><button class="btn primary" data-act="save">Save to code <kbd>Ctrl S</kbd></button><button class="btn quiet" data-act="close-review">Back to editing</button></div></div>`;
    }
    return `<div class="ctx-sec"><h3>Your change in the code<span class="sub">${plural(n, 'change')}</span></h3>${Diffs()}</div>`;
  }
  function codeRange(it) {
    const segs = RC.segmentsOf(it.call).map((x) => x.seg).filter((s) => s.source);
    const file = (segs.find((s) => s.type === 'text') || { source: { file: it.call.file } }).source.file;
    const inFile = segs.filter((s) => s.source.file === file);
    let from = Math.min(...inFile.map((s) => s.source.line), file === it.call.file ? it.call.line : Infinity);
    let to = Math.max(...inFile.map((s) => s.source.endLine || s.source.line), file === it.call.file ? it.call.endLine : 0);
    if (!isFinite(from)) { from = it.call.line; to = it.call.endLine || it.call.line; }
    const hl = new Set(inFile.flatMap((s) => { const r = []; for (let l = s.source.line; l <= (s.source.endLine || s.source.line); l++) r.push(l); return r; }));
    return { file, from: Math.max(1, from - 3), to: to + 3, hl };
  }
  function CodeExcerpt(it, maxLines) {
    const p = P();
    const r = codeRange(it);
    const list = editsByFile().get(r.file) || [];
    const text = list.length ? applyEdits(p.sources[r.file], list) : p.sources[r.file] || '';
    const lines = text.split('\n');
    let changed = new Set();
    let shift = 0;
    if (list.length) {
      const d = lineDiff(p.sources[r.file], text);
      for (let i = 0; i < d.add.length; i++) changed.add(d.start + i);
      shift = d.add.length - d.del.length;
    }
    const to = Math.min(lines.length, r.to + shift, maxLines ? r.from + maxLines - 1 : Infinity);
    let h = '';
    for (let n = r.from; n <= to; n++) h += ln(n, changed.has(n) ? '+' : '', esc(lines[n - 1]), changed.has(n) ? 'add' : r.hl.has(n) ? 'hl' : '');
    const tag = list.length ? 'With your change, not saved yet' : (S.saved && S.saved.files.includes(r.file) ? 'Saved' : `Lines ${r.from}–${to}`);
    return `<div class="code"><div class="code-h"><span>The actual file</span><code>${esc(r.file)}</code><span class="tag">${tag}</span></div><div class="code-scroll">${h}</div></div>`;
  }

  // ---------------------------------------------------------------- edit bar (messages surface)
  function EditBar() {
    const n = Object.keys(S.edits).length;
    if (n && S.review) return `<div class="msg"><b>Reviewing ${plural(n, 'change')}.</b> <span>Check the code on the right, then save.</span></div><button class="btn quiet" data-act="undo">Undo</button>`;
    if (n) {
      const sharedN = Object.values(S.edits).reduce((a, e) => Math.max(a, (e.seg.sharedBy || []).length), 0);
      return `<div class="msg"><b>Unsaved changes</b> <span>in ${plural(n, 'place')}.${sharedN ? ` This text is also used in ${plural(sharedN, 'other prompt')}.` : ''} Nothing in your project changes until you save.</span></div>
        <button class="btn quiet" data-act="undo">Undo</button><button class="btn primary" data-act="review">Review changes</button>`;
    }
    if (S.saved) {
      const busy = Object.keys(S.checking).length;
      return `<div class="msg"><b>Saved into <code>${esc(S.saved.files.join(', '))}</code>.</b> <span>${busy ? 'Double-checking it with Claude…' : S.hasKey ? 'Double-checked.' : 'Not checked yet.'}</span></div><button class="btn" data-act="undo-save">Undo</button>`;
    }
    return '';
  }

  // ---------------------------------------------------------------- render
  const current = () => S.model.items.find((it) => it.id === S.sel);
  function render() {
    const app = $('#app');
    app.className = 'app ' + [S.view, S.review && 'review', S.compare && 'compare'].filter(Boolean).join(' ');
    $('#bar').innerHTML = Bar();
    renderList();
    const it = current();
    $('#docBody').innerHTML = S.view === 'scan' ? ScanDoc() : S.view === 'home' || !it ? HomeDoc() : S.compare ? CompareDoc(it) : PromptDoc(it);
    renderSide();
  }
  function renderList() {
    $('#listBody').innerHTML = ListBody();
    const on = $('#listBody .row.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function renderSide() {
    const it = current();
    $('#ctx').innerHTML = S.view === 'scan' ? ScanCtx() : S.view === 'home' || !it ? HomeCtx() : PromptCtx(it);
    $('#file').innerHTML = S.view === 'prompt' && it ? CodeExcerpt(it) : '';
    const bar = $('#editbar');
    const html = S.view === 'prompt' ? EditBar() : '';
    bar.hidden = !html;
    bar.innerHTML = html;
  }

  // ---------------------------------------------------------------- actions
  function setProject(pid) {
    S.pid = pid; S.model = buildModel(P()); S.view = 'home'; S.sel = null;
    S.edits = {}; S.review = false; S.compare = false; S.saved = null; S.query = ''; $('#q').value = '';
    S.closed = { tests: true }; S.resolved = {}; S.checking = {};
    render();
  }
  function open(id) {
    if (!S.model.items.some((it) => it.id === id)) return;
    if (S.sel !== id) { S.edits = {}; S.review = false; S.saved = null; }
    S.sel = id; S.view = 'prompt'; S.compare = false;
    render();
    $('#docBody').scrollTop = 0;
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function save() {
    const p = P();
    const byFile = editsByFile();
    if (!byFile.size) return;
    const snapshot = { sources: {}, calls: JSON.stringify(p.inventory.calls) };
    const files = [...byFile.keys()];
    const affected = new Set();
    for (const [file, list] of byFile) {
      snapshot.sources[file] = p.sources[file];
      p.sources[file] = applyEdits(p.sources[file], list);
      // Keep every segment of the project in step with the new file text (offsets are UTF-8 bytes).
      for (const e of list.slice().sort((a, b) => b.literal.contentStart - a.literal.contentStart)) {
        const oldEnd = e.literal.contentEnd;
        const enc = RC.encodeForPreview(e.value, e.literal);
        const delta = utf8(enc) - (oldEnd - e.literal.contentStart);
        const nl = (enc.match(/\n/g) || []).length - (RC.encodeForPreview(e.orig, e.literal).match(/\n/g) || []).length;
        for (const c of p.inventory.calls) for (const { seg } of RC.segmentsOf(c)) {
          const src = seg.source;
          if (!src || src.file !== file) continue;
          if (src.literal && src.literal.contentStart === e.literal.contentStart) {
            seg.value = e.value; src.literal.contentEnd += delta; src.end += delta; src.endLine += nl; affected.add(c.id);
          } else if (src.start >= oldEnd) {
            src.start += delta; src.end += delta; src.line += nl; src.endLine += nl;
            if (src.literal) { src.literal.contentStart += delta; src.literal.contentEnd += delta; }
          }
        }
      }
    }
    S.saved = { files, snapshot };
    S.edits = {}; S.review = false;
    S.model = buildModel(p);
    if (S.hasKey) {
      affected.forEach((id) => { S.checking[id] = true; });
      setTimeout(() => { S.checking = {}; render(); }, 1600);
    }
    render();
  }
  function undoSave() {
    const p = P();
    if (!S.saved) return;
    Object.assign(p.sources, S.saved.snapshot.sources);
    p.inventory.calls = JSON.parse(S.saved.snapshot.calls);
    const files = S.saved.files;
    S.saved = null; S.checking = {};
    S.model = buildModel(p);
    render();
    toast(`Undone. ${files.join(', ')} is back as it was.`);
  }
  function move(dir) {
    const vis = visibleItems();
    if (!vis.length) return;
    let i = vis.findIndex((it) => it.id === S.sel);
    i = S.view !== 'prompt' || i < 0 ? (dir > 0 ? 0 : vis.length - 1) : Math.min(vis.length - 1, Math.max(0, i + dir));
    open(vis[i].id);
  }
  function showMenu(kind, anchor) {
    closeMenu();
    const m = document.createElement('div');
    m.className = 'menu'; m.id = 'menu'; m.setAttribute('role', 'menu');
    m.innerHTML = kind === 'projects' ? ProjectMenu() : SettingsMenu();
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = r.bottom + 6 + 'px';
    m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 10) + 'px';
    S.menu = kind;
  }
  function closeMenu() { const m = $('#menu'); if (m) m.remove(); S.menu = null; }
  function rescan() {
    const total = P().inventory.stats.files;
    let n = 0;
    const tick = () => {
      n = Math.min(total, n + Math.ceil(total / 6));
      S.rescan = n < total ? `Reading ${n} of ${total} files…` : null;
      $('#bar').innerHTML = Bar();
      if (n < total) setTimeout(tick, 220); else toast(`Scan finished. ${plural(S.model.items.length, 'prompt')}, nothing new.`);
    };
    tick();
  }

  const ACT = {
    open: (el) => open(el.dataset.id),
    home: () => { S.view = 'home'; S.compare = false; render(); },
    'toggle-group': (el) => { S.closed[el.dataset.gid] = !S.closed[el.dataset.gid]; renderList(); },
    'menu-projects': (el) => (S.menu === 'projects' ? closeMenu() : showMenu('projects', el)),
    'menu-settings': () => { const b = $('[data-act="menu-settings"]', $('#bar')); S.menu === 'settings' ? closeMenu() : showMenu('settings', b); },
    'pick-project': (el) => { closeMenu(); setProject(el.dataset.pid); },
    'toggle-key': () => { S.hasKey = !S.hasKey; closeMenu(); render(); toast(S.hasKey ? 'Claude API key added. Double-checking every prompt.' : 'Key removed. Prompts are not checked.'); },
    review: () => { S.review = true; render(); },
    'close-review': () => { S.review = false; render(); },
    save,
    undo: () => { S.edits = {}; S.review = false; render(); toast('Changes undone.'); },
    'undo-save': undoSave,
    compare: () => { S.compare = true; render(); },
    'close-compare': () => { S.compare = false; render(); },
    resolve: () => { S.resolved[S.sel] = true; S.compare = false; render(); toast('Marked as checked.'); },
    'show-code': () => { S.showCode = !S.showCode; renderSide(); },
    'open-file': () => { const it = current(); toast(it ? `Opens ${it.call.file} at line ${it.call.line} in your editor.` : 'Opens the file in your editor.'); },
    rescan,
    toast: (el) => { closeMenu(); toast(el.dataset.msg); },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (S.menu && !e.target.closest('#menu') && !(el && /^menu-/.test(el.dataset.act))) closeMenu();
    if (el && ACT[el.dataset.act]) ACT[el.dataset.act](el, e);
  });
  // Inline editing: keep the edit map in step with each contenteditable span.
  document.addEventListener('input', (e) => {
    const el = e.target.closest && e.target.closest('.t[data-k]');
    if (!el) return;
    const it = current();
    const seg = RC.segmentsOf(it.call).map((x) => x.seg).find((s) => s.source && s.source.literal && keyOf(s) === el.dataset.k);
    const value = el.textContent;
    if (value === seg.value) delete S.edits[el.dataset.k];
    else S.edits[el.dataset.k] = { value, orig: seg.value, seg, file: seg.source.file, literal: seg.source.literal };
    el.classList.toggle('edited', !!S.edits[el.dataset.k]);
    if (S.saved && Object.keys(S.edits).length) S.saved = null;
    renderSide();
  });
  $('#q').addEventListener('input', (e) => { S.query = e.target.value.trim(); renderList(); });

  // Tooltips for tokens, shared text and read-only text, on hover or keyboard focus.
  function showTip(el) {
    const t = $('#tip');
    t.innerHTML = el.dataset.tip; t.hidden = false;
    const r = el.getBoundingClientRect();
    const rects = el.getClientRects();
    const first = rects[0] || r;
    let top = first.bottom + 8;
    if (top + t.offsetHeight > innerHeight - 8) top = first.top - t.offsetHeight - 8;
    t.style.top = top + 'px';
    t.style.left = Math.max(8, Math.min(first.left, innerWidth - t.offsetWidth - 8)) + 'px';
  }
  const hideTip = () => { $('#tip').hidden = true; };
  document.addEventListener('mouseover', (e) => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); });
  document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); });

  document.addEventListener('keydown', (e) => {
    const inEdit = e.target.isContentEditable;
    const inSearch = e.target.id === 'q';
    if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#q').focus(); $('#q').select(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (Object.keys(S.edits).length) save(); return; }
    if (e.key === 'Escape') {
      if (S.menu) return closeMenu();
      if (S.compare) return ACT['close-compare']();
      if (S.review) return ACT['close-review']();
      if (inEdit) return e.target.blur();
      if (inSearch && S.query) { e.target.value = ''; S.query = ''; return renderList(); }
      if (S.view === 'prompt') return ACT.home();
      return;
    }
    if (inEdit) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z' && S.saved) { e.preventDefault(); return undoSave(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === 'Enter' && (inSearch || e.target === document.body || e.target.closest('.row'))) {
      e.preventDefault();
      if (inSearch && S.view !== 'prompt') { const v = visibleItems()[0]; if (v) open(v.id); }
      const t = $('#docBody .t[contenteditable]');
      if (t) t.focus();
    }
  });

  // ---------------------------------------------------------------- test and screenshot hooks
  window.D1 = {
    project: (pid) => setProject(pid),
    open,
    find: (name) => (S.model.items.find((it) => it.name === name) || {}).id,
    longest: () => S.model.items.filter((it) => it.group.kind !== 'tests').reduce((a, b) => (b.chars > a.chars ? b : a)).id,
    mismatch: () => S.model.mismatchId,
    edit(add) {
      const el = $$('#docBody .t[contenteditable]').find((x) => x.textContent.length > 80) || $('#docBody .t[contenteditable]');
      const v = el.textContent;
      const i = v.search(/[.!?](\s|$)/);
      el.textContent = i > 0 ? v.slice(0, i + 1) + add + v.slice(i + 1) : v + add;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    review: () => ACT.review(),
    compare: () => ACT.compare(),
    save,
    firstRun(read, total) {
      S.scan = { read, total, found: 9 };
      S.view = 'scan'; S.sel = null;
      render();
    },
    state: S,
  };

  const richest = D.projects.slice().sort((a, b) => b.inventory.calls.length - a.inventory.calls.length)[0];
  setProject(richest.id);
})();
