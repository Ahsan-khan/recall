// Recall, direction d4 "Simple". Vanilla JS. Each screen region is a small function
// returning HTML. Prompt rendering, editing and the code-change preview come from d1, simplified.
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
  const CHEV = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';

  // ---------------------------------------------------------------- state
  const S = {
    pid: null, model: null, sel: null, view: 'prompt',     // view: prompt | start | scanning
    edits: {}, saved: null, overlay: null, pop: null,       // overlay: review | compare; pop: details | projects
    query: '', closed: { tests: true }, resolved: {}, scan: null, scheme: 'paper',
  };
  const P = () => D.projects.find((p) => p.id === S.pid);

  // ---------------------------------------------------------------- model: names and groups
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
  function mkItem(call, extra) {
    const text = textOf(call);
    return Object.assign({ id: call.id, call, text, name: nameOf(call, text), chars: text.length }, extra);
  }

  function buildModel(p) {
    const calls = p.inventory.calls;
    const used = new Set();
    const groups = [];
    for (const f of p.flows || []) {
      const g = { id: 'flow:' + f.name, kind: 'flow', name: f.name, steps: f.steps.map((s) => s.name), items: [] };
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
    const other = { id: 'other', kind: 'other', name: 'Other prompts', items: [] };
    const tests = { id: 'tests', kind: 'tests', name: 'In tests', items: [] };
    for (const c of calls) {
      if (used.has(c.id)) continue;
      if (isTest(c.file)) { tests.items.push(mkItem(c, { group: tests, name: human(String(c.name).replace(/^test\s+/i, '')) })); continue; }
      const s = sa.get(c.file + ':' + c.line);
      other.items.push(mkItem(c, Object.assign({ group: other }, s ? { name: s.name, desc: s.description } : {})));
    }
    if (other.items.length) groups.push(other);
    if (tests.items.length) groups.push(tests);
    const items = groups.flatMap((g) => g.items);
    // Simulated check results: one "Needs a look" per project, on a prompt with a part decided at runtime.
    const hasDyn = (it) => it.call.prompt.parts.some((pt) => pt.segments.some((s) => s.type === 'dynamic')) && it.call.prompt.status !== 'unresolved';
    const pick = items.find((it) => it.stepNo && hasDyn(it)) || items.find((it) => it.group.kind !== 'tests' && hasDyn(it)) || items.find((it) => it.group.kind !== 'tests' && it.call.prompt.status === 'complete');
    return { groups, items, lookId: pick && pick.id };
  }

  function statusOf(it) {
    if (it.call.prompt.status === 'unresolved') return 'bad';
    if (it.id === S.model.lookId && !S.resolved[it.id]) return 'look';
    return 'ok';
  }
  const STATUS = { ok: 'Double-checked', look: 'Needs a look', bad: 'Couldn’t read' };

  // ---------------------------------------------------------------- wording
  const ROLE = {
    system: 'Instructions', instructions: 'Instructions', developer: 'More instructions',
    user: 'Message', input: 'Message', template: 'Prompt', prompt: 'Prompt',
    assistant: 'Example answer', tool: 'Tool result', '*': 'Conversation so far',
    role: 'Role', goal: 'Goal', backstory: 'Background', description: 'Task', expected_output: 'Expected result',
  };
  const roleLabel = (r) => ROLE[r] || human(r);
  function plainReason(seg) {
    const r = seg.reason || '';
    if (r === 'built by a function call') return 'your code builds this part with a function';
    if (r === 'depends on a condition') return 'your code picks this part with a condition';
    if (r === 'picked with a key computed at runtime') return 'your code looks this text up with a key it works out while running';
    const m = r.match(/^built by the function (\S+) when/);
    if (m) return `your code builds this part with ${m[1]}`;
    return r;
  }
  function exprName(expr) {
    const calls = [...String(expr).matchAll(/([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]).filter((n) => !/^(str|String|JSON|stringify|format|join|get)$/.test(n));
    return RC.friendlyName(calls.length ? calls[calls.length - 1] : expr);
  }
  const tokName = (seg) => (seg.label ? RC.friendlyName(seg.label) : exprName(seg.expr)) || seg.expr;
  const keyOf = (seg) => seg.source.file + ':' + seg.source.literal.contentStart;

  // ---------------------------------------------------------------- top bar and list
  function renderTop() {
    const p = P();
    $('#proj').innerHTML = `${esc(p ? p.name : '')}${CHEV}`;
    $('#scanline').textContent = S.scan && S.view === 'prompt' ? S.scan : '';
  }
  const matches = (it, q) => !q || (it.name + ' ' + it.text).toLowerCase().includes(q.toLowerCase());
  function visibleItems() {
    return S.model.groups.flatMap((g) => (S.query || !S.closed[g.id] ? g.items.filter((it) => matches(it, S.query)) : []));
  }
  function Row(it) {
    const st = statusOf(it);
    const dot = st === 'look' ? '<i class="dot" title="Needs a look"></i>' : st === 'bad' ? '<i class="dot ring" title="Couldn’t read"></i>' : '';
    const n = it.stepNo && !/\(version/.test(it.name) ? it.stepNo : it.stepNo ? '' : '';
    return `<button class="row${it.id === S.sel ? ' on' : ''}" role="option" aria-selected="${it.id === S.sel}" data-act="open" data-id="${esc(it.id)}">
      ${it.group.kind === 'flow' ? `<span class="n">${n}</span>` : ''}<span class="nm">${esc(it.name)}</span>${dot}</button>`;
  }
  function List() {
    let html = '';
    for (const g of S.model.groups) {
      const items = g.items.filter((it) => matches(it, S.query));
      if (S.query && !items.length) continue;
      const toggle = g.kind === 'tests';
      const closed = toggle && S.closed[g.id] && !S.query;
      html += `<div class="grp">${toggle
        ? `<button class="grp-h toggle${closed ? ' closed' : ''}" data-act="toggle" data-gid="${g.id}" aria-expanded="${!closed}">${CHEV}${esc(g.name)}</button>`
        : `<div class="grp-h">${esc(g.name)}</div>`}
        ${closed ? '' : items.map(Row).join('')}</div>`;
    }
    return html || `<div class="empty">No prompts match “${esc(S.query)}”.</div>`;
  }
  function renderList() {
    $('#list').innerHTML = List();
    const on = $('#list .row.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }

  // ---------------------------------------------------------------- the prompt
  function Seg(seg) {
    if (seg.type === 'placeholder') {
      return `<span class="tok" tabindex="0" contenteditable="false" data-tip="${esc(`Filled in by your code: <code>${esc(seg.expr)}</code>`)}">${esc(tokName(seg))}</span>`;
    }
    if (seg.type === 'dynamic') return Dyn(seg);
    if (seg.editable && seg.source && seg.source.literal) {
      const k = keyOf(seg);
      const e = S.edits[k];
      return `<span class="t${e ? ' edited' : ''}" contenteditable="plaintext-only" spellcheck="false" data-k="${esc(k)}">${esc(e ? e.value : seg.value)}</span>`;
    }
    return `<span class="t ro" data-tip="${esc('Can’t be edited here: ' + esc(seg.readonlyReason || 'this text isn’t written as one piece in your code') + '.')}">${esc(seg.value)}</span>`;
  }
  function Dyn(seg, cls) {
    return `<span class="dyn${cls ? ' ' + cls : ''}" contenteditable="false" tabindex="0" data-tip="${esc(`Comes from <code>${esc(seg.expr)}</code>`)}">Decided when your app runs: ${esc(plainReason(seg))}.</span>`;
  }
  function Part(part) {
    return `<section class="part"><h2>${esc(roleLabel(part.role))}</h2><div class="prose">${part.segments.map(Seg).join('')}</div></section>`;
  }
  function subLine(it) {
    if (it.stepNo) return `Step ${it.stepNo} of ${it.stepCount} · ${esc(it.group.name)}`;
    if (it.group.kind === 'tests') return 'In tests';
    return esc(it.desc || 'Not part of a workflow');
  }
  function Steps(it) {
    if (!it.stepNo) return '';
    const g = it.group;
    return `<ol class="steps" aria-label="Steps in ${esc(g.name)}">${g.steps.map((name, i) => {
      const target = g.items.find((x) => x.stepNo === i + 1);
      const cur = i + 1 === it.stepNo;
      return `<li${cur ? ' class="cur" aria-current="step"' : ''}><i>${i + 1}</i>${target ? `<button data-act="open" data-id="${esc(target.id)}">${esc(name)}</button>` : esc(name)}</li>`;
    }).join('')}</ol>`;
  }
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
      body += `<div class="note"><i class="dot"></i><span><b>Needs a look.</b> Claude read one part of this prompt differently.</span><button class="link" data-act="compare">Compare</button></div>`;
    }
    if (!parts.length) {
      body += `<p class="unread"><b>Couldn’t read this prompt.</b> There is an AI call here, but its text is put together in a way Recall can’t follow. ${esc(unreadReason(it))}</p>`;
    }
    body += `<div class="body">${parts.map(Part).join('')}</div>`;
    return `<article class="doc">
      <div class="doc-h"><h1>${esc(it.name)}</h1><button class="btn small" data-act="details" aria-haspopup="dialog">Details</button></div>
      <p class="sub">${subLine(it)}</p>${Steps(it)}${body}</article>`;
  }

  // ---------------------------------------------------------------- start and scanning
  function StartDoc() {
    if (S.view === 'scanning') {
      const { read, total } = S.scan;
      return `<div class="start"><h1>Reading your project</h1><p>Finding every prompt your code sends to an AI model.</p>
        <div class="prog"><i style="width:${Math.round((read / total) * 100)}%"></i></div>
        <div class="progline">Reading ${read} of ${total} files…</div></div>`;
    }
    return `<div class="start"><h1>Open a project folder</h1><p>Recall finds every prompt your code sends to an AI model, and shows each one exactly as it is sent.</p>
      <button class="btn primary" data-act="open-folder">Open a project folder</button></div>`;
  }

  // ---------------------------------------------------------------- details popover
  function Details(it) {
    const c = it.call;
    const st = statusOf(it);
    const shared = new Set();
    for (const { seg } of RC.segmentsOf(c)) for (const id of seg.sharedBy || []) shared.add(id);
    const names = [...shared].map((id) => (S.model.items.find((x) => x.id === id) || {}).name).filter(Boolean);
    const sharedText = names.length
      ? `Some of this text is also used in ${names.length === 1 ? '“' + esc(names[0]) + '”' : plural(names.length, 'other prompt')}. Editing it changes ${names.length === 1 ? 'that one' : 'them'} too.`
      : 'None. This text is only used here.';
    const checkText = st === 'ok' ? 'Double-checked. Claude read it the same way.' : st === 'look' ? 'Needs a look. Claude read one part differently.' : 'Couldn’t read. The text isn’t in one place.';
    return `<h3>Details</h3><dl>
      <dt>File</dt><dd><code>${esc(c.file)}</code>, line ${c.line}</dd>
      <dt>Model</dt><dd>${c.model && c.model.value ? `<code>${esc(c.model.value)}</code>` : 'Not named in this call'}</dd>
      <dt>Sent with</dt><dd>${esc(c.api.label)}</dd>
      <dt>Check</dt><dd>${checkText}</dd>
      <dt>Shared text</dt><dd>${sharedText}</dd></dl>
      <div class="foot"><button class="link" data-act="open-file">Open in your editor</button>${st === 'look' ? '<button class="link" data-act="compare">Compare</button>' : ''}</div>`;
  }
  function ProjectMenu() {
    return D.projects.map((p) => `<button class="mi${p.id === S.pid ? ' on' : ''}" role="menuitem" data-act="pick-project" data-pid="${p.id}">${esc(p.name)}<span>${plural(p.inventory.calls.length, 'prompt')}</span></button>`).join('')
      + '<button class="mi" role="menuitem" data-act="first-run">Open another folder…</button>';
  }
  function showPop(kind, anchor) {
    closePop();
    const m = document.createElement('div');
    m.id = 'pop'; m.className = 'pop' + (kind === 'details' ? ' details' : '');
    m.setAttribute('role', kind === 'details' ? 'dialog' : 'menu');
    m.innerHTML = kind === 'details' ? Details(current()) : ProjectMenu();
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = r.bottom + 8 + 'px';
    m.style.left = (kind === 'details' ? Math.max(12, r.right - m.offsetWidth) : Math.max(12, r.left)) + 'px';
    S.pop = kind;
  }
  function closePop() { const m = $('#pop'); if (m) m.remove(); S.pop = null; }

  // ---------------------------------------------------------------- code-change preview
  function lineDiff(a, b) {
    const A = a.split('\n');
    const B = b.split('\n');
    let p = 0;
    while (p < A.length && p < B.length && A[p] === B[p]) p++;
    let s = 0;
    while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
    return { start: p + 1, del: A.slice(p, A.length - s), add: B.slice(p, B.length - s), before: A[p - 1], after: A[A.length - s] };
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
  const ln = (n, sign, html, cls) => `<div class="ln ${cls}"><span class="n">${n}</span><span class="s">${sign}</span><span class="c">${html || ' '}</span></div>`;
  function Hunk(text, after) {
    const d = lineDiff(text, after);
    const R = d.del.join('\n');
    const A = d.add.join('\n');
    let cp = 0;
    while (cp < R.length && cp < A.length && R[cp] === A[cp]) cp++;
    let cs = 0;
    while (cs < R.length - cp && cs < A.length - cp && R[R.length - 1 - cs] === A[A.length - 1 - cs]) cs++;
    let h = '';
    if (d.before !== undefined) h += ln(d.start - 1, '', esc(d.before), 'ctxl');
    markLines(d.del, cp, R.length - cs).forEach((x, i) => { h += ln(d.start + i, '−', x, 'del'); });
    markLines(d.add, cp, A.length - cs).forEach((x, i) => { h += ln(d.start + i, '+', x, 'add'); });
    if (d.after !== undefined) h += ln(d.start + d.del.length, '', esc(d.after), 'ctxl');
    return `<div class="hunk">${h}</div>`;
  }
  function editsByFile() {
    const m = new Map();
    for (const e of Object.values(S.edits)) { if (!m.has(e.file)) m.set(e.file, []); m.get(e.file).push(e); }
    return m;
  }
  const applyEdits = (text, list) => list.slice().sort((a, b) => b.literal.contentStart - a.literal.contentStart).reduce((t, e) => RC.spliceLiteral(t, e.literal, e.value).after, text);

  function Review() {
    const p = P();
    const n = Object.keys(S.edits).length;
    const byFile = editsByFile();
    let code = '';
    for (const [file, list] of byFile) {
      const text = p.sources[file];
      const hunks = list.slice().sort((a, b) => a.literal.contentStart - b.literal.contentStart).map((e) => Hunk(text, RC.spliceLiteral(text, e.literal, e.value).after)).join('');
      code += `<div class="code"><div class="code-h"><code>${esc(file)}</code></div>${hunks}</div>`;
    }
    const sharedN = Object.values(S.edits).reduce((a, e) => Math.max(a, (e.seg.sharedBy || []).length), 0);
    return `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="rv-h">
      <div class="sheet-h"><h2 id="rv-h">Review ${plural(n, 'change')}</h2><p>Exactly what Save writes into ${esc([...byFile.keys()].map(base).join(', '))}.</p></div>
      <div class="sheet-b">${code}${sharedN ? `<p class="shared-note">This text is also used in ${plural(sharedN, 'other prompt')}, so ${sharedN === 1 ? 'it changes' : 'they change'} too.</p>` : ''}</div>
      <div class="sheet-f"><span class="hint">Nothing in your project changes until you save.</span>
        <button class="btn quiet" data-act="close-overlay">Back to editing</button>
        <button class="btn primary" data-act="save">Save <kbd>Ctrl S</kbd></button></div></div>`;
  }

  // Simulated second reading: Claude reads the first runtime part as a value filled in by code.
  function Compare(it) {
    const parts = it.call.prompt.parts;
    let target = null;
    parts.forEach((pt, pi) => pt.segments.forEach((s, si) => { if (!target && s.type === 'dynamic') target = { pi, si, seg: s }; }));
    const col = (ours) => {
      if (!target) return '';
      const pt = parts[target.pi];
      const segs = pt.segments.map((s, si) => {
        if (si === target.si) {
          return ours ? Dyn(s, 'hl')
            : `<span class="tok" data-tip="${esc(`Filled in by your code: <code>${esc(s.expr)}</code>`)}">${esc(exprName(s.expr) || 'value')}</span>`;
        }
        if (Math.abs(si - target.si) > 1) return '';
        if (s.type === 'text') { const v = s.value; return esc(si < target.si ? '…' + v.slice(-180).replace(/^\S*\s/, '') : v.slice(0, 180).replace(/\s\S*$/, '') + '…'); }
        if (s.type === 'placeholder') return `<span class="tok">${esc(tokName(s))}</span>`;
        return Dyn(s);
      }).join('');
      return `<p class="same">${esc(roleLabel(pt.role))}. Everything else is the same.</p><div class="prose">${segs}</div>`;
    };
    return `<div class="sheet wide" role="dialog" aria-modal="true" aria-labelledby="cmp-h">
      <div class="sheet-h"><h2 id="cmp-h">Compare the two readings</h2><p>Recall and Claude each read your code. They differ on one part of “${esc(it.name)}”.</p></div>
      <div class="sheet-b"><div class="cmp">
        <div><h3>What Recall read</h3><p class="cap">This part is decided when your app runs.</p>${col(true)}</div>
        <div><h3>What Claude read</h3><p class="cap">This part is filled in by your code.</p>${col(false)}</div>
      </div></div>
      <div class="sheet-f"><span class="hint">If Recall’s reading matches your code, mark it as checked.</span>
        <button class="btn quiet" data-act="open-file">Open the file</button>
        <button class="btn quiet" data-act="close-overlay">Close</button>
        <button class="btn primary" data-act="resolve">Mark as checked</button></div></div>`;
  }

  // ---------------------------------------------------------------- slim bar
  function Bar() {
    const n = Object.keys(S.edits).length;
    if (n) {
      return `<span class="msg">${plural(n, 'change')}</span><button class="btn quiet small" data-act="undo">Undo</button>
        <span class="sep"></span><button class="btn small" data-act="review">Review</button><button class="btn primary small" data-act="save">Save</button>`;
    }
    if (S.saved) return `<span class="msg">Saved into <code>${esc(S.saved.files.map(base).join(', '))}</code></span><button class="btn quiet small" data-act="undo-save">Undo</button>`;
    if (S.flash) return `<span class="msg">${esc(S.flash)}</span><button class="btn quiet small" data-act="dismiss">OK</button>`;
    return '';
  }
  function renderBar() {
    const bar = $('#bar');
    const html = S.view === 'prompt' && !S.overlay ? Bar() : '';
    bar.hidden = !html;
    bar.innerHTML = html;
  }
  function flash(msg) {
    S.flash = msg; renderBar();
    clearTimeout(flash.t); flash.t = setTimeout(() => { S.flash = null; renderBar(); }, 3200);
  }

  // ---------------------------------------------------------------- render
  const current = () => S.model && S.model.items.find((it) => it.id === S.sel);
  function render() {
    document.body.classList.toggle('first', S.view !== 'prompt');
    renderTop();
    if (S.model) renderList();
    const it = current();
    $('#main').innerHTML = S.view !== 'prompt' ? StartDoc() : it ? PromptDoc(it) : '';
    renderOverlay();
    renderBar();
    $$('.scheme-row button').forEach((b) => b.classList.toggle('on', b.dataset.s === S.scheme));
  }
  function renderOverlay() {
    let o = $('#overlay');
    if (!S.overlay) { if (o) o.remove(); return; }
    if (!o) { o = document.createElement('div'); o.id = 'overlay'; o.className = 'overlay'; document.body.appendChild(o); }
    o.innerHTML = S.overlay === 'review' ? Review() : Compare(current());
  }

  // ---------------------------------------------------------------- actions
  function setProject(pid) {
    S.pid = pid; S.model = buildModel(P()); S.view = 'prompt';
    S.edits = {}; S.saved = null; S.overlay = null; S.query = ''; $('#q').value = '';
    S.closed = { tests: true }; S.resolved = {}; S.scan = null;
    S.sel = (S.model.items[0] || {}).id;
    closePop(); render();
  }
  function open(id) {
    if (!S.model.items.some((it) => it.id === id)) return;
    if (S.sel !== id) { S.edits = {}; S.saved = null; }
    S.sel = id; S.overlay = null; closePop();
    render();
    $('#main').scrollTop = 0;
  }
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
    S.edits = {}; S.overlay = null;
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
  function move(dir) {
    const vis = visibleItems();
    if (!vis.length) return;
    let i = vis.findIndex((it) => it.id === S.sel);
    i = i < 0 ? 0 : Math.min(vis.length - 1, Math.max(0, i + dir));
    open(vis[i].id);
  }
  function scan() {
    const total = P().inventory.stats.files;
    let n = 0;
    const tick = () => {
      n = Math.min(total, n + Math.max(1, Math.ceil(total / 6)));
      S.scan = n < total ? `Reading ${n} of ${total} files…` : null;
      renderTop();
      if (n < total) setTimeout(tick, 220); else flash('Scan finished. Nothing new.');
    };
    tick();
  }
  function firstRun() {
    closePop(); S.view = 'start'; S.overlay = null; S.edits = {}; S.saved = null;
    render();
  }
  function scanning(read, total) { S.view = 'scanning'; S.scan = { read, total }; render(); }
  function openFolder() {
    const total = 340;
    let read = 0;
    const tick = () => {
      read = Math.min(total, read + 37);
      scanning(read, total);
      if (read < total) setTimeout(tick, 160); else setProject(S.pid || D.projects[0].id);
    };
    tick();
  }
  function setScheme(s) {
    S.scheme = s;
    document.documentElement.dataset.scheme = s;
    $$('.scheme-row button').forEach((b) => b.classList.toggle('on', b.dataset.s === s));
  }

  const ACT = {
    open: (el) => open(el.dataset.id),
    toggle: (el) => { S.closed[el.dataset.gid] = !S.closed[el.dataset.gid]; renderList(); },
    'menu-projects': (el) => (S.pop === 'projects' ? closePop() : showPop('projects', el)),
    'pick-project': (el) => setProject(el.dataset.pid),
    'first-run': firstRun,
    'open-folder': openFolder,
    details: (el) => (S.pop === 'details' ? closePop() : showPop('details', el)),
    review: () => { S.overlay = 'review'; render(); },
    compare: () => { closePop(); S.overlay = 'compare'; render(); },
    'close-overlay': () => { S.overlay = null; render(); },
    resolve: () => { S.resolved[S.sel] = true; S.overlay = null; render(); flash('Marked as checked.'); },
    save,
    undo: () => { S.edits = {}; render(); },
    'undo-save': undoSave,
    dismiss: () => { S.flash = null; renderBar(); },
    scan,
    scheme: (el) => setScheme(el.dataset.s),
    'open-file': () => { const it = current(); closePop(); flash(`Opens ${base(it.call.file)} at line ${it.call.line} in your editor.`); },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (S.pop && !e.target.closest('#pop') && !(el && /^(menu-projects|details)$/.test(el.dataset.act))) closePop();
    if (e.target.id === 'overlay') { S.overlay = null; render(); return; }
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
    renderBar();
  });
  $('#q').addEventListener('input', (e) => { S.query = e.target.value.trim(); renderList(); });

  // Tips for values filled in by code, runtime parts and read-only text, on hover or keyboard focus.
  function showTip(el) {
    const t = $('#tip');
    t.innerHTML = el.dataset.tip; t.hidden = false;
    const first = el.getClientRects()[0] || el.getBoundingClientRect();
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
    const k = e.key.toLowerCase();
    if (e.altKey && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); setScheme(['paper', 'graphite', 'mist'][+e.key - 1]); return; }
    if (e.ctrlKey && k === 'k') { e.preventDefault(); $('#q').focus(); $('#q').select(); return; }
    if (e.ctrlKey && k === 's') { e.preventDefault(); if (Object.keys(S.edits).length) save(); return; }
    if (e.key === 'Escape') {
      if (S.pop) return closePop();
      if (S.overlay) { S.overlay = null; return render(); }
      if (inEdit) return e.target.blur();
      if (inSearch && S.query) { e.target.value = ''; S.query = ''; return renderList(); }
      return;
    }
    if (inEdit || S.overlay || S.view !== 'prompt') return;
    if (e.ctrlKey && k === 'z' && S.saved) { e.preventDefault(); return undoSave(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === 'Enter' && inSearch) { e.preventDefault(); const v = visibleItems()[0]; if (v) open(v.id); }
  });

  // ---------------------------------------------------------------- screenshot hooks
  window.D4 = {
    project: setProject,
    open,
    scheme: setScheme,
    longest: () => S.model.items.filter((it) => it.group.kind !== 'tests').reduce((a, b) => (b.chars > a.chars ? b : a)).id,
    look: () => S.model.lookId,
    edit(add) {
      const el = $$('#main .t[contenteditable]').find((x) => x.textContent.length > 80) || $('#main .t[contenteditable]');
      const v = el.textContent;
      const i = v.search(/[.!?](\s|$)/);
      el.textContent = i > 0 ? v.slice(0, i + 1) + add + v.slice(i + 1) : v + add;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    review: () => ACT.review(),
    compare: () => ACT.compare(),
    details: () => showPop('details', $('[data-act="details"]')),
    save, firstRun, scanning,
    state: S,
  };

  setScheme('paper');
  const richest = D.projects.slice().sort((a, b) => b.inventory.calls.length - a.inventory.calls.length)[0];
  setProject(richest.id);
})();
