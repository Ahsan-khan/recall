// Recall, direction d5 "Workflow map". Vanilla JS, no network.
// Home is a map of workflows (lines of step nodes); a node opens the prompt in a split editor pane.
// Naming, editing, the splice-based diff and save come from d4 (which took them from d1), restyled.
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
  const CHEV = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';

  // ---------------------------------------------------------------- state
  const S = {
    pid: null, model: null, sel: null, cur: null, view: 'map',   // view: map | start | scanning
    pane: 'prompt',                                               // pane: prompt | diff | compare
    edits: {}, saved: null, flash: null, resolved: {}, testsOpen: false,
    theme: 'nord', reveal: Infinity, scan: null, pop: null,
  };
  const P = () => D.projects.find((p) => p.id === S.pid);

  // ---------------------------------------------------------------- model
  const GENERIC_NAME = /^(run|routes?|post|get|process|handle|build|configure|main|index|call|invoke)\b/i;
  const isTest = (f) => /(^|\/)(tests?|__tests__|spec)\//.test(f) || /(\.test|\.spec|_test)\.\w+$/.test(f) || /(^|\/)test_[^/]+$/.test(f);
  const human = (s) => cap(String(s).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim());
  const textOf = (call) => call.prompt.parts.flatMap((p) => p.segments).filter((s) => s.type === 'text').map((s) => s.value).join('');
  const opening = (text) => text.split('\n').filter((l) => !/^\s*#/.test(l)).join(' ').replace(/\s+/g, ' ').trim();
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
  const PROVIDER = { google: 'gemini', 'vercel-ai': 'ai-sdk' };
  const providerOf = (call) => PROVIDER[call.api.provider] || call.api.provider;
  function firstLine(call) {
    const l = opening(textOf(call)).split(/(?<=[.!?])\s/)[0] || '';
    return l.length > 96 ? l.slice(0, 94).replace(/\s\S*$/, '') + '…' : l;
  }
  function mkItem(call, extra) {
    const text = textOf(call);
    return Object.assign({ id: call.id, call, text, name: nameOf(call, text), chars: text.length, provider: providerOf(call) }, extra);
  }

  function buildModel(p) {
    const calls = p.inventory.calls;
    const used = new Set();
    const flows = [];
    for (const f of p.flows || []) {
      const g = { id: 'flow:' + f.name, kind: 'flow', name: f.name, desc: f.description, entry: f.entry, steps: [] };
      f.steps.forEach((st, i) => {
        let m = calls.filter((c) => c.file === st.file && c.line === st.line && !used.has(c.id));
        if (!m.length) m = calls.filter((c) => c.file === st.file && !used.has(c.id) && Math.abs(c.line - st.line) <= 3).slice(0, 1);
        const step = { name: st.name, no: i + 1, group: g, items: [] };
        m.forEach((c, j) => { used.add(c.id); step.items.push(mkItem(c, { name: st.name, version: j, step, group: g })); });
        if (step.items.length) g.steps.push(step);
      });
      g.steps.forEach((s) => { s.count = f.steps.length; });
      flows.push(g);
    }
    const loose = (id, name, kind) => ({ id, kind, name, steps: [] });
    const standalone = loose('standalone', 'Standalone', 'loose');
    const other = loose('other', 'Other prompts', 'loose');
    const tests = loose('tests', 'In tests', 'tests');
    const addLoose = (g, item) => { const step = { name: item.name, group: g, items: [item] }; item.step = step; item.group = g; g.steps.push(step); };
    for (const s of p.standalone || []) {
      const c = calls.find((x) => !used.has(x.id) && x.file === s.file && x.line === s.line)
        || calls.find((x) => !used.has(x.id) && x.file === s.file && Math.abs(x.line - s.line) <= 3);
      if (!c) continue;
      used.add(c.id);
      addLoose(standalone, mkItem(c, { name: s.name, desc: s.description }));
    }
    for (const c of calls) {
      if (used.has(c.id)) continue;
      if (isTest(c.file)) addLoose(tests, mkItem(c, { name: human(String(c.name).replace(/^test\s+/i, '')) }));
      else addLoose(other, mkItem(c));
    }
    const groups = flows.concat([standalone, other, tests].filter((g) => g.steps.length));
    const items = groups.flatMap((g) => g.steps.flatMap((s) => s.items));
    // Simulated check results: one "needs a look" per project, on a prompt with a part decided at runtime.
    const hasDyn = (it) => it.call.prompt.parts.some((pt) => pt.segments.some((s) => s.type === 'dynamic')) && it.call.prompt.status !== 'unresolved';
    const pick = items.find((it) => it.group.kind === 'flow' && hasDyn(it)) || items.find((it) => it.group.kind !== 'tests' && hasDyn(it));
    // Text shared between prompts, for the hover highlight and the gutter marks.
    const shares = {};
    for (const it of items) {
      const set = new Set();
      for (const { seg } of RC.segmentsOf(it.call)) for (const id of seg.sharedBy || []) if (id !== it.id) set.add(id);
      shares[it.id] = set;
    }
    return { groups, flows, items, lookId: pick && pick.id, shares };
  }
  const item = (id) => S.model && S.model.items.find((it) => it.id === id);

  function statusOf(it) {
    if (it.call.prompt.status === 'unresolved') return 'bad';
    if (it.id === S.model.lookId && !S.resolved[it.id]) return 'look';
    if (it.group.kind === 'tests' || (it.call.prompt.status === 'partial' && !S.resolved[it.id])) return 'new';
    return 'ok';
  }
  function stepState(step) {
    const st = step.items.map(statusOf);
    return st.includes('bad') ? 'bad' : st.includes('look') ? 'look' : 'ok';
  }
  const keyOf = (seg) => seg.source.file + ':' + seg.source.literal.contentStart;
  function editedIds() {
    const keys = new Set(Object.keys(S.edits));
    const out = new Set();
    if (!keys.size) return out;
    for (const it of S.model.items) for (const { seg } of RC.segmentsOf(it.call)) if (seg.source && seg.source.literal && keys.has(keyOf(seg))) out.add(it.id);
    return out;
  }

  // ---------------------------------------------------------------- wording
  const ROLE = {
    system: 'System', instructions: 'System', developer: 'Developer',
    user: 'User', input: 'User', template: 'User', prompt: 'User',
    assistant: 'Assistant', tool: 'Tool', '*': 'Conversation',
    role: 'Role', goal: 'Goal', backstory: 'Backstory', description: 'Task', expected_output: 'Expected output',
  };
  const roleLabel = (r) => ROLE[r] || human(r);
  function plainReason(seg) {
    const r = seg.reason || '';
    if (r === 'built by a function call') return 'your code builds this part with a function';
    if (r === 'depends on a condition') return 'your code picks this part with a condition';
    if (r === 'picked with a key computed at runtime') return 'your code looks this text up with a key it works out while running';
    const m = r.match(/^built by the function (\S+) when/);
    if (m) return `your code builds this part with ${m[1]}()`;
    return r;
  }
  function tokText(seg) {
    const e = String(seg.expr || seg.label || 'value').replace(/\s+/g, ' ');
    return e.length <= 30 ? e : RC.friendlyName(seg.label || e).replace(/\s+/g, '_');
  }
  const STATUS = {
    ok: '<span class="status ok"><b aria-hidden="true">✓</b>double-checked</span>',
    new: '<span class="status new">not checked yet</span>',
    bad: '<span class="status bad"><i aria-hidden="true"></i>couldn’t read</span>',
    look: '<span class="status look"><i aria-hidden="true"></i>needs a look<span class="sep">·</span><button class="link" data-act="compare">compare</button></span>',
  };

  // ---------------------------------------------------------------- top bar
  function renderTop() {
    const p = P();
    $('#proj').innerHTML = `<span>${esc(p ? p.name : 'No project')}</span>${CHEV}`;
    $('#scanline').textContent = S.scan || '';
    $('#theme span').textContent = S.theme === 'nord' ? 'Nord' : 'Royal';
  }

  // ---------------------------------------------------------------- the map
  const revealed = (it) => S.model.items.indexOf(it) < S.reveal;
  function Node(step, opts) {
    const items = step.items.filter(revealed);
    if (!items.length) return '';
    const st = stepState(step);
    const ids = items.map((i) => i.id);
    const id = ids.includes(S.sel) ? S.sel : ids[0];
    const sel = ids.includes(S.sel) && S.view === 'map' && !$('#panel').hidden;
    const prov = [...new Set(items.map((i) => i.provider))].join(' + ');
    const note = st === 'look' ? '<span class="nt look">needs a look</span>' : st === 'bad' ? '<span class="nt">couldn’t read</span>' : '';
    const it = items[0];
    const tip = it.call.prompt.parts.length
      ? `<span class="tl">${esc(firstLine(it.call)) || '<em>Starts with a value filled in by your code</em>'}</span><code>${esc(it.call.file)}:${it.call.line}</code>`
      : `<span class="tl"><em>Couldn’t read this prompt</em></span><code>${esc(it.call.file)}:${it.call.line}</code>`;
    return `<button class="node st-${st}${sel ? ' sel' : ''}${items.length > 1 ? ' multi' : ''}${opts && opts.loose ? ' loose' : ''}" data-act="open" data-id="${esc(id)}" data-ids="${esc(ids.join(' '))}" data-tip="${esc(tip)}" aria-label="${esc(step.name)}, ${esc(prov)}${st === 'look' ? ', needs a look' : st === 'bad' ? ', couldn’t read' : ''}">
      <span class="dot" aria-hidden="true"><i class="ed"></i></span>
      <span class="lbl"><span class="nm">${esc(step.name)}</span><span class="pv">${esc(prov)}</span>${note}</span></button>`;
  }
  function Flow(g) {
    const nodes = g.steps.map((s) => Node(s)).filter(Boolean);
    if (!nodes.length) return '';
    const e = g.entry;
    return `<section class="wf" data-gid="${esc(g.id)}">
      <header class="wf-h"><h2>${esc(g.name)}</h2><span class="wf-meta">${plural(g.steps.length, 'step')}${e ? ` · ${esc(e.function)}()` : ''}</span></header>
      <p class="wf-d">${esc(g.desc || '')}</p>
      <div class="track"><svg class="wire" aria-hidden="true"></svg>${nodes.join('')}</div></section>`;
  }
  function Loose(g) {
    const nodes = g.steps.map((s) => Node(s, { loose: true })).filter(Boolean);
    if (!nodes.length) return '';
    if (g.kind === 'tests') {
      return `<section class="lg tests"><button class="lg-h toggle${S.testsOpen ? ' open' : ''}" data-act="tests" aria-expanded="${S.testsOpen}">${CHEV}<h2>In tests</h2><span class="wf-meta">${g.steps.length}</span></button>
        ${S.testsOpen ? `<div class="loose-row">${nodes.join('')}</div>` : ''}</section>`;
    }
    const sub = g.id === 'other' ? 'Found in your code, not part of a workflow' : 'Single prompts that run on their own';
    return `<section class="lg"><header class="lg-h"><h2>${esc(g.name)}</h2><span class="wf-meta">${sub}</span></header><div class="loose-row">${nodes.join('')}</div></section>`;
  }
  function Stats() {
    const its = S.model.items.filter((it) => it.group.kind !== 'tests');
    const prov = new Set(its.map((it) => it.provider));
    const look = S.model.items.filter((it) => statusOf(it) === 'look').length;
    const bad = S.model.items.filter((it) => statusOf(it) === 'bad').length;
    return `<footer class="stats"><span>${plural(S.model.items.length, 'prompt')} · ${plural(S.model.flows.length, 'workflow')} · ${plural(prov.size, 'provider')}<span class="sx">${look ? ` · <i class="sd look"></i>${look} needs a look` : ''}${bad ? ` · <i class="sd bad"></i>${bad} couldn’t read` : ''}</span></span>
      <span class="keys"><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> move <kbd>↵</kbd> open <kbd>Esc</kbd> close</span></footer>`;
  }
  function MapView() {
    if (S.view === 'start') {
      return `<div class="start"><div class="start-mark" aria-hidden="true">{ }</div><h1>Open a project folder</h1>
        <p>Recall finds every prompt your code sends to an AI model and maps how they are organized.</p>
        <button class="btn primary big" data-act="open-folder">Choose a folder <kbd>Ctrl O</kbd></button></div>`;
    }
    let head = '';
    if (S.view === 'scanning') {
      const { read, total } = S.scanState;
      head = `<div class="reading"><span>Reading ${read} of ${total} files…</span><div class="prog"><i style="width:${Math.round((read / total) * 100)}%"></i></div></div>`;
    }
    const flows = S.model.flows.map(Flow).join('');
    const loose = S.model.groups.filter((g) => g.kind !== 'flow').map(Loose).join('');
    return `<div class="map-in">${head}${flows}<div class="loose-wrap">${loose}</div>${S.view === 'map' ? Stats() : ''}</div>`;
  }

  // Lay the step nodes of each workflow out on a grid that uses the width, then draw the wires.
  function layoutTracks() {
    for (const tr of $$('#map .track')) {
      const nodes = $$('.node', tr);
      const w = tr.clientWidth - 20;
      const split = document.body.classList.contains('split');
      const min = split ? 136 : 150;
      const max = split ? 176 : 196;
      const cols = Math.max(1, Math.min(nodes.length, Math.floor(w / min)));
      const colW = Math.min(max, Math.floor(w / cols));
      tr.style.gridTemplateColumns = `repeat(${cols}, ${colW}px)`;
      drawWire(tr, nodes, colW);
    }
  }
  function drawWire(tr, nodes, colW) {
    const svg = $('.wire', tr);
    const box = tr.getBoundingClientRect();
    svg.setAttribute('width', box.width); svg.setAttribute('height', box.height);
    const pts = nodes.map((n) => {
      const d = $('.dot', n).getBoundingClientRect();
      const c = n.getBoundingClientRect();
      return { x: d.left + d.width / 2 - box.left, y: d.top + d.height / 2 - box.top, r: d.width / 2, cl: c.left - box.left, cb: c.bottom - box.top };
    });
    let path = '';
    const R = 10;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const g = 7;
      if (Math.abs(a.y - b.y) < 2) { path += `M${a.x + a.r + g} ${a.y}H${b.x - b.r - g}`; continue; }
      const xr = Math.min(box.width - 4, a.cl + colW - 6);
      const xl = 6;
      const my = a.cb + (b.y - b.r - a.cb) / 2 - 4;
      path += `M${a.x + a.r + g} ${a.y}H${xr - R}Q${xr} ${a.y} ${xr} ${a.y + R}V${my - R}Q${xr} ${my} ${xr - R} ${my}H${xl + R}Q${xl} ${my} ${xl} ${my + R}V${b.y - R}Q${xl} ${b.y} ${xl + R} ${b.y}H${b.x - b.r - g}`;
    }
    svg.innerHTML = `<path d="${path}"/>`;
  }
  function renderMap() {
    const m = $('#map');
    const top = m.scrollTop;
    m.innerHTML = MapView();
    if (S.view !== 'start') layoutTracks();
    markNodes();
    m.scrollTop = top;
  }
  function markNodes() {
    const ed = editedIds();
    for (const n of $$('#map .node')) {
      const ids = n.dataset.ids.split(' ');
      n.classList.toggle('edited', ids.some((i) => ed.has(i)));
      n.classList.toggle('cur', !!S.cur && ids.includes(S.cur) && !S.sel);
    }
  }

  // ---------------------------------------------------------------- the prompt pane
  function Tok(seg) {
    return `<span class="tok" tabindex="0" contenteditable="false" data-tip="${esc(`Filled in by your code: <code>${esc(seg.expr)}</code>`)}">{${esc(tokText(seg))}}</span>`;
  }
  function Dyn(seg, cls) {
    return `<span class="dyn${cls ? ' ' + cls : ''}" contenteditable="false" tabindex="0" data-tip="${esc(`Comes from <code>${esc(seg.expr)}</code>`)}">// decided when your app runs: ${esc(plainReason(seg))}</span>`;
  }
  const sharedTip = (ids) => {
    const names = [...ids].map((id) => (item(id) || {}).name).filter(Boolean);
    return `Also used in ${plural(names.length, 'other prompt')}: ${names.map(esc).join(', ')}. Editing it changes ${names.length === 1 ? 'that one' : 'them'} too.`;
  };
  // Splits a prompt into numbered lines. override(pi, si, seg) may return HTML for one segment.
  function buildLines(it, opts) {
    const o = opts || {};
    const out = [];
    let n = 0;
    it.call.prompt.parts.forEach((part, pi) => {
      out.push({ sec: roleLabel(part.role), role: part.role });
      let cur = [];
      let meta = { shared: new Set(), chg: false };
      const flush = () => { out.push({ n: ++n, html: cur.join(''), shared: meta.shared, chg: meta.chg, pi }); cur = []; meta = { shared: new Set(), chg: false }; };
      part.segments.forEach((seg, si) => {
        const ov = o.override && o.override(pi, si, seg);
        if (ov != null) { cur.push(ov); return; }
        if (seg.type === 'placeholder') { cur.push(Tok(seg)); return; }
        if (seg.type === 'dynamic') { cur.push(Dyn(seg)); return; }
        const editable = !o.readonly && seg.editable && seg.source && seg.source.literal;
        const k = editable ? keyOf(seg) : null;
        const e = k && S.edits[k];
        const value = e ? e.value : seg.value;
        const pieces = value.split('\n');
        const orig = seg.value.split('\n');
        pieces.forEach((pc, i) => {
          if (seg.sharedBy && seg.sharedBy.length) for (const id of seg.sharedBy) if (id !== it.id) meta.shared.add(id);
          if (e && pc !== orig[i]) meta.chg = true;
          cur.push(editable
            ? `<span class="t" contenteditable="plaintext-only" spellcheck="false" data-k="${esc(k)}" data-i="${i}">${esc(pc)}</span>`
            : `<span class="t ro"${o.readonly ? '' : ` data-tip="${esc('Can’t be edited here: ' + esc(seg.readonlyReason || 'this text isn’t written as one piece in your code') + '.')}"`}>${esc(pc)}</span>`);
          if (i < pieces.length - 1) flush();
        });
      });
      if (cur.length) flush();
    });
    return out;
  }
  function Lines(lines, filter) {
    return lines.filter((l) => !filter || filter(l)).map((l) => {
      if (l.sec) return `<div class="sec role-${esc(l.role)}"><span class="g"></span><span class="sl">${esc(l.sec)}</span></div>`;
      const sh = l.shared && l.shared.size;
      return `<div class="ln${l.chg ? ' chg' : ''}${sh ? ' shr' : ''}"><span class="g"${sh ? ` data-tip="${esc(sharedTip(l.shared))}"` : ''}>${l.n}</span><span class="c">${l.html || ''}</span></div>`;
    }).join('');
  }
  function unreadReason(it) {
    const dir = it.call.file.replace(/[^/]+$/, '');
    const issue = P().inventory.issues.find((x) => x.file.startsWith(dir));
    if (issue) return { msg: cap(issue.message.replace(/;.*$/, '')) + '.', file: issue.file };
    return { msg: 'The prompt is put together somewhere Recall can’t follow yet, such as a setting loaded from another file.' };
  }
  function Header(it) {
    const c = it.call;
    const step = it.step;
    const g = it.group;
    const where = g.kind === 'flow' ? `${esc(g.name)} <span class="dim">· step ${step.no} of ${step.count}</span>` : esc(g.name);
    const versions = step.items.length > 1
      ? `<span class="vers" role="group" aria-label="Versions of this step">${step.items.map((v) => `<button class="${v.id === it.id ? 'on' : ''}" data-act="open" data-id="${esc(v.id)}">${esc(v.provider)}</button>`).join('')}</span>`
      : '';
    return `<div class="ph">
      <div class="ph-1"><h1>${esc(it.name)}</h1><span class="ph-wf">${where}</span><span class="gap"></span>${STATUS[statusOf(it)]}
        <button class="x" data-act="close" aria-label="Close (Esc)"><kbd>Esc</kbd></button></div>
      <div class="ph-2"><span>${esc(it.provider)} · ${c.model && c.model.value ? esc(c.model.value) : '<span class="dim">model not named</span>'}</span>${versions}
        <span class="gap"></span><button class="file" data-act="open-file" title="Open in your editor">${esc(c.file)}:${c.line}</button></div></div>`;
  }
  function PromptBody(it) {
    if (!it.call.prompt.parts.length) {
      const r = unreadReason(it);
      return `<div class="unread"><i aria-hidden="true"></i><div><h3>Couldn’t read this prompt</h3><p>There is an AI call at <code>${esc(it.call.file)}:${it.call.line}</code>, but its text is put together in a way Recall can’t follow. ${esc(r.msg)}</p>${r.file ? `<p class="dim"><code>${esc(r.file)}</code></p>` : ''}</div></div>`;
    }
    return `<div class="ed-surf">${Lines(buildLines(it))}</div>`;
  }

  // ---------------------------------------------------------------- review diff (unified, from the real file)
  function lineDiff(a, b) {
    const A = a.split('\n');
    const B = b.split('\n');
    let p = 0;
    while (p < A.length && p < B.length && A[p] === B[p]) p++;
    let s = 0;
    while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
    return { start: p + 1, del: A.slice(p, A.length - s), add: B.slice(p, B.length - s), A };
  }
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
  const dl = (o, nn, sign, html, cls) => `<div class="dl ${cls}"><span class="o">${o}</span><span class="n">${nn}</span><span class="s">${sign}</span><span class="c">${html || ' '}</span></div>`;
  function Hunk(text, after, delta, fn) {
    const d = lineDiff(text, after);
    const R = d.del.join('\n');
    const A = d.add.join('\n');
    let cp = 0;
    while (cp < R.length && cp < A.length && R[cp] === A[cp]) cp++;
    let cs = 0;
    while (cs < R.length - cp && cs < A.length - cp && R[R.length - 1 - cs] === A[A.length - 1 - cs]) cs++;
    const CTX = 3;
    const s0 = Math.max(1, d.start - CTX);
    const e0 = Math.min(d.A.length, d.start + d.del.length - 1 + CTX);
    let h = '';
    for (let l = s0; l < d.start; l++) h += dl(l, l + delta, '', esc(d.A[l - 1]), 'ctx');
    markLines(d.del, cp, R.length - cs).forEach((x, i) => { h += dl(d.start + i, '', '-', x, 'del'); });
    markLines(d.add, cp, A.length - cs).forEach((x, i) => { h += dl('', d.start + i + delta, '+', x, 'add'); });
    const shift = d.add.length - d.del.length;
    for (let l = d.start + d.del.length; l <= e0; l++) h += dl(l, l + delta + shift, '', esc(d.A[l - 1]), 'ctx');
    const oldN = e0 - s0 + 1;
    const head = `@@ -${s0},${oldN} +${s0 + delta},${oldN + shift} @@${fn ? ' ' + esc(fn) : ''}`;
    return { html: `<div class="hh">${head}</div>${h}`, add: d.add.length, del: d.del.length, shift };
  }
  function editsByFile() {
    const m = new Map();
    for (const e of Object.values(S.edits)) { if (!m.has(e.file)) m.set(e.file, []); m.get(e.file).push(e); }
    return m;
  }
  const applyEdits = (text, list) => list.slice().sort((a, b) => b.literal.contentStart - a.literal.contentStart).reduce((t, e) => RC.spliceLiteral(t, e.literal, e.value).after, text);
  function DiffBody() {
    const p = P();
    let out = '';
    for (const [file, list] of editsByFile()) {
      const text = p.sources[file];
      let delta = 0;
      let add = 0;
      let del = 0;
      const hunks = list.slice().sort((a, b) => a.literal.contentStart - b.literal.contentStart).map((e) => {
        const call = S.model.items.find((it) => RC.segmentsOf(it.call).some(({ seg }) => seg === e.seg));
        const h = Hunk(text, RC.spliceLiteral(text, e.literal, e.value).after, delta, call && call.call.enclosing && call.call.enclosing.kind !== 'module' ? call.call.enclosing.qualname || call.call.enclosing.name : '');
        delta += h.shift; add += h.add; del += h.del;
        return h.html;
      }).join('');
      out += `<div class="df"><div class="df-h"><code>${esc(file)}</code><span class="gap"></span><span class="plus">+${add}</span><span class="minus">−${del}</span></div><div class="df-b">${hunks}</div></div>`;
    }
    const sharedN = Object.values(S.edits).reduce((a, e) => Math.max(a, (e.seg.sharedBy || []).length), 0);
    return `<div class="sub-h"><h2>Review diff</h2><span class="dim">Exactly what Save writes into your source</span><span class="gap"></span><button class="btn quiet small" data-act="back">Back to editing</button></div>
      ${out}${sharedN ? `<p class="shared-note">This text is also used in ${plural(sharedN, 'other prompt')}, so ${sharedN === 1 ? 'it changes' : 'they change'} too.</p>` : ''}`;
  }

  // ---------------------------------------------------------------- compare (simulated second reading)
  function CompareBody(it) {
    const parts = it.call.prompt.parts;
    let target = null;
    parts.forEach((pt, pi) => pt.segments.forEach((s, si) => { if (!target && s.type === 'dynamic') target = { pi, si, seg: s }; }));
    if (!target) return '';
    const col = (ours) => {
      const lines = buildLines(it, {
        readonly: true,
        override: (pi, si, s) => (pi === target.pi && si === target.si
          ? (ours ? Dyn(s, 'hl') : `<span class="tok hl" data-tip="${esc(`Filled in by your code: <code>${esc(s.expr)}</code>`)}">{${esc(tokText(s))}}</span>`)
          : null),
      });
      const at = lines.findIndex((l) => l.html && /class="(dyn|tok) hl"/.test(l.html));
      let secIdx = 0;
      lines.forEach((l, i) => { if (l.sec && i <= at) secIdx = i; });
      return Lines(lines.filter((l, i) => i === secIdx || (!l.sec && i > secIdx && Math.abs(i - at) <= 3)));
    };
    return `<div class="sub-h"><h2>Compare the two readings</h2><span class="dim">They differ on one part of the ${esc(roleLabel(parts[target.pi].role))} section. Everything else is the same.</span></div>
      <div class="cmp">
        <div class="cmp-c"><div class="cmp-h"><b>Recall read</b><span>decided when your app runs</span></div><div class="ed-surf">${col(true)}</div></div>
        <div class="cmp-c"><div class="cmp-h"><b>Claude read</b><span>filled in by your code</span></div><div class="ed-surf">${col(false)}</div></div>
      </div>
      <p class="cmp-q">Which one matches your code? <code>${esc(target.seg.expr)}</code> is at <code>${esc(base(target.seg.source.file))}:${target.seg.source.line}</code>.</p>`;
  }

  // ---------------------------------------------------------------- the slim bar
  function Bar() {
    const n = Object.keys(S.edits).length;
    if (S.pane === 'diff') {
      return `<span class="msg">Nothing in your project changes until you save.</span><span class="gap"></span>
        <button class="btn quiet small" data-act="back">Back</button><button class="btn primary small" data-act="save">Save <kbd>Ctrl S</kbd></button>`;
    }
    if (S.pane === 'compare') {
      return `<span class="msg">If Recall’s reading matches your code, mark it as checked.</span><span class="gap"></span>
        <button class="btn quiet small" data-act="open-file">Open the file</button><button class="btn quiet small" data-act="back">Close</button><button class="btn primary small" data-act="resolve">Mark as checked</button>`;
    }
    if (n) {
      return `<span class="msg"><i class="cd" aria-hidden="true"></i>${plural(n, 'change')}</span><button class="btn quiet small" data-act="undo">Undo</button><span class="gap"></span>
        <button class="btn small" data-act="review">Review diff</button><button class="btn primary small" data-act="save">Save <kbd>Ctrl S</kbd></button>`;
    }
    if (S.saved) return `<span class="msg"><b class="okc" aria-hidden="true">✓</b>Saved into <code>${esc(S.saved.files.map(base).join(', '))}</code></span><button class="btn quiet small" data-act="undo-save">Undo</button><span class="gap"></span>`;
    if (S.flash) return `<span class="msg">${esc(S.flash)}</span><span class="gap"></span>`;
    return '';
  }
  function renderBar() {
    const bar = $('#ebar');
    if (!bar) return;
    const html = Bar();
    bar.hidden = !html;
    bar.innerHTML = html;
  }
  function flash(msg) {
    S.flash = msg; renderBar();
    clearTimeout(flash.t); flash.t = setTimeout(() => { S.flash = null; renderBar(); }, 3200);
  }

  // ---------------------------------------------------------------- render
  function renderPanel() {
    const panel = $('#panel');
    const it = item(S.sel);
    const open = !!it && S.view === 'map';
    panel.hidden = !open;
    document.body.classList.toggle('split', open);
    if (!open) { panel.innerHTML = ''; return; }
    const body = S.pane === 'diff' ? DiffBody() : S.pane === 'compare' ? CompareBody(it) : PromptBody(it);
    panel.innerHTML = `${Header(it)}<div class="pb pb-${S.pane}" id="pb">${body}</div><div class="ebar" id="ebar" role="status" aria-live="polite"></div>`;
    renderBar();
  }
  function render() {
    document.body.classList.toggle('first', S.view === 'start');
    document.body.dataset.view = S.view;
    renderTop();
    renderPanel();
    renderMap();
  }

  // ---------------------------------------------------------------- actions
  function setProject(pid) {
    S.pid = pid; S.model = buildModel(P()); S.view = 'map'; S.pane = 'prompt';
    S.edits = {}; S.saved = null; S.resolved = {}; S.scan = null; S.reveal = Infinity;
    S.sel = null; S.cur = (S.model.items[0] || {}).id; S.testsOpen = false;
    closePop(); render();
  }
  function open(id) {
    if (!item(id)) return;
    if (S.sel !== id) S.pane = 'prompt';
    S.sel = id; S.cur = id; closePop();
    render();
    const pb = $('#pb'); if (pb) pb.scrollTop = 0;
    const n = $(`#map .node[data-ids~="${id}"]`); if (n) n.scrollIntoView({ block: 'nearest' });
  }
  function close() { S.sel = null; S.pane = 'prompt'; render(); }
  function save() {
    const p = P();
    const byFile = editsByFile();
    if (!byFile.size) return;
    const snapshot = { sources: {}, calls: JSON.stringify(p.inventory.calls) };
    const files = [...byFile.keys()];
    for (const [file, list] of byFile) {
      snapshot.sources[file] = p.sources[file];
      p.sources[file] = applyEdits(p.sources[file], list);
      // Keep every segment of the project in step with the new file text (offsets are UTF-8 bytes).
      for (const e of list.slice().sort((a, b) => b.literal.contentStart - a.literal.contentStart)) {
        const oldEnd = e.literal.contentEnd;
        const start = e.literal.contentStart;
        const enc = RC.encodeForPreview(e.value, e.literal);
        const delta = utf8(enc) - (oldEnd - start);
        const nl = (enc.match(/\n/g) || []).length - (RC.encodeForPreview(e.orig, e.literal).match(/\n/g) || []).length;
        for (const c of p.inventory.calls) for (const { seg } of RC.segmentsOf(c)) {
          const src = seg.source;
          if (!src || src.file !== file) continue;
          if (src.literal && src.literal.contentStart === start) {
            seg.value = e.value; src.literal.contentEnd += delta; src.end += delta; src.endLine += nl;
          } else if (src.start >= oldEnd) {
            src.start += delta; src.end += delta; src.line += nl; src.endLine += nl;
            if (src.literal) { src.literal.contentStart += delta; src.literal.contentEnd += delta; }
          }
        }
      }
    }
    S.saved = { files, snapshot };
    S.edits = {}; S.pane = 'prompt';
    S.model = buildModel(p);
    render();
  }
  function undoSave() {
    const p = P();
    if (!S.saved) return;
    Object.assign(p.sources, S.saved.snapshot.sources);
    p.inventory.calls = JSON.parse(S.saved.snapshot.calls);
    const files = S.saved.files;
    S.saved = null;
    S.model = buildModel(p);
    render();
    flash(`Undone. ${files.map(base).join(', ')} is back as it was.`);
  }
  function scan() {
    const total = P().inventory.stats.files;
    let n = 0;
    const tick = () => {
      n = Math.min(total, n + Math.max(1, Math.ceil(total / 6)));
      S.scan = n < total ? `Reading ${n} of ${total} files…` : 'Scan finished · nothing new';
      renderTop();
      if (n < total) setTimeout(tick, 220); else setTimeout(() => { S.scan = null; renderTop(); }, 2400);
    };
    tick();
  }
  function firstRun() { closePop(); S.view = 'start'; S.sel = null; S.edits = {}; S.saved = null; render(); }
  function scanning(read, total) {
    if (!S.model) S.model = buildModel(P());
    S.view = 'scanning'; S.sel = null; S.scanState = { read, total };
    S.reveal = Math.round((read / total) * S.model.items.length * 0.9);
    render();
  }
  function openFolder() {
    const total = 340;
    let read = 0;
    const tick = () => {
      read = Math.min(total, read + 20);
      scanning(read, total);
      if (read < total) setTimeout(tick, 90); else setProject(S.pid);
    };
    tick();
  }
  function setTheme(t) {
    S.theme = t;
    document.documentElement.dataset.theme = t;
    renderTop();
    requestAnimationFrame(() => { if (S.view !== 'start') layoutTracks(); });
  }

  // Keyboard movement between nodes: Left/Right follow run order, Up/Down go to the nearest node above or below.
  function moveNode(key) {
    const nodes = $$('#map .node');
    if (!nodes.length) return;
    const curId = S.sel || S.cur;
    let i = nodes.findIndex((n) => n.dataset.ids.split(' ').includes(curId));
    if (i < 0) i = 0;
    let j = i;
    if (key === 'ArrowRight') j = Math.min(nodes.length - 1, i + 1);
    else if (key === 'ArrowLeft') j = Math.max(0, i - 1);
    else {
      const r = $('.dot', nodes[i]).getBoundingClientRect();
      const down = key === 'ArrowDown';
      let best = null;
      nodes.forEach((n, k) => {
        const q = $('.dot', n).getBoundingClientRect();
        const dy = down ? q.top - r.top : r.top - q.top;
        if (dy < 12) return;
        const score = dy * 3 + Math.abs(q.left - r.left);
        if (!best || score < best.s) best = { k, s: score };
      });
      if (best) j = best.k;
    }
    const id = nodes[j].dataset.id;
    if (S.sel) open(id);
    else { S.cur = id; markNodes(); nodes[j].scrollIntoView({ block: 'nearest' }); }
  }

  // ---------------------------------------------------------------- popovers: projects and jump
  function closePop() { const m = $('#pop'); if (m) m.remove(); S.pop = null; }
  function showProjects(anchor) {
    closePop();
    const m = document.createElement('div');
    m.id = 'pop'; m.className = 'pop'; m.setAttribute('role', 'menu');
    m.innerHTML = D.projects.map((p) => `<button class="mi${p.id === S.pid ? ' on' : ''}" role="menuitem" data-act="pick-project" data-pid="${p.id}"><span>${esc(p.name)}</span><code>${plural(p.inventory.calls.length, 'prompt')}</code></button>`).join('')
      + '<div class="mi-sep"></div><button class="mi" role="menuitem" data-act="first-run"><span>Open another folder…</span><code>Ctrl O</code></button>';
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = r.bottom + 6 + 'px'; m.style.left = r.left + 'px';
    S.pop = 'projects';
  }
  function showJump() {
    closePop();
    const m = document.createElement('div');
    m.id = 'pop'; m.className = 'jumpbox-wrap';
    m.innerHTML = `<div class="jumpbox" role="dialog" aria-label="Jump to a prompt"><div class="jb-in"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4 4"/></svg><input id="jq" placeholder="Jump to a prompt" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div><div class="jb-list" id="jl" role="listbox"></div></div>`;
    document.body.appendChild(m);
    S.pop = 'jump'; S.jumpIdx = 0;
    renderJump();
    $('#jq').focus();
  }
  function jumpItems() {
    const q = ($('#jq') ? $('#jq').value : '').trim().toLowerCase();
    return S.model.items.filter((it) => !q || (it.name + ' ' + it.group.name + ' ' + it.provider + ' ' + it.call.file + ' ' + it.text).toLowerCase().includes(q)).slice(0, 9);
  }
  function renderJump() {
    const list = jumpItems();
    S.jumpIdx = Math.min(S.jumpIdx, Math.max(0, list.length - 1));
    $('#jl').innerHTML = list.map((it, i) => `<button class="jr${i === S.jumpIdx ? ' on' : ''}" role="option" data-act="open" data-id="${esc(it.id)}"><i class="sd st-${statusOf(it)}"></i><span class="jn">${esc(it.name)}</span><span class="jg">${esc(it.group.name)}</span><code>${esc(it.provider)}</code></button>`).join('')
      || '<div class="jr empty">No prompts match.</div>';
  }

  const ACT = {
    open: (el) => open(el.dataset.id),
    close,
    tests: () => { S.testsOpen = !S.testsOpen; renderMap(); },
    'menu-projects': (el) => (S.pop === 'projects' ? closePop() : showProjects(el)),
    'pick-project': (el) => setProject(el.dataset.pid),
    'first-run': firstRun,
    'open-folder': openFolder,
    jump: showJump,
    review: () => { S.pane = 'diff'; renderPanel(); },
    compare: () => { S.pane = 'compare'; renderPanel(); },
    back: () => { S.pane = 'prompt'; renderPanel(); },
    resolve: () => { S.resolved[S.sel] = true; S.pane = 'prompt'; render(); flash('Marked as checked.'); },
    save,
    undo: () => { S.edits = {}; renderPanel(); markNodes(); },
    'undo-save': undoSave,
    scan,
    theme: () => setTheme(S.theme === 'nord' ? 'royal' : 'nord'),
    'open-file': () => { const it = item(S.sel); flash(`Opens ${base(it.call.file)} at line ${it.call.line} in your editor.`); },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (S.pop && !e.target.closest('.pop, .jumpbox') && !(el && el.dataset.act === 'menu-projects')) closePop();
    if (el && ACT[el.dataset.act]) ACT[el.dataset.act](el, e);
  });
  // Inline editing: each logical line of a literal is its own span; join them back into the literal's value.
  document.addEventListener('input', (e) => {
    if (e.target.id === 'jq') { S.jumpIdx = 0; renderJump(); return; }
    const el = e.target.closest && e.target.closest('.t[data-k]');
    if (!el) return;
    const it = item(S.sel);
    const k = el.dataset.k;
    const seg = RC.segmentsOf(it.call).map((x) => x.seg).find((s) => s.source && s.source.literal && keyOf(s) === k);
    const pieces = $$('#pb .t[data-k]').filter((x) => x.dataset.k === k).sort((a, b) => a.dataset.i - b.dataset.i);
    const value = pieces.map((x) => x.textContent).join('\n');
    if (value === seg.value) delete S.edits[k];
    else S.edits[k] = { value, orig: seg.value, seg, file: seg.source.file, literal: seg.source.literal };
    const orig = seg.value.split('\n');
    const ln = el.closest('.ln');
    if (ln) ln.classList.toggle('chg', el.textContent !== orig[+el.dataset.i]);
    if (S.saved && Object.keys(S.edits).length) S.saved = null;
    renderBar(); markNodes();
  });
  // Re-number lines after an edit added or removed a line break.
  document.addEventListener('focusout', (e) => {
    if (e.target.matches && e.target.matches('.t[data-k]') && /\n/.test(e.target.textContent)) setTimeout(renderPanel, 0);
  });

  // Tooltips (nodes, tokens, runtime parts, shared-text gutter marks), on hover or keyboard focus.
  function showTip(el) {
    const t = $('#tip');
    t.innerHTML = el.dataset.tip; t.hidden = false;
    t.classList.toggle('node-tip', el.classList.contains('node'));
    const anchor = el.classList.contains('node') ? $('.dot', el) : el;
    const first = anchor.getClientRects()[0] || anchor.getBoundingClientRect();
    let top = first.bottom + 10;
    if (top + t.offsetHeight > innerHeight - 8) top = first.top - t.offsetHeight - 10;
    t.style.top = top + 'px';
    t.style.left = Math.max(8, Math.min(first.left - (el.classList.contains('node') ? 10 : 0), innerWidth - t.offsetWidth - 8)) + 'px';
  }
  function lightShares(el) {
    $$('#map .node.lit').forEach((n) => n.classList.remove('lit'));
    if (!el) return;
    const set = new Set();
    for (const id of el.dataset.ids.split(' ')) for (const s of S.model.shares[id] || []) set.add(s);
    for (const n of $$('#map .node')) if (n !== el && n.dataset.ids.split(' ').some((i) => set.has(i))) n.classList.add('lit');
  }
  const hideTip = () => { $('#tip').hidden = true; };
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest('[data-tip]');
    if (el) showTip(el); else hideTip();
    lightShares(e.target.closest('#map .node'));
  });
  document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip]'); if (el && !el.classList.contains('node')) showTip(el); else hideTip(); });

  document.addEventListener('keydown', (e) => {
    const inEdit = e.target.isContentEditable;
    const k = e.key.toLowerCase();
    if (e.altKey && (e.key === '1' || e.key === '2')) { e.preventDefault(); setTheme(e.key === '1' ? 'nord' : 'royal'); return; }
    if (e.ctrlKey && k === 'k') { e.preventDefault(); showJump(); return; }
    if (e.ctrlKey && k === 'o') { e.preventDefault(); firstRun(); return; }
    if (e.ctrlKey && k === 's') { e.preventDefault(); if (Object.keys(S.edits).length) save(); return; }
    if (S.pop === 'jump') {
      const list = jumpItems();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); S.jumpIdx = Math.max(0, Math.min(list.length - 1, S.jumpIdx + (e.key === 'ArrowDown' ? 1 : -1))); renderJump(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list[S.jumpIdx]) open(list[S.jumpIdx].id); }
      else if (e.key === 'Escape') closePop();
      return;
    }
    if (e.key === 'Escape') {
      if (S.pop) return closePop();
      if (inEdit) return e.target.blur();
      if (S.pane !== 'prompt') { S.pane = 'prompt'; return renderPanel(); }
      if (S.sel) return close();
      return;
    }
    if (inEdit || S.view !== 'map' || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.ctrlKey && k === 'z' && S.saved) { e.preventDefault(); return undoSave(); }
    if (/^Arrow/.test(e.key)) { e.preventDefault(); moveNode(e.key); return; }
    if (e.key === 'Enter' && !S.sel && S.cur && !e.target.closest('button')) { e.preventDefault(); open(S.cur); }
  });
  window.addEventListener('resize', () => { if (S.view !== 'start') layoutTracks(); });

  // ---------------------------------------------------------------- screenshot hooks
  window.D5 = {
    project: setProject,
    open,
    close,
    theme: setTheme,
    step: (name) => { const it = S.model.items.find((x) => x.name === name); return it && it.id; },
    look: () => S.model.lookId,
    edit(add, nth) {
      const els = $$('#pb .t[contenteditable]').filter((x) => x.textContent.length > 50);
      const el = els[nth || 0] || $('#pb .t[contenteditable]');
      const v = el.textContent;
      const i = v.search(/[.!?](\s|$)/);
      el.textContent = i > 0 ? v.slice(0, i + 1) + add + v.slice(i + 1) : v + add;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    review: () => ACT.review(),
    compare: () => ACT.compare(),
    jump: showJump,
    cursor: (id) => { S.cur = id; markNodes(); },
    hover(id) {
      const n = $(`#map .node[data-ids~="${id}"]`);
      if (n) { showTip(n); lightShares(n); }
    },
    save, firstRun, scanning,
    state: S,
  };

  setTheme('nord');
  const richest = D.projects.find((p) => p.id === 'research-agents') || D.projects[0];
  setProject(richest.id);
})();
