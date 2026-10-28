/* Iris renderer: the workflow map, the prompt panel, editing in place, Claude's check
 * and Settings.
 *
 * A classic script (the page is sandboxed: no Node, no modules, no network). Everything it
 * needs from the computer goes through window.rc (src/main/preload.js). The pure helpers live in
 * logic.js (window.RCLogic) and mapmodel.js (window.RCMapModel).
 */
(function (root) {
  'use strict';

  // Under Node (tests), app.js stands for the renderer's pure helpers, which live in logic.js.
  if (typeof module === 'object' && module.exports) {
    module.exports = require('./logic.js');
    return;
  }

  const L = root.RCLogic;
  const M = root.RCMapModel;
  const rc = root.rc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
  const plural = (n, one, many) => L.plural(n, one, many);
  const base = (f) => L.basename(f);
  const sentence = (s) => { const t = String(s || '').trim(); return /[.!?…]$/.test(t) ? t : t + '.'; };
  const CHEV = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';
  const THEMES = ['stone', 'royal', 'nord'];
  const THEME_NAMES = { stone: 'Stone', royal: 'Royal', nord: 'Nord' };
  const THEME_KEYS = { stone: 3, royal: 1, nord: 2 };

  // ---------------------------------------------------------------- state
  const S = {
    settings: { hasKey: false, discoveryOnScan: true, verifyOnScan: false, theme: 'stone', zoom: 0.9 },
    recents: [],
    root: null,
    inv: null,
    model: null,
    locks: new Map(),
    view: 'start',            // start | scanning | map
    scan: null,               // { evt } while a scan runs
    scanError: null,
    cancelled: false,
    verifying: null,          // { evt, stopping } while Claude checks
    sel: null,                // the open node's item id
    cur: null,                // the keyboard cursor while no panel is open
    kbd: false,               // the cursor shows once the arrow keys are used
    pane: 'prompt',           // prompt | diff | compare
    edits: new Map(),         // pieceKey -> { key, source, file, original, value, callId, part, index }
    saving: false,
    saved: null,              // { files, undo: [...] } after a save
    note: null,               // { tone, text, rescan? } after a failed save
    flash: null,
    diff: null,               // { loading, files: [...] } for Review diff
    shaSeen: new Map(),       // file -> sha256 that readSource saw
    testsOpen: false,
    browse: 'overview',
    libraryQuery: '',
    editing: false,
    pop: null,
    jumpIdx: 0,
    reveal: false,
    sheet: null,              // 'settings' | 'confirm'
  };
  const item = (id) => (S.model && id ? S.model.byId.get(id) : null) || null;
  const sourceRecords = (inv) => [...((inv && inv.calls) || []), ...((inv && inv.templates) || [])];

  // ---------------------------------------------------------------- small helpers
  function errText(err) {
    const m = err && err.message ? String(err.message) : String(err || 'Something went wrong');
    return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/\.$/, '');
  }
  function announce(text) {
    const live = $('#live');
    if (!live) return;
    live.textContent = '';
    setTimeout(() => { live.textContent = text; }, 30);
  }
  function flash(msg) {
    S.flash = msg;
    renderBar();
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { S.flash = null; renderBar(); }, 3600);
  }
  function projectName() {
    return S.root ? L.projectName(S.root) : '';
  }
  function fileChanged(file) {
    const seen = S.shaSeen.get(file);
    const scanned = L.scannedSha(S.inv, file);
    return Boolean(seen && scanned && seen !== scanned);
  }

  // ---------------------------------------------------------------- wording
  function readonlyWhy(seg, piece) {
    if (!seg.editable) return sentence(seg.readonlyReason || 'Iris can’t write this text back exactly');
    if (!seg.source || !seg.source.literal) return 'The scanner didn’t say where this text is written in the code.';
    if (piece && piece.locked) return sentence(piece.locked);
    if (fileChanged(seg.source.file)) return `${seg.source.file} changed since the scan. Scan again to edit this text.`;
    return null;
  }
  function plainReason(seg) {
    const r = String(seg.reason || '').trim();
    return r || 'built by your code';
  }
  function statusHtml(it) {
    if (it.kind === 'issue') return '<span class="status bad"><i aria-hidden="true"></i>Couldn’t fully read</span>';
    if (M.isPossibleDiscovery(it.call)) return '<span class="status discovery-possible">Possible prompt · review needed</span>';
    if (it.call.sourceOnly) return '<span class="status new">Found in code · use unconfirmed</span>';
    const st = M.callState(it.call);
    const v = it.call.verification || {};
    if (st === 'bad') return '<span class="status bad"><i aria-hidden="true"></i>Couldn’t fully read</span>';
    if (st === 'ok') return '<span class="status ok"><b aria-hidden="true">✓</b>Used in an AI request · checked</span>';
    if (st === 'look') return '<span class="status look"><i aria-hidden="true"></i>needs a look<span class="sep">·</span><button class="link" data-act="compare">compare</button></span>';
    if (st === 'pending') return '<span class="status new">checking with Claude…</span>';
    if (st === 'error') return `<span class="status new" title="${esc(v.message || '')}">couldn’t check<span class="sep">·</span><button class="link" data-act="check">try again</button></span>`;
    if (M.discoveryOf(it.call)) return '<span class="status discovery-checked">Claude found · source checked</span>';
    return it.call.analysis && it.call.analysis.kind === 'model-input' ? '<span class="status new">Image model input</span>' : '<span class="status new">Used in an AI request</span>';
  }

  // ---------------------------------------------------------------- top bar
  function renderTop() {
    const zoom = S.settings.zoom || 0.9;
    $('#zoom-value').textContent = `${Math.round(zoom * 100)}%`;
    $('[data-act="zoom-out"]').disabled = zoom <= 0.7;
    $('[data-act="zoom-in"]').disabled = zoom >= 1.3;
    document.documentElement.style.setProperty('--app-view-scale', String(zoom));
    const has = Boolean(S.root);
    $('#slash').hidden = !has;
    const proj = $('#proj');
    proj.hidden = !has;
    proj.innerHTML = `<span>${esc(projectName())}</span>${CHEV}`;
    $('#jump').hidden = !(S.model && S.view === 'map');
    // the first scan has its own progress and Cancel on the page; later ones show here
    $('#scan').hidden = !has || S.view !== 'map' || Boolean(S.scan);
    $('#stop').hidden = S.view !== 'map' || !(S.scan || (S.verifying && !S.verifying.stopping));
    $('#scanline').textContent = S.scan && S.inv ? L.progressText(S.scan.evt) : S.verifying ? L.progressText({ phase: 'verifying', ...S.verifying.evt }) : '';
    $('#theme span').textContent = THEME_NAMES[S.settings.theme] || 'Stone';
    const label = S.browse === 'overview' ? 'What AI does in your app' : S.browse === 'all' ? 'Your AI prompts' : S.browse === 'sources' ? 'Found in code' : S.browse === 'details' ? 'Review scan' : 'How they connect';
    $('#crumb-project').textContent = projectName() || 'Your workspace';
    $('#crumb-view').textContent = label;
    $('#workspace-heading').hidden = S.view !== 'map' || !S.model;
    $('#workspace-title').textContent = label;
    $('#workspace-description').textContent = S.browse === 'overview' ? 'Start with a job. Follow its steps, then open the prompt.' : S.browse === 'sources' ? 'Prompt text whose use in an AI request is not confirmed.' : S.browse === 'all' ? 'The instructions and messages your app sends to AI.' : S.browse === 'details' ? 'Things the scan could not fully read, plus messages in test files.' : 'Follow the steps established by your code.';
    $('#nav-overview').textContent = S.model ? S.model.overview.jobs.length : 0;
    $('#workspace-counts').textContent = S.model ? plural(S.model.promptItems.length, 'prompt') : '';
    $('#nav-flows').textContent = S.model ? S.model.promptFlows.length : 0;
    $('#nav-all').textContent = S.model ? S.model.promptItems.length : 0;
    $('#nav-details').textContent = S.model ? S.model.detailItems.length : 0;
    $('#nav-templates').textContent = S.inv ? (S.inv.templates || []).length : 0;
    $('#nav-sources').hidden = !(S.inv && S.inv.templates && S.inv.templates.length);
    $$('.side-nav [data-browse]').forEach((b) => { b.classList.toggle('active', b.dataset.browse === S.browse); b.setAttribute('aria-current', b.dataset.browse === S.browse ? 'page' : 'false'); b.disabled = !S.model || S.view !== 'map'; });
  }

  // ---------------------------------------------------------------- the board (swimlanes)
  // One lane per workflow, steps in shared STEP columns, then Standalone, Other prompts and In
  // tests. Column widths are set by layoutBoard() so the cards line up across lanes.
  function nodeTip(it, st) {
    if (it.kind === 'issue') return `<span class="tl">${esc(L.issueDetail(it.issue) || it.name)}</span><code>${esc(it.file)}:${it.line}</code>`;
    if (M.isPossibleDiscovery(it.call)) return `<span class="tl">Possible prompt · ${esc(M.discoveryOf(it.call).reason || 'Its use as a model input needs review.')}</span><code>${esc(it.file)}:${it.line}</code>`;
    if (st === 'look') return `<span class="tw look">Needs a look: Claude read this prompt differently</span>${nodeTip(it)}`;
    const first = M.firstLine(it.call);
    const lead = it.call.prompt.parts.length
      ? (first ? esc(first) : '<em>Starts with a value filled in by your code</em>')
      : '<em>Couldn’t read this prompt</em>';
    return `<span class="tl">${lead}</span><code>${esc(it.file)}:${it.line}</code>`;
  }
  function Node(step) {
    const items = step.items;
    const st = M.stepState(step);
    const ids = items.map((i) => i.id);
    const id = ids.includes(S.sel) ? S.sel : ids[0];
    const sel = ids.includes(S.sel);
    const calls = items.filter((i) => i.kind === 'call');
    const provs = [...new Set(calls.map((i) => i.provider))];
    const prov = provs.length ? provs.join(' + ') : items[0].provider;
    const mark = provs.map((p) => `<i class="pm pm-${M.providerKey(p)}" aria-hidden="true"></i>`).join('');
    // an issue card says where it is; a step with several calls of one provider says how many
    // (several providers: the first by name and a mark for each; the full list is in the label)
    const shown = items[0].call && items[0].call.sourceOnly ? `${base(items[0].file)}:${items[0].line}` : provs.length ? provs[0] : `${base(items[0].file)}:${items[0].line}`;
    const note = items.length > 1 ? `<span class="nt">${items.length} calls</span>` : '';
    const words = (items.length > 1 ? `, ${items.length} calls` : '') + (st === 'look' ? ', needs a look' : st === 'bad' ? ', couldn’t read' : '');
    return `<button class="node st-${st}${sel ? ' sel' : ''}" data-act="open" data-id="${esc(id)}" data-ids="${esc(ids.join(' '))}" data-tip="${esc(nodeTip(items[0], st))}" aria-label="${esc(step.name)}, ${esc(prov)}${words}">
      <span class="node-no" aria-hidden="true">${String(step.no || 1).padStart(2, '0')}</span><span class="dot" aria-hidden="true"></span><span class="nm">${esc(step.name)}</span>
      <span class="excerpt">${esc(items[0].kind === 'call' ? M.firstLine(items[0].call, 180) || 'Text is filled in by your app.' : L.issueDetail(items[0].issue) || 'This prompt needs a look.')}</span>
      <span class="pv">${mark}<span class="pn">${esc(shown)}</span>${note}</span><i class="ed" aria-hidden="true"></i></button>`;
  }
  function FlowLane(g) {
    const e = g.entry;
    const fn = e && e.function ? `<span class="fn">${esc(e.function)}()</span><span class="sep"> · </span>` : '';
    const where = e && e.file ? `<code>${esc(e.file)}${e.line ? ':' + e.line : ''}</code>` : '';
    const tip = `<span class="tl">${esc(M.orderWords(g))}</span>${where}`;
    const cells = g.steps.map((s, i) => `<div class="cell${i ? ' join' : ''}">${Node(s)}</div>`).join('');
    return `<section class="lane wf" data-gid="${esc(g.id)}" aria-label="${esc(g.name)}, ${plural(g.steps.length, 'step')}">
      <header class="lane-h" data-tip="${esc(tip)}"><h2 class="lane-n">${esc(g.name)}</h2><code class="lane-m">${fn}<span class="sc">${plural(g.steps.length, 'step')}</span></code></header>${cells}</section>`;
  }
  function LooseLane(g) {
    const cards = (steps) => steps.map((s) => Node(s)).join('');
    const count = plural(g.steps.length, 'prompt');
    if (g.kind === 'templates') {
      return `<section class="lane loose templates" data-gid="templates"><header class="lane-h"><h2 class="lane-k">Source templates</h2><span class="lane-m">${plural(g.steps.length, 'definition')}</span></header><div class="wrap"><p class="template-note">Text defined in your code. Your app may replace or format it before sending.</p>${cards(g.steps)}</div></section>`;
    }
    if (g.kind === 'tests') {
      return `<section class="lane loose tests${S.testsOpen ? ' open' : ''}" data-gid="tests">
        <header class="lane-h"><button class="toggle${S.testsOpen ? ' open' : ''}" data-act="tests" aria-expanded="${S.testsOpen}">${CHEV}<h2 class="lane-k">In tests (${g.steps.length})</h2></button></header>
        ${S.testsOpen ? `<div class="wrap">${cards(g.steps)}</div>` : '<p class="lane-q">Prompts found in test files</p>'}</section>`;
    }
    if (g.kind === 'other') {
      const sub = S.model.hasFlows ? 'not part of a workflow' : 'by file';
      // file headings only when every prompt is listed by file; otherwise each card names its file
      const files = S.model.hasFlows ? cards(g.steps) : g.files.map((f) => `<code class="fgh">${esc(f.file)}</code>${cards(f.steps)}`).join('');
      return `<section class="lane loose other" data-gid="other"><header class="lane-h"><h2 class="lane-k">Other prompts</h2><code class="lane-m" title="${count}, ${sub}">${count}</code></header><div class="wrap">${files}</div></section>`;
    }
    return `<section class="lane loose ${esc(g.kind)}" data-gid="${esc(g.id)}"><header class="lane-h"><h2 class="lane-k">${esc(g.name)}</h2><code class="lane-m">${count}</code></header><div class="wrap">${cards(g.steps)}</div></section>`;
  }
  function Board() {
    const m = S.model;
    const flows = S.browse === 'workflows' ? m.promptFlows : [];
    const cols = flows.length ? M.boardColumns(m) : 1;
    const head = flows.length
      ? `<div class="colh" aria-hidden="true"><div class="corner"></div>${Array.from({ length: cols }, (_, i) => `<div class="ch">Step ${i + 1}</div>`).join('')}</div>`
      : '';
    const quiet = flows.length || S.browse !== 'workflows' ? '' : '<p class="nowf">No fixed prompt sequence was found. Your prompts are grouped by file below.</p>';
    const groups = M.promptGroups(m, S.browse).filter((g) => g.kind !== 'flow');
    return `<div class="board${flows.length ? '' : ' no-flows'}" data-cols="${cols}">${head}${quiet}${flows.map(FlowLane).join('')}${groups.map(LooseLane).join('')}</div>`;
  }
  function Stats() {
    if (S.browse === 'all') {
      const coverage = M.discoveryCoverage(S.inv);
      const label = coverage && coverage.state !== 'complete' ? 'Code scan finished' : 'Scan complete';
      return `<footer class="stats library-stats"><span>${esc(label)} · ${plural(S.model.promptItems.length, 'prompt')}</span><button class="link" data-act="browse" data-browse="details">${plural(S.model.detailItems.length, 'thing')} to review</button></footer>`;
    }
    const s = M.statsOf({ ...S.model, items: S.model.promptItems, flows: S.model.promptFlows });
    const bits = [plural(S.model.promptItems.length, 'prompt'), plural(s.workflows, 'workflow')];
    let extra = '';
    if (s.look) extra += ` · <i class="sd look"></i>${s.look} ${s.look === 1 ? 'needs' : 'need'} a look`;
    if (s.bad) extra += ` · <i class="sd bad"></i>${s.bad} couldn’t read`;
    if (s.ok) extra += ` · <span class="okc">✓</span> ${s.ok} double-checked`;
    if (s.fresh) extra += ` · ${s.fresh} not checked yet${S.settings.hasKey ? '' : ' <button class="link" data-act="settings">add a key</button>'}`;
    return `<footer class="stats"><span>${bits.join(' · ')}<span class="sx">${extra}</span></span>
      <span class="keys"><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> move <kbd>↵</kbd> open <kbd>Esc</kbd> close</span></footer>`;
  }
  function StartView() {
    if (S.view === 'scanning') {
      const evt = S.scan ? S.scan.evt : null;
      return `<div class="start"><div class="start-mark" aria-hidden="true">{ }</div><h1>Scanning ${esc(projectName())}</h1>
        <div class="reading"><span id="reading-text">${esc(L.progressText(evt) || 'Starting the scan…')}</span><div class="prog" role="progressbar" aria-label="Scan progress"><i id="reading-bar"></i></div></div>
        <p class="reading-file" id="reading-file"></p>
        <p class="start-note">Reading only. Nothing in your project is changed.</p>
        <button class="btn" data-act="cancel">Cancel</button></div>`;
    }
    if (S.root && S.scanError) {
      return `<div class="start"><div class="start-mark" aria-hidden="true">{ }</div><h1>The scan stopped</h1>
        <p>${esc(S.scanError)} Nothing in your project was changed.</p>
        <div class="start-acts"><button class="btn primary big" data-act="scan">Scan again</button><button class="btn big" data-act="open-folder">Open another folder…</button></div></div>`;
    }
    const recents = (S.recents || []).slice(0, 6);
    const list = recents.length
      ? `<div class="recents"><h2>Recent</h2>${recents.map((r) => `<button class="recent" data-act="open-recent" data-root="${esc(r.root)}"${r.missing ? ' disabled' : ''} title="${esc(r.root)}"><span class="rn">${esc(r.name || L.projectName(r.root))}</span><code class="rp">${esc(r.root)}</code><span class="rw">${esc(r.missing ? 'folder not found' : L.timeAgo(r.lastScan))}</span></button>`).join('')}</div>`
      : '';
    return `<div class="start"><div class="start-mark" aria-hidden="true">{ }</div><h1>Open a project folder</h1>
      <p>Iris finds the prompts your code sends to AI and maps how they are organized. Nothing in your project is changed until you save an edit.</p>
      <button class="btn primary big" id="open-folder" data-act="open-folder">Open a project folder <kbd>Ctrl O</kbd></button>${list}</div>`;
  }
  function MapView() {
    if (S.view !== 'map' || !S.model) return StartView();
    if (S.browse === 'overview') return Overview();
    if (!S.model.promptItems.length && S.browse !== 'details' && S.model.detailItems.length) {
      return `<div class="start"><h1>No prompt text recovered</h1><p>The scan found ${plural(S.model.detailItems.length, 'result')} to review. Open Scan details to see what could not be read and any prompts in test files.</p><button class="btn" data-act="browse" data-browse="details">Open scan details</button></div>`;
    }
    if (!S.model.items.length) {
      const files = S.inv && S.inv.stats ? S.inv.stats.files : 0;
      return `<div class="start"><div class="start-mark" aria-hidden="true">{ }</div><h1>No prompts found</h1>
        <p>Iris read ${plural(files || 0, 'file')} in ${esc(projectName())} and found no code that sends a prompt to an AI model. It reads Python, JavaScript and TypeScript.</p>
        <div class="start-acts"><button class="btn big" data-act="scan">Scan again</button><button class="btn big" data-act="open-folder">Open another folder…</button></div></div>`;
    }
    if (S.browse === 'all') return Library();
    return `<div class="scroller" id="scroller">${Board()}</div><div class="edge-r" aria-hidden="true"></div>${Stats()}`;
  }

  function libraryRows() {
    const groups = M.libraryGroups(S.model, S.libraryQuery);
    return groups.map((g) => `<section class="lane library-group" aria-label="${esc(g.name)}"><h2 class="lane-k">${esc(g.name)}</h2>${g.items.map((it) => `<button class="node library-row st-${M.itemState(it)}${M.isPossibleDiscovery(it.call) ? ' possible-prompt' : ''}${S.sel === it.id ? ' sel' : ''}" data-act="open" data-id="${esc(it.id)}" data-ids="${esc(it.id)}" aria-pressed="${S.sel === it.id}" data-tip="${esc(nodeTip(it))}"><span class="nm">${esc(it.name)}</span><span class="excerpt">${esc(M.firstLine(it.call, 100) || 'Exact prompt text still needs review.')}</span>${M.discoveryOf(it.call) ? `<span class="library-discovery-status">${M.isPossibleDiscovery(it.call) ? 'Possible prompt · review needed' : 'Claude found · source checked'}</span>` : ''}<span class="dot" aria-hidden="true"></span></button>`).join('')}</section>`).join('') || '<p class="library-empty">No prompts match your search.</p>';
  }
  function Library() {
    return `<div class="library-search"><label for="library-q">Find a prompt</label><input id="library-q" type="search" placeholder="Search names or prompt text…" value="${esc(S.libraryQuery)}"></div><div class="scroller library-list" id="scroller">${libraryRows()}</div>${Stats()}`;
  }

  function DiscoveryNotice() {
    const coverage = M.discoveryCoverage(S.inv);
    if (!coverage) return '';
    const complete = coverage.state === 'complete';
    const title = complete ? `Claude reviewed ${coverage.reviewedFiles} of ${plural(coverage.totalFiles, 'source file')}`
      : coverage.state === 'disabled' ? 'Claude discovery is off'
        : coverage.state === 'reused' ? 'Saved text checked · full discovery needs a rescan'
          : coverage.state === 'partial' ? 'Claude discovery is incomplete' : 'Claude discovery could not finish';
    const summary = `${coverage.reviewedFiles} of ${plural(coverage.totalFiles, 'source file')}, ${coverage.reviewedChunks} of ${plural(coverage.totalChunks, 'section')} reviewed`;
    const message = coverage.message || (coverage.state === 'disabled' ? S.settings.hasKey ? 'Turn on Claude discovery in Settings to review unfamiliar AI integrations.' : 'Add an Anthropic API key in Settings to let Claude find prompts. The code scanner’s results are shown below.' : coverage.contextLimited ? 'Source sections were reviewed with bounded surrounding context. Unsupported files and runtime-only behavior can still need review.' : complete ? 'Source checks follow Claude’s findings. Runtime behavior has not been observed.' : 'The code scanner’s results and completed discoveries are shown below.');
    return `<aside class="discovery-coverage ${complete ? 'complete' : 'incomplete'}" aria-label="Claude discovery coverage"><details><summary>${esc(title)}</summary><p>${esc(summary)}${coverage.cachedChunks ? ` · ${plural(coverage.cachedChunks, 'section')} reused from cache` : ''}</p><p>${esc(message)}</p>${coverage.files.length ? `<ul>${coverage.files.map((f) => `<li><code>${esc(f.file)}</code> · ${esc(f.state || 'not reviewed')}${f.message ? ` — ${esc(f.message)}` : ''}</li>`).join('')}</ul>` : ''}</details>${!complete || coverage.contextLimited ? `<p class="discovery-coverage-note">${esc(message)}</p>` : ''}${coverage.state === 'disabled' ? '<button class="link" data-act="settings">Set up Claude discovery</button>' : ''}${coverage.state === 'reused' ? '<button class="link" data-act="scan">Rescan with Claude</button>' : ''}</aside>`;
  }

  function Overview() {
    const overview = S.model.overview;
    const excerpt = (job) => job.summary ? `<p class="overview-summary" title="${S.inv.discovery && S.inv.discovery.state === 'reused' ? 'Claude’s earlier summary. Rescan to refresh.' : 'Claude’s summary, separate from the exact prompt text.'}">${esc(job.summary)}${S.inv.discovery && S.inv.discovery.state === 'reused' ? '<span>Earlier summary · rescan to refresh</span>' : ''}</p>` : `<p class="overview-description">${job.excerpt ? `“${esc(job.excerpt)}”` : 'The message is filled in while your app runs.'}</p>`;
    const shared = (job) => job.sharedWith.length ? `<p class="overview-shared">Shares prompt text with ${plural(job.sharedWith.length, 'other job')}</p>` : '';
    const openButton = (id, name, classes, ids = [id]) => `<button type="button" class="${classes} node${ids.includes(S.sel) ? ' sel' : ''}" data-act="open" data-id="${esc(id)}" data-ids="${esc(ids.join(' '))}" aria-label="Open ${esc(name)}"><span class="nm">${esc(name)}</span></button>`;
    const flows = overview.sequences.map((job) => `<article class="overview-job overview-sequence"><header><h2>${esc(job.name)}</h2><span>${plural(job.steps.length, 'connected step')}</span></header>${excerpt(job)}<ol class="overview-steps" aria-label="Steps in code order">${job.steps.map((step, i) => `<li><span class="overview-step-number">Step ${i + 1}</span>${openButton(step.callIds[0], step.name, 'overview-step', step.callIds)}</li>`).join('')}</ol>${shared(job)}</article>`).join('');
    const requests = overview.requests.map((job) => `<article class="overview-job overview-request">${openButton(job.callIds[0], job.name, 'overview-job-open')}${excerpt(job)}${job.callIds.length > 1 ? `<details class="overview-variants"><summary>${plural(job.callIds.length, job.image ? 'prompt' : 'request')} in this job</summary>${job.callIds.map((id, i) => openButton(id, job.image ? S.model.byId.get(id).name : `Request ${i + 1}`, 'overview-variant')).join('')}</details>` : ''}${shared(job)}</article>`).join('');
    const connections = overview.connections.length ? `<details class="overview-section overview-dataflow overview-extra"><summary>How AI jobs pass results · ${plural(overview.connections.length, 'connection')}</summary><p class="overview-section-note">“Feeds” follows a result through code. Possible connections still need review.</p>${overview.connections.map((e) => `<div class="result-link${e.kind === 'ai-inferred' ? ' possible-connection' : ''}">${openButton(e.from, S.model.byId.get(e.from).name, 'result-source')}<span>${e.kind === 'ai-inferred' ? 'Possible connection' : e.certainty === 'possible' ? 'may feed' : 'feeds'} →</span>${openButton(e.to, S.model.byId.get(e.to).name, 'result-target')}</div>`).join('')}</details>` : '';
    const possible = overview.possible.length ? `<details class="overview-section overview-possible overview-extra"><summary>${plural(overview.possible.length, 'possible prompt')} to review</summary><p class="overview-section-note">Claude found these candidates. Their model use or exact text could not be fully confirmed.</p>${overview.possible.map((it) => openButton(it.id, it.name, 'overview-candidate')).join('')}</details>` : '';
    const unconfirmed = overview.definitions.length ? `<details class="overview-unconfirmed"><summary>${plural(overview.definitions.length, 'prompt definition')} whose use is unconfirmed</summary><p>These are written in the code. This scan could not establish which AI request uses them.</p>${overview.definitions.map((it) => openButton(it.id, it.name, 'overview-definition')).join('')}</details>` : '';
    const review = overview.reviewCount ? `<p class="overview-review"><button class="link" data-act="browse" data-browse="details">${plural(overview.reviewCount, 'scan item')} to review</button> · Some prompts may be missing.</p>` : '';
    return `<div class="scroller overview-scroller" id="scroller"><div class="overview-content"><p class="overview-lead"><strong>${plural(overview.jobs.length, 'AI job')}</strong> · ${plural(overview.requestCount, 'model input')}${overview.jobs.length ? '' : ' · No jobs confirmed yet'}</p>${flows ? `<section class="overview-section"><h2 class="overview-section-title">Jobs with connected steps</h2><p class="overview-section-note">The code runs these steps in this order.</p><div class="overview-sequences">${flows}</div></section>` : ''}${requests ? `<section class="overview-section"><h2 class="overview-section-title">${flows ? 'Other AI jobs' : 'AI jobs'}</h2><div class="overview-independent">${requests}</div></section>` : ''}${connections}${review}${possible}${unconfirmed}<details class="overview-evidence"><summary>How this overview was made</summary><p>Claude’s titles and summaries explain discovered model inputs. Quoted excerpts preserve recovered prompt text. Other titles come from code functions or known model inputs. Ordered steps show call order. Links labelled “feeds” follow code-traced model outputs; possible connections are Claude’s suggestions. Source checks confirm text locations, not observed runtime behavior.</p></details></div></div><footer class="stats overview-stats"><span>Choose a job to read its prompt</span><button class="link" data-act="browse" data-browse="all">Read all prompt text</button></footer>`;
  }

  // Board geometry: the lane header column and the step column width. Full screen, the columns
  // share the width (within card limits); beside the panel they take the narrowest card width.
  // --bw (the whole board's width beside the panel) lets wide screens show it all.
  const BOARD = { lane: 28, laneSplit: 24, min: 250, split: 232, max: 340, maxWide: 340, gap: 24, padR: 28 };
  function layoutBoard() {
    const sc = $('#scroller');
    const board = $('#map .board');
    if (!sc || !board) return;
    const split = document.body.classList.contains('split');
    const wide = innerWidth >= 2200;
    const cols = Number(board.dataset.cols) || 1;
    const lane = split && !wide ? BOARD.laneSplit : BOARD.lane;
    let colw = split && !wide ? BOARD.split : BOARD.min;
    if (split && !wide) colw = Math.max(204, Math.min(BOARD.split, Math.floor((sc.clientWidth - lane - BOARD.padR) / 2)));
    if (!split) colw = Math.max(BOARD.min, Math.min(wide ? BOARD.maxWide : BOARD.max, Math.floor((sc.clientWidth - lane - BOARD.padR) / cols)));
    board.style.setProperty('--cols', String(cols));
    board.style.setProperty('--colw', `${colw}px`);
    board.style.setProperty('--lanew', `${lane}px`);
    board.style.setProperty('--gap', `${BOARD.gap}px`);
    board.style.setProperty('--vieww', `${Math.max(150, sc.clientWidth - lane - BOARD.padR)}px`);
    $('#shell').style.setProperty('--bw', `${BOARD.lane + cols * BOARD.min + BOARD.padR + 24}px`);
    // a workflow's "fn() · n steps" line that doesn't fit goes on two lines, and then every
    // workflow's does, so the lane headers stay alike
    const metas = $$('#map .lane.wf .lane-m');
    metas.forEach((el) => el.classList.remove('two'));
    if (metas.some((el) => el.scrollWidth > el.clientWidth + 1)) metas.forEach((el) => el.classList.add('two'));
    edges();
  }
  // Quiet edge cues: a fade at the right while more columns are off to the side, and a rule
  // beside the lane headers once the board is scrolled sideways.
  function edges() {
    const sc = $('#scroller');
    const m = $('#map');
    if (!sc || !m) return;
    m.classList.toggle('more-r', sc.scrollLeft + sc.clientWidth < sc.scrollWidth - 2);
    m.classList.toggle('scrolled-x', sc.scrollLeft > 1);
    m.classList.toggle('scrolled-y', sc.scrollTop > 1);
    m.style.setProperty('--sbw', `${sc.offsetWidth - sc.clientWidth}px`);
    m.style.setProperty('--sbh', `${sc.offsetHeight - sc.clientHeight}px`);
  }
  function renderMap() {
    const m = $('#map');
    const old = $('#scroller');
    const top = old ? old.scrollTop : 0;
    const left = old ? old.scrollLeft : 0;
    m.innerHTML = (S.view === 'map' ? DiscoveryNotice() : '') + MapView();
    m.classList.toggle('has-board', Boolean($('#scroller')));
    if (S.view === 'map' && S.browse !== 'all') layoutBoard();
    if (S.view === 'scanning') updateReading();
    markNodes();
    if (S.reveal) {
      S.reveal = false;
      $$('#map .node').forEach((n, i) => { n.classList.add('appear'); n.style.animationDelay = `${Math.min(i * 24, 900)}ms`; });
    }
    const sc = $('#scroller');
    if (sc) {
      sc.scrollTop = top;
      sc.scrollLeft = left;
      sc.addEventListener('scroll', edges, { passive: true });
      edges();
    }
  }
  function markNodes() {
    const ed = editedIds();
    for (const n of $$('#map .node')) {
      const ids = n.dataset.ids.split(' ');
      n.classList.toggle('edited', ids.some((i) => ed.has(i)));
      n.classList.toggle('cur', S.kbd && Boolean(S.cur) && ids.includes(S.cur) && !S.sel);
    }
  }
  function editedIds() {
    const out = new Set();
    if (!S.edits.size || !S.model) return out;
    for (const it of S.model.items) {
      if (it.kind !== 'call') continue;
      for (const { seg } of L.segmentsOf(it.call)) if (seg.type === 'text' && seg.source && S.edits.has(L.pieceKey(seg.source))) { out.add(it.id); break; }
    }
    return out;
  }

  // ---------------------------------------------------------------- the prompt panel
  function Tok(seg, cls) {
    const label = String(seg.label || seg.expr || 'value').replace(/[_\.]+/g, ' ').replace(/\s+/g, ' ').replace(/^./, (c) => c.toUpperCase());
    const short = label.length <= 40 ? label : String(seg.label || label.slice(0, 38) + '…');
    const words = seg.origin === 'template-var' ? 'Filled in by the framework from the template variable' : 'Filled in by your code';
    return `<span class="tok${cls ? ' ' + cls : ''}" tabindex="0" contenteditable="false" aria-label="Filled in by your app: ${esc(short)}" data-tip="${esc(`${words}: <code>${esc(seg.expr)}</code>`)}">${esc(short)}</span>`;
  }
  function Dyn(seg, cls) {
    return `<span class="dyn${cls ? ' ' + cls : ''}" contenteditable="false" tabindex="0" data-tip="${esc(`Comes from <code>${esc(seg.expr)}</code>`)}">Filled in while your app runs: ${esc(plainReason(seg))}</span>`;
  }
  function sharedTip(ids) {
    const names = [...ids].map((id) => (item(id) || {}).name).filter(Boolean);
    return `Also used in ${plural(names.length, 'other prompt')}: ${names.map(esc).join(', ')}. Editing it changes ${names.length === 1 ? 'that one' : 'them'} too.`;
  }
  // Splits a prompt into numbered lines. opts.override(pi, si, seg) may return HTML for one segment.
  function buildLines(call, opts = {}) {
    const pieces = L.piecesOf(call, S.locks);
    const out = [];
    let n = 0;
    ((call.prompt && call.prompt.parts) || []).forEach((part, pi) => {
      out.push({ sec: M.readableSectionLabel(part), role: part.role });
      let cur = [];
      let meta = { shared: new Set(), chg: false };
      let any = false;
      const flush = () => { out.push({ n: ++n, html: cur.join(''), shared: meta.shared, chg: meta.chg }); cur = []; meta = { shared: new Set(), chg: false }; any = true; };
      (part.segments || []).forEach((seg, si) => {
        const ov = opts.override && opts.override(pi, si, seg);
        if (ov != null) { cur.push(ov); return; }
        if (seg.type === 'placeholder') { cur.push(Tok(seg)); return; }
        if (seg.type === 'dynamic') { cur.push(Dyn(seg)); return; }
        const piece = L.pieceAt(pieces, seg, pi, si);
        const why = M.isPossibleDiscovery(call) ? 'This possible prompt needs review before it can be edited.' : readonlyWhy(seg, piece);
        const writable = !why && piece;
        const editable = !opts.readonly && S.editing && writable;
        const e = writable ? S.edits.get(piece.key) : null;
        const value = e ? e.value : L.shownValue(piece, seg);
        const lines = String(value).split('\n');
        const orig = String(seg.value).split('\n');
        lines.forEach((pc, i) => {
          for (const id of seg.sharedBy || []) if (id !== call.id) meta.shared.add(id);
          if (e && pc !== orig[i]) meta.chg = true;
          cur.push(editable
            ? `<span class="t" contenteditable="plaintext-only" spellcheck="false" data-k="${esc(piece.key)}" data-pl="${pi}:${si}" data-i="${i}">${esc(pc)}</span>`
            : `<span class="t ${writable ? 'view' : 'ro'}"${opts.readonly || writable ? '' : ` data-tip="${esc('Can’t be edited here: ' + esc(why || ''))}"`}>${esc(pc)}</span>`);
          if (i < lines.length - 1) flush();
        });
      });
      if (cur.length || !any) flush();
    });
    return out;
  }
  function Lines(lines) {
    return lines.map((l) => {
      if (l.sec) return `<div class="sec"><span class="g"></span><span class="sl">${esc(l.sec)}</span></div>`;
      const sh = l.shared && l.shared.size;
      return `<div class="ln${l.chg ? ' chg' : ''}${sh ? ' shr' : ''}"><span class="g"${sh ? ` data-tip="${esc(sharedTip(l.shared))}"` : ''}>${l.n}</span><span class="c">${l.html || ''}</span></div>`;
    }).join('');
  }
  function promptEditState(it) {
    if (!it || it.kind !== 'call') return { editableFiles: [], sourceFiles: it && it.file ? [it.file] : [], reason: 'This scan result has no editable prompt text.' };
    const sources = M.promptSourceFiles(it.call, S.locks);
    const editableFiles = sources.editableFiles.filter((file) => !fileChanged(file));
    if (editableFiles.length) return { ...sources, editableFiles, reason: '' };
    const pieces = L.piecesOf(it.call, S.locks);
    const text = L.segmentsOf(it.call).find(({ seg }) => seg.type === 'text');
    const reason = M.isPossibleDiscovery(it.call) ? 'This possible prompt needs review before it can be edited.'
      : text ? readonlyWhy(text.seg, L.pieceAt(pieces, text.seg, text.part, text.index)) || 'Iris cannot write this text back exactly.'
        : 'This prompt is filled in while your app runs. No editable text was found in the code.';
    return { ...sources, editableFiles, sourceFiles: sources.sourceFiles.length ? sources.sourceFiles : [it.file], reason };
  }
  function EditSourceStrip(it) {
    const state = promptEditState(it);
    const dirty = dirtyEdits();
    const reviewMode = S.pane === 'diff';
    const files = reviewMode ? [...new Set(dirty.map((edit) => edit.file))] : state.editableFiles.length ? state.editableFiles : state.sourceFiles;
    const fileList = files.map((file) => `<code class="source-destination" title="${esc(S.root)} / ${esc(file)}">${esc(file)}</code>`).join('<span class="source-file-separator" aria-hidden="true">·</span>');
    const label = reviewMode ? 'Save targets' : state.editableFiles.length ? 'Edits save to' : 'Source';
    const edit = state.editableFiles.length && S.pane === 'prompt' && !S.editing
      ? `<button class="btn ${dirty.length ? 'quiet' : 'primary'} source-edit-button" data-act="edit-prompt"${S.saving ? ' disabled' : ''}>Edit prompt</button>` : '';
    const message = state.editableFiles.length ? '' : state.reason;
    return `<div class="prompt-source-strip" aria-label="Linked codebase and save destination"><div class="source-link-info"><span class="source-codebase" title="${esc(S.root)}">Codebase · <strong>${esc(projectName())}</strong></span><div class="source-files"><span>${label}</span>${fileList}</div>${message ? `<p class="source-edit-note">${esc(message)}</p>` : ''}</div>${edit}</div>`;
  }
  function editorFocused() { return Boolean(S.sel) && (S.editing || S.pane === 'diff'); }
  function finishEdit() {
    if (S.saving) return;
    S.editing = false;
    S.pane = 'prompt';
    renderPanel();
    requestAnimationFrame(layoutBoard);
    const edit = $('.source-edit-button');
    if (edit) edit.focus({ preventScroll: true });
  }
  function Header(it) {
    const step = it.step;
    const g = it.group;
    const where = it.kind === 'call' && M.isPossibleDiscovery(it.call) ? 'Possible prompt · needs review' : g.kind === 'flow' ? `${esc(g.name)} <span class="dim">· step ${step.no} of ${step.count}</span>` : it.call && it.call.sourceOnly ? 'Text found in your code' : '';
    let versions = '';
    if (step.items.length > 1) {
      const names = step.items.map((v) => v.provider);
      versions = `<span class="vers" role="group" aria-label="Calls in this step">${step.items.map((v, k) => {
        const label = names.filter((x) => x === v.provider).length > 1 ? `${v.provider} ${k + 1}` : v.provider;
        return `<button class="${v.id === it.id ? 'on' : ''}" data-act="open" data-id="${esc(v.id)}">${esc(label)}</button>`;
      }).join('')}</span>`;
    }
    let meta;
    if (it.kind === 'issue') meta = `<span>${esc(L.issueTitle(it.issue.kind).toLowerCase())}</span>`;
    else {
      const c = it.call;
      meta = c.sourceOnly ? '<span>Source definition</span>' : `<span>${esc(it.provider)} · ${c.model && c.model.value ? esc(c.model.value) : '<span class="dim">model not named</span>'}</span>`;
    }
    const fn = step.fn ? `<code class="fn">${esc(step.fn)}()</code>` : '';
    if (editorFocused()) return `<div class="ph editor-heading"><div class="editor-heading-top"><span>${S.pane === 'diff' ? 'Review changes' : 'Edit prompt'}</span><button class="x" data-act="finish-edit" aria-label="Close editor"${S.saving ? ' disabled' : ''}>×</button></div><h1 id="prompt-title">${esc(it.name)}</h1>${EditSourceStrip(it)}</div>`;
    const attention = it.kind === 'issue' || (it.kind === 'call' && (M.isPossibleDiscovery(it.call) || ['bad', 'look', 'error', 'pending'].includes(M.callState(it.call))));
    const status = `<p id="ph-status">${statusHtml(it)}</p>`;
    return `<div class="ph">
      <div class="ph-1"><h1 id="prompt-title">${esc(it.name)}</h1><span class="gap"></span>
        <button class="x" data-act="close" aria-label="Close (Esc)"><kbd>Esc</kbd></button></div>
      ${where ? `<p class="ph-wf">${where}</p>` : ''}${attention ? status : ''}${versions}${EditSourceStrip(it)}<details class="prompt-origin"><summary>Code details</summary>${attention ? '' : status}<div class="ph-2">${meta}<span class="gap"></span>${fn}<span class="source-callsite-label">${it.kind === 'issue' ? 'Found at' : it.call.sourceOnly ? 'Defined in' : 'Used in'}</span><span class="file" title="${esc(it.file)}, line ${it.line}">${esc(it.file)}:${it.line}</span></div>${it.kind === 'call' ? `<p>Claude’s explanations are separate from source text. Source checks confirm the text location; model use can still need review.</p><p>${S.settings.hasKey ? '<button class="link" data-act="check">Check with Claude</button>' : '<button class="link" data-act="settings">Set up an independent check</button>'}</p>` : ''}</details></div>`;
  }
  function UnreadBody(it) {
    if (it.kind === 'issue') {
      const i = it.issue;
      return `<div class="unread"><i aria-hidden="true"></i><div><h3>${esc(L.issueTitle(i.kind))}</h3><p>${esc(i.message || '')}</p><p class="dim"><code>${esc(i.file)}:${i.line}</code></p></div></div>`;
    }
    const c = it.call;
    const dir = L.dirname(c.file);
    const issue = (S.inv.issues || []).find((x) => x.callId === c.id) || (S.inv.issues || []).find((x) => x.file === c.file && M.UNREAD_KINDS.has(x.kind)) || (S.inv.issues || []).find((x) => dir && L.dirname(x.file) === dir && M.UNREAD_KINDS.has(x.kind));
    return `<div class="unread"><i aria-hidden="true"></i><div><h3>Couldn’t read this prompt</h3>
      <p>There is an AI call at <code>${esc(c.file)}:${c.line}</code>. ${esc(sentence(L.unresolvedWords(c)))}</p>
      ${issue ? `<p class="dim">${esc(sentence(issue.message || L.issueTitle(issue.kind)))} <code>${esc(issue.file)}:${issue.line}</code></p>` : ''}</div></div>`;
  }
  function PromptBody(it) {
    if (it.kind === 'issue') return UnreadBody(it);
    if (!it.call.prompt.parts.length) return DiscoveryContext(it) + (M.isPossibleDiscovery(it.call) ? '<div class="unread"><div><h3>Exact prompt text needs review</h3><p>This candidate stays visible, but Iris could not recover its exact text. Editing is disabled.</p></div></div>' : UnreadBody(it));
    const note = it.call.sourceOnly ? '<p class="template-notice">This text is defined in your code. Your app may replace it with saved settings or runtime values. Its use in an AI request is not confirmed.</p>' : '';
    const local = !it.call.sourceOnly && it.call.prompt.parts.some((p) => p.segments.some((s) => s.type === 'dynamic' || s.type === 'placeholder'))
      ? (S.inv.templates || []).filter((t) => t.file === it.file) : [];
    const related = local.length ? `<details class="source-links"><summary>Other prompt text in this file</summary>${local.map((t) => `<button class="link" data-act="open" data-id="${esc(t.id)}">${esc(t.name)}</button>`).join('')}</details>` : '';
    const shared = new Set(L.segmentsOf(it.call).flatMap(({ seg }) => seg.sharedBy || [])); shared.delete(it.id);
    const warning = S.editing && shared.size ? `<p class="shared-edit-note">Some text is shared with ${plural(shared.size, 'other prompt')}. Editing it changes that shared text everywhere it is used.</p>` : '';
    const values = it.call.prompt.parts.some((p) => p.segments.some((s) => s.type !== 'text')) ? '<p class="value-help">Highlighted values are filled in by your app and stay in place.</p>' : '';
    const conditions = (it.call.analysis && it.call.analysis.conditions || []).map((c) => `<code>${esc(c.expr)}</code> is ${c.value ? 'true' : 'false'}`).join(' and ');
    if (S.editing) return `${conditions ? `<p class="editor-condition">This version: ${conditions}</p>` : ''}${warning}<div class="ed-surf" aria-label="Prompt text">${Lines(buildLines(it.call))}</div>${values}`;
    const discovery = DiscoveryContext(it);
    const context = PromptContext(it);
    return `${note}${discovery}<div class="ed-surf" aria-label="Exact prompt text">${Lines(buildLines(it.call))}</div>${values}${context ? `<details class="prompt-more"><summary>When this runs and what it affects</summary>${context}</details>` : ''}${related}`;
  }

  function DiscoveryContext(it) {
    const discovery = M.discoveryOf(it.call);
    if (!discovery) return '';
    const possible = M.isPossibleDiscovery(it.call);
    const reason = discovery.reason ? `<p>${esc(discovery.reason)}</p>` : '';
    const reused = S.inv.discovery && S.inv.discovery.state === 'reused';
    const summary = discovery.summary ? `<div class="discovery-explanation"><h3>What it does <span>· ${reused ? 'Claude’s earlier summary' : 'Claude’s summary'}</span></h3><p>${esc(discovery.summary)}</p>${reused ? '<p class="discovery-source-note">Text was rechecked after saving. Rescan to refresh Claude’s explanation.</p>' : ''}</div>` : '';
    const note = possible ? `<p class="discovery-candidate-note">${discovery.sourceChecked === true ? 'Its source text was matched, but Claude marked its model use as uncertain.' : 'Iris could not fully verify this candidate against the source.'} It stays visible for review. Editing is disabled.</p>` : '<p class="discovery-source-note">Claude identified this model input. Iris checked its text against the source code.</p>';
    const evidence = Array.isArray(discovery.evidence) ? discovery.evidence.filter((e) => e && typeof e.file === 'string') : [];
    return `<section class="prompt-discovery${possible ? ' possible' : ''}" aria-label="Claude discovery">${summary}${possible ? note : ''}<details class="discovery-evidence"><summary>Discovery details</summary>${possible ? '' : note}${reason}${evidence.length ? `<ul>${evidence.map((e) => `<li><code>${esc(e.file)}:${esc(e.line)}</code>${e.reason ? ` — ${esc(e.reason)}` : ''}</li>`).join('')}</ul>` : ''}</details></section>`;
  }

  function PromptContext(it) {
    const analysis = it.call.analysis || {};
    const conditions = (analysis.conditions || []).map((c) => `<span><code>${esc(c.expr)}</code> is ${c.value ? 'true' : 'false'}</span>`);
    const when = conditions.length ? `<p class="prompt-conditions"><strong>This version is used when</strong> ${conditions.join(' and ')}</p>` : '';
    const downstream = analysis.downstream || [];
    const key = (p) => p.map((s) => `${s.file}:${s.line}:${s.input}`).join('/');
    const paths = downstream.filter((d) => !downstream.some((other) => other.path.length > d.path.length && key(other.path).startsWith(key(d.path) + '/')));
    const image = paths.length ? `<div class="prompt-impact"><h3>What this prompt affects</h3>${analysis.polarity === 'negative' ? '<p>Describes what the image should avoid.</p>' : analysis.polarity === 'positive' ? '<p>Describes what the image should contain.</p>' : ''}${paths.map((d) => `<ol class="impact-path" aria-label="Linked image steps">${d.path.map((step) => `<li title="${esc(step.file)}:${step.line} · ${esc(step.input)}">${esc(step.name)}</li>`).join('')}</ol>`).join('')}</div>` : analysis.kind === 'model-input' ? '<p class="prompt-flow-note">This text enters the image model’s text encoder. No later workflow link could be confirmed.</p>' : '';
    const incoming = S.model.connections.filter((e) => e.to === it.id);
    const outgoing = S.model.connections.filter((e) => e.from === it.id);
    const link = (id, words) => `<p>${words} <button class="link" data-act="open" data-id="${esc(id)}">${esc(S.model.byId.get(id).name)}</button></p>`;
    const dependencies = incoming.length || outgoing.length ? `<div class="prompt-dependencies"><h3>Connected AI steps</h3>${incoming.map((e) => link(e.from, e.kind === 'ai-inferred' ? 'Possible connection from' : e.certainty === 'possible' ? 'May use output from' : 'Uses output from')).join('')}${outgoing.map((e) => link(e.to, e.kind === 'ai-inferred' ? 'Possible connection to' : e.certainty === 'possible' ? 'Output may feed' : 'Output feeds')).join('')}</div>` : '';
    const limit = analysis.branchLimit ? '<p class="prompt-flow-note">This input has many branches. Some remaining alternatives are marked as runtime values.</p>' : '';
    return when + image + dependencies + limit;
  }

  // ---------------------------------------------------------------- review diff
  function dirtyEdits() {
    return [...S.edits.values()].filter((e) => e.value !== e.original);
  }
  async function review() {
    const dirty = dirtyEdits();
    if (!dirty.length) return;
    S.pane = 'diff';
    S.diff = { loading: true, files: [] };
    renderPanel();
    const byFile = new Map();
    for (const e of dirty) { if (!byFile.has(e.file)) byFile.set(e.file, []); byFile.get(e.file).push(e); }
    const files = [];
    for (const [file, list] of byFile) {
      const entry = { file, hunks: [], fallbacks: [], error: null, changed: false, add: 0, del: 0 };
      files.push(entry);
      const r = M.regionFor(list);
      try {
        const res = await rc.readSource(S.root, file, r.startLine, r.endLine);
        if (res && res.sha256) S.shaSeen.set(file, res.sha256);
        if (fileChanged(file)) { entry.changed = true; continue; }
        const nl = list.find((e) => e.source.literal && e.source.literal.newline);
        const view = L.makeView(res, nl ? (nl.source.literal.newline === '\r\n' ? 2 : 1) : null);
        const d = M.regionDiff(view, list);
        entry.hunks = M.hunksOf(d.rows, 3);
        entry.fallbacks = d.fallbacks;
        entry.add = d.rows.filter((x) => x.type === 'add').length;
        entry.del = d.rows.filter((x) => x.type === 'del').length;
      } catch (err) {
        entry.error = errText(err);
      }
    }
    if (S.pane !== 'diff') return;
    S.diff = { loading: false, files };
    renderPanel();
  }
  function runsHtml(runs, text) {
    if (!runs) return esc(text) || ' ';
    return runs.map((r) => (r.changed ? `<mark>${esc(r.text)}</mark>` : esc(r.text))).join('') || ' ';
  }
  function DiffBody() {
    const head = '<div class="sub-h"><h2>Review diff</h2><span class="dim">Exactly what Save writes into your source</span><span class="gap"></span><button class="btn quiet small" data-act="back">Back to editing</button></div>';
    if (!S.diff || S.diff.loading) return `${head}<p class="dim">Reading your files…</p>`;
    let out = '';
    for (const f of S.diff.files) {
      let body = '';
      if (f.error) body = `<p class="df-note bad">Couldn’t read ${esc(f.file)}: ${esc(f.error)}.</p>`;
      else if (f.changed) body = `<p class="df-note bad">${esc(f.file)} changed since the scan, so Save would refuse it. Scan again, then make your edit.</p>`;
      for (const h of f.hunks) {
        body += `<div class="hh">@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@</div>`;
        for (const r of h.rows) {
          const cls = r.type === 'del' ? 'del' : r.type === 'add' ? 'add' : 'ctx';
          const sign = r.type === 'del' ? '-' : r.type === 'add' ? '+' : '';
          body += `<div class="dl ${cls}"><span class="o">${r.type === 'add' ? '' : r.oldLine}</span><span class="n">${r.type === 'del' ? '' : r.newLine}</span><span class="s">${sign}</span><span class="c">${runsHtml(r.runs, r.text)}</span></div>`;
        }
      }
      for (const p of f.fallbacks) {
        // the code can't be previewed exactly here, so show the text the program will send (lines of the text, not of the file)
        body += `<p class="df-note">Iris works out the exact code for this change when you save${p.source.line ? ` (the text starts on line ${p.source.line})` : ''}. The text your program will send:</p>`;
        for (const h of M.hunksOf(L.lineDiff(p.original.split('\n'), p.value.split('\n'), 1), 2)) {
          for (const r of h.rows) {
            const cls = r.type === 'del' ? 'del' : r.type === 'add' ? 'add' : 'ctx';
            const sign = r.type === 'del' ? '-' : r.type === 'add' ? '+' : '';
            body += `<div class="dl ${cls} txt"><span class="o"></span><span class="n"></span><span class="s">${sign}</span><span class="c">${runsHtml(r.runs, r.text)}</span></div>`;
          }
        }
      }
      const counts = f.hunks.length ? `<span class="plus">+${f.add}</span><span class="minus">−${f.del}</span>` : '';
      out += `<div class="df"><div class="df-h"><code>${esc(f.file)}</code><span class="gap"></span>${counts}</div><div class="df-b">${body}</div></div>`;
    }
    const shared = new Set();
    for (const e of dirtyEdits()) {
      const call = sourceRecords(S.inv).find((c) => c.id === e.callId);
      const seg = call && call.prompt.parts[e.part] && call.prompt.parts[e.part].segments[e.index];
      for (const id of (seg && seg.sharedBy) || []) if (id !== e.callId) shared.add(id);
    }
    const note = shared.size ? `<p class="shared-note">This text is also used in ${plural(shared.size, 'other prompt')}, so ${shared.size === 1 ? 'it changes' : 'they change'} too.</p>` : '';
    return head + out + note;
  }

  // ---------------------------------------------------------------- compare the two readings
  function compareLines(part, runs, side) {
    const out = [`<div class="sec"><span class="g"></span><span class="sl">${esc(part ? M.sectionLabel(part) : 'No part here')}</span></div>`];
    if (!part) return out.join('');
    let n = 0;
    let cur = '';
    const flush = () => { out.push(`<div class="ln"><span class="g">${++n}</span><span class="c">${cur}</span></div>`); cur = ''; };
    for (const r of runs) {
      if (r.gap) { cur += '<span class="gapm" title="The other reading has something here"></span>'; continue; }
      if (r.value) {
        const v = r.value;
        cur += v.dynamic
          ? `<span class="dyn${r.changed ? ' hl' : ''}">// decided when your app runs: ${esc(v.label || 'built by your code')}</span>`
          : `<span class="tok${r.changed ? ' hl' : ''}" title="${esc(v.expr)}">{${esc(v.expr)}}</span>`;
        continue;
      }
      const pieces = String(r.text).split('\n');
      pieces.forEach((pc, i) => {
        if (pc) cur += r.changed ? `<mark class="cm ${side}">${esc(pc)}</mark>` : esc(pc);
        if (i < pieces.length - 1) flush();
      });
    }
    flush();
    return out.join('');
  }
  function CompareBody(it) {
    const c = it.call;
    const scanner = L.scannerReading(c);
    const claude = L.claudeReading(c.verification);
    const head = '<div class="sub-h"><h2>Compare the two readings</h2><span class="gap"></span><button class="btn quiet small" data-act="back">Back to the prompt</button></div>';
    if (!claude) return `${head}<p class="cmp-q">${esc(L.differenceWords(c.verification, scanner, null) || 'Claude’s reading isn’t available for this prompt.')}</p>`;
    let a = '';
    let b = '';
    for (const [pa, pb] of L.pairReadings(scanner, claude)) {
      const res = L.compareParts(pa, pb);
      a += compareLines(pa, res.a, 'del');
      b += compareLines(pb, res.b, 'add');
    }
    return `${head}<p class="cmp-lead">${esc(L.differenceWords(c.verification, scanner, claude))}</p>
      <div class="cmp">
        <div class="cmp-c"><div class="cmp-h"><b>Iris read</b><span>exactly what is in your file</span></div><div class="ed-surf">${a}</div></div>
        <div class="cmp-c"><div class="cmp-h"><b>Claude read</b><span>an independent second reading</span></div><div class="ed-surf">${b}</div></div>
      </div>
      <p class="cmp-q">If Claude’s reading is what you meant, the code may need a fix. If not, nothing needs to change.</p>`;
  }

  // ---------------------------------------------------------------- the slim bar
  function Bar() {
    const n = dirtyEdits().length;
    const selected = item(S.sel);
    const state = promptEditState(selected);
    const canEdit = state.editableFiles.length > 0;
    if (S.saving) return '<span class="msg"><i class="cd" aria-hidden="true"></i>Saving…</span><span class="gap"></span>';
    if (S.pane === 'diff') {
      const targets = [...new Set(dirtyEdits().map((edit) => edit.file))];
      return `<span class="msg">Save into ${targets.map((file) => `<code>${esc(file)}</code>`).join(', ')}</span><span class="gap"></span>
        <button class="btn quiet small" data-act="back">Back</button><button class="btn primary small" data-act="save"${n ? '' : ' disabled'}>Save to codebase <kbd>Ctrl S</kbd></button>`;
    }
    if (S.pane === 'compare') {
      return '<span class="msg">The scanner shows exactly what is in your file.</span><span class="gap"></span><button class="btn quiet small" data-act="back">Close</button>';
    }
    if (S.note) {
      return `<span class="msg ${S.note.tone === 'error' ? 'bad' : ''}" title="${esc(S.note.text)}">${esc(S.note.text)}</span><span class="gap"></span>
        ${S.note.rescan ? '<button class="btn small" data-act="scan">Scan again</button>' : ''}<button class="btn quiet small" data-act="dismiss">OK</button>`;
    }
    if (n) {
      return `<span class="msg"><i class="cd" aria-hidden="true"></i>${plural(n, 'change')}</span><button class="btn quiet small" data-act="undo">Undo</button><span class="gap"></span>
        <button class="btn primary" data-act="review">Review changes</button>`;
    }
    if (S.saved) return `<span class="msg"><b class="okc" aria-hidden="true">✓</b>Saved into <code>${esc(L.joinWords(S.saved.files))}</code></span><button class="btn quiet small" data-act="undo-save">Undo</button><span class="gap"></span>`;
    if (S.flash) return `<span class="msg">${esc(S.flash)}</span><span class="gap"></span>`;
    if (S.editing && canEdit) return '<span class="msg">No unsaved changes</span><span class="gap"></span><button class="btn" data-act="finish-edit">Close editor</button>';
    return '';
  }
  function renderBar() {
    const headerEdit = $('.source-edit-button');
    if (headerEdit) headerEdit.disabled = Boolean(S.saving);
    for (const button of $$('#panel [data-act="finish-edit"]')) button.disabled = Boolean(S.saving);
    const bar = $('#ebar');
    if (!bar) return;
    const html = Bar();
    bar.hidden = !html;
    bar.innerHTML = html;
  }

  // ---------------------------------------------------------------- render
  function renderPanel() {
    const panel = $('#panel');
    const it = item(S.sel);
    const open = Boolean(it) && S.view === 'map';
    const was = !panel.hidden;
    const focused = open && editorFocused();
    panel.hidden = !open;
    document.body.classList.toggle('split', open && !focused);
    document.body.classList.toggle('focus-editor', focused);
    $('#editor-backdrop').hidden = !focused;
    for (const el of $$('.sidebar, #top, #workspace-heading, #map')) el.inert = focused;
    panel.setAttribute('role', focused ? 'dialog' : 'complementary');
    if (focused) { panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'prompt-title'); }
    else { panel.removeAttribute('aria-modal'); panel.removeAttribute('aria-labelledby'); }
    if (!open) { panel.innerHTML = ''; if (was) requestAnimationFrame(layoutBoard); return; }
    let pane = S.pane;
    if (pane === 'compare' && (it.kind !== 'call' || M.callState(it.call) !== 'look')) pane = S.pane = 'prompt';
    const body = pane === 'diff' ? DiffBody() : pane === 'compare' ? CompareBody(it) : PromptBody(it);
    panel.innerHTML = `${Header(it)}<div class="pb pb-${pane}" id="pb">${body}</div><div class="ebar" id="ebar" role="status" aria-live="polite"></div>`;
    renderBar();
    if (focused) { const first = $('[data-act="back"]', panel) || $('.t[contenteditable]', panel) || $('[data-act="finish-edit"]', panel); if (first) first.focus({ preventScroll: true }); }
  }
  function renderStatusOnly() {
    const it = item(S.sel);
    const el = $('#ph-status');
    if (it && el) el.innerHTML = statusHtml(it);
  }
  function render() {
    document.body.dataset.view = S.view;
    document.body.dataset.browse = S.browse;
    document.body.classList.toggle('first', S.view !== 'map');
    renderTop();
    renderPanel();
    renderMap();
  }
  function updateReading() {
    const evt = S.scan ? S.scan.evt : null;
    const t = $('#reading-text');
    if (t) t.textContent = L.progressText(evt) || 'Starting the scan…';
    const bar = $('#reading-bar');
    const frac = L.progressFraction(evt);
    if (bar) {
      bar.parentNode.classList.toggle('busy', frac === null);
      bar.style.width = frac === null ? '' : `${Math.round(frac * 100)}%`;
    }
    const f = $('#reading-file');
    if (f) f.textContent = evt && evt.file ? evt.file : '';
  }

  // ---------------------------------------------------------------- projects and scanning
  async function loadRecents() {
    try { S.recents = (await rc.recentProjects()) || []; } catch { S.recents = []; }
  }
  async function openFolder() {
    closePop();
    if (!(await guardUnsaved())) return;
    let res;
    try {
      res = await rc.openProject();
    } catch (err) {
      flash(`Couldn’t open the folder picker: ${errText(err)}.`);
      return;
    }
    if (res && res.ok && res.root) openRoot(res.root, true);
    else if (res && !res.ok && !res.canceled && res.message) { S.scanError = null; flash(res.message); }
  }
  async function openRoot(rootPath, guarded) {
    closePop();
    if (!guarded && !(await guardUnsaved())) return;
    if (S.scan || S.verifying) {
      try { await rc.cancelScan(); } catch { /* the running job reports what happened */ }
    }
    Object.assign(S, { root: rootPath, inv: null, model: null, sel: null, cur: null, pane: 'prompt', edits: new Map(), saved: null, note: null, diff: null, scanError: null, shaSeen: new Map(), testsOpen: false, view: 'scanning' });
    scan({ first: true });
  }
  async function scan(opts = {}) {
    if (!S.root || S.scan) return;
    const rootNow = S.root;
    S.scan = { evt: { phase: 'listing', done: 0, total: 0 } };
    S.scanError = null;
    if (!S.inv) S.view = 'scanning';
    const off = rc.onScanProgress(onScanProgress);
    render();
    let inv = null;
    let failure = null;
    try {
      inv = await rc.scan(rootNow);
    } catch (err) {
      failure = err;
    } finally {
      off();
    }
    const cancelled = S.cancelled;
    S.cancelled = false;
    S.scan = null;
    if (rootNow !== S.root) return;
    if (inv && Array.isArray(inv.calls)) {
      const first = !S.inv;
      applyInventory(inv, { reveal: first || opts.first });
      if (!opts.quiet) announce(`Scan finished: ${plural(inv.calls.length, 'prompt')} found.`);
      loadRecents();
      if (!inv.discovery && S.settings.hasKey && S.settings.verifyOnScan) verify(null);
      return;
    }
    S.scanError = cancelled ? 'You stopped the scan.' : `The scan didn’t finish: ${failure ? errText(failure) : 'it returned no results'}.`;
    if (S.inv) { S.view = 'map'; flash(`${S.scanError} The last scan is still shown.`); renderTop(); renderMap(); }
    else { S.view = 'start'; render(); }
  }
  function onScanProgress(evt) {
    if (!S.scan || !evt) return;
    S.scan.evt = evt;
    renderTop();
    if (S.view === 'scanning') updateReading();
  }
  async function cancel() {
    if (!S.scan && !S.verifying) return;
    if (S.scan) S.cancelled = true;
    else S.verifying.stopping = true;
    renderTop();
    try { await rc.cancelScan(); } catch { /* the job's own promise reports it */ }
  }
  // Replaces the inventory (after a scan or a save) and keeps the open prompt and any unsaved
  // text that still applies exactly.
  function applyInventory(inv, opts = {}) {
    const carry = opts.carry || dirtyEdits();
    const first = !S.model;
    S.inv = inv;
    S.locks = L.lockedPieces(M.editLockRecords(sourceRecords(inv)));
    S.model = M.buildModel(inv);
    if (first) { S.browse = 'overview'; S.libraryQuery = ''; }
    if (S.browse === 'sources' && !(inv.templates || []).length) S.browse = 'workflows';
    S.shaSeen = new Map();
    S.view = 'map';
    S.diff = null;
    if (S.pane === 'diff') S.pane = 'prompt';
    S.edits = new Map();
    let dropped = 0;
    for (const e of carry) {
      const call = sourceRecords(inv).find((c) => c.id === e.callId);
      const part = call && call.prompt.parts[e.part];
      const seg = part && part.segments[e.index];
      const key = seg && seg.type === 'text' && seg.source ? L.pieceKey(seg.source) : null;
      if (key && !M.isPossibleDiscovery(call) && seg.editable && seg.source.literal && seg.value === e.original && !S.locks.has(key)) S.edits.set(key, { ...e, key, source: seg.source, file: seg.source.file });
      else dropped++;
    }
    if (!item(S.sel)) { S.sel = null; S.pane = 'prompt'; }
    if (!S.sel && S.browse === 'all' && S.model.promptItems.length) S.sel = S.model.promptItems[0].id;
    S.editing = false;
    if (!item(S.cur)) S.cur = S.model.items.length ? S.model.items[0].id : null;
    S.reveal = Boolean(opts.reveal);
    render();
    if (dropped) flash(`${plural(dropped, 'unsaved change')} couldn’t be kept because the text in the file changed.`);
  }

  // ---------------------------------------------------------------- Claude's check
  async function verify(ids) {
    if (!S.inv || S.verifying) return;
    if (!S.settings.hasKey) { openSettings(); return; }
    const rootNow = S.root;
    S.verifying = { evt: { done: 0, total: 0 } };
    S.inv = L.markPending(S.inv, ids);
    refreshChecks();
    const off = rc.onVerifyProgress((evt) => {
      if (!S.verifying || !evt) return;
      S.verifying.evt = evt;
      renderTop();
    });
    try {
      const result = (await rc.verify(rootNow, ids && ids.length ? ids : undefined)) || {};
      if (rootNow !== S.root || !S.inv) return;
      S.inv = L.settlePending(L.mergeVerifyResult(S.inv, result));
      const stats = L.computeStats(S.inv);
      if (result.aborted || S.verifying.stopping) flash('Checking stopped. Prompts it didn’t reach keep their last state.');
      else if (result.message) flash(String(result.message));
      announce(`Check finished: ${stats.verified} double-checked, ${stats.mismatch} ${stats.mismatch === 1 ? 'needs' : 'need'} a look.`);
    } catch (err) {
      if (rootNow !== S.root || !S.inv) return;
      const message = errText(err);
      S.inv = { ...S.inv, calls: S.inv.calls.map((c) => (L.verifyState(c) === 'pending' ? { ...c, verification: { state: 'error', message } } : c)) };
      flash(`Couldn’t check with Claude: ${message}.`);
    } finally {
      off();
      S.verifying = null;
      refreshChecks();
    }
  }
  // Re-renders what a check changes, never the text being edited.
  function refreshChecks() {
    if (!S.inv) return;
    S.model = M.buildModel(S.inv);
    renderTop();
    renderMap();
    const it = item(S.sel);
    if (!it) return;
    const editing = $('#pb') && $('#pb').contains(document.activeElement);
    if (editing || S.pane === 'diff') renderStatusOnly();
    else renderPanel();
  }

  // ---------------------------------------------------------------- editing and saving
  function piecesOfSel() {
    const it = item(S.sel);
    return it && it.kind === 'call' ? L.piecesOf(it.call, S.locks) : new Map();
  }
  function spansOf(k, pl) {
    return $$('#pb .t[data-k]').filter((x) => x.dataset.k === k && x.dataset.pl === pl).sort((a, b) => a.dataset.i - b.dataset.i);
  }
  // Sets a piece's value from what the panel shows (or from `value`), and updates the bar.
  function setPiece(k, pl, value) {
    const it = item(S.sel);
    const piece = piecesOfSel().get(k);
    if (!it || !piece || piece.locked || M.isPossibleDiscovery(it.call)) return;
    const v = value != null ? value : spansOf(k, pl).map((x) => x.textContent).join('\n');
    const clean = v.replace(/\r\n?/g, '\n');
    const [part, index] = pl.split(':').map(Number);
    if (clean === piece.original) S.edits.delete(k);
    else S.edits.set(k, { key: k, source: piece.source, file: piece.file, original: piece.original, value: clean, callId: it.id, part, index });
    if (S.edits.size) { S.saved = null; S.note = null; }
    const orig = piece.original.split('\n');
    for (const sp of spansOf(k, pl)) {
      const ln = sp.closest('.ln');
      if (ln) ln.classList.toggle('chg', clean !== piece.original && sp.textContent !== orig[+sp.dataset.i]);
    }
    renderBar();
    markNodes();
  }
  function caretTo(k, pl, i, offset) {
    const sp = spansOf(k, pl)[i];
    if (!sp) return;
    sp.focus();
    const t = sp.firstChild;
    const r = document.createRange();
    if (t) r.setStart(t, Math.min(offset, t.data.length)); else r.setStart(sp, 0);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }
  function caretIn(sp) {
    const sel = getSelection();
    if (!sel.rangeCount || !sp.contains(sel.anchorNode)) return null;
    const r = sel.getRangeAt(0);
    const pre = document.createRange();
    pre.selectNodeContents(sp);
    pre.setEnd(r.startContainer, r.startOffset);
    const start = pre.toString().length;
    pre.setEnd(r.endContainer, r.endOffset);
    return { start, end: pre.toString().length };
  }
  // Inserts text (which may hold line breaks) at the caret of a line span, then re-renders the
  // lines and puts the caret after the inserted text.
  function insertAt(sp, text) {
    const k = sp.dataset.k;
    const pl = sp.dataset.pl;
    const i = +sp.dataset.i;
    const pos = caretIn(sp) || { start: sp.textContent.length, end: sp.textContent.length };
    const lines = spansOf(k, pl).map((x) => x.textContent);
    const line = lines[i];
    lines[i] = line.slice(0, pos.start) + text + line.slice(pos.end);
    const value = lines.join('\n');
    const added = text.split('\n');
    setPiece(k, pl, value);
    renderPanel();
    caretTo(k, pl, i + added.length - 1, added.length > 1 ? added[added.length - 1].length : pos.start + text.length);
  }
  // Backspace at the start of a line joins it to the line above; Delete at the end joins the next.
  function joinLines(sp, back) {
    const k = sp.dataset.k;
    const pl = sp.dataset.pl;
    const i = +sp.dataset.i;
    const lines = spansOf(k, pl).map((x) => x.textContent);
    const at = back ? i - 1 : i;
    if (at < 0 || at + 1 >= lines.length) return false;
    const caret = lines[at].length;
    lines.splice(at, 2, lines[at] + lines[at + 1]);
    setPiece(k, pl, lines.join('\n'));
    renderPanel();
    caretTo(k, pl, at, caret);
    return true;
  }
  function undoEdits() {
    S.edits = new Map();
    if (S.pane === 'diff') S.pane = 'prompt';
    renderPanel();
    markNodes();
  }
  async function writeBatches(batches) {
    const out = { saved: [], failure: null, latest: null, message: '' };
    for (const b of batches) {
      if (!b.sha) { out.failure = { text: `${b.file} isn’t in the last scan. Scan again before saving. Nothing was written.`, rescan: true }; break; }
      let res;
      try {
        res = await rc.saveEdits(S.root, b.file, b.edits, b.sha);
      } catch (err) {
        res = { ok: false, message: errText(err) };
      }
      if (!res || !res.ok) { out.failure = { text: L.saveErrorText(b.file, res || {}), rescan: L.saveNeedsRescan(res) }; break; }
      out.saved.push(b.file);
      if (res.inventory) out.latest = res.inventory;
      if (res.message) out.message = String(res.message);
    }
    return out;
  }
  async function afterWrite(out, carry) {
    if (!out.saved.length) return;
    if (out.latest) applyInventory(out.latest, { carry });
    else {
      S.edits = new Map(carry.map((e) => [e.key, e]));
      await scan({ quiet: true });
    }
    if (S.inv && !S.inv.discovery && S.settings.hasKey && S.settings.verifyOnScan) {
      const ids = L.recheckAfterSave(S.inv);
      if (ids.length) verify(ids);
    }
  }
  async function save() {
    const dirty = dirtyEdits();
    if (!dirty.length || S.saving) return;
    const batches = L.saveBatches(dirty, S.inv);
    S.saving = true;
    S.note = null;
    renderBar();
    const out = await writeBatches(batches);
    S.saving = false;
    const done = dirty.filter((e) => out.saved.includes(e.file));
    const keep = dirty.filter((e) => !out.saved.includes(e.file));
    if (S.pane === 'diff' && !out.failure) S.pane = 'prompt';
    await afterWrite(out, keep);
    S.saved = out.saved.length ? { files: out.saved, undo: done.map((e) => ({ file: e.file, callId: e.callId, part: e.part, index: e.index, before: e.original, after: e.value })) } : null;
    if (out.failure) S.note = { tone: 'error', text: out.saved.length ? `Saved into ${L.joinWords(out.saved)}. ${out.failure.text}` : out.failure.text, rescan: out.failure.rescan };
    announce(out.failure ? S.note.text : `Saved into ${L.joinWords(out.saved)}`);
    if (S.pane === 'diff' && out.failure) S.pane = 'prompt';
    renderPanel();
  }
  // Undo after a save: a second save that writes the old text back into the same places.
  async function undoSave() {
    const sv = S.saved;
    if (!sv || S.saving) return;
    const edits = [];
    const seen = new Set();
    for (const u of sv.undo) {
      const call = sourceRecords(S.inv).find((c) => c.id === u.callId);
      const part = call && call.prompt.parts[u.part];
      const seg = part && part.segments[u.index];
      if (!seg || seg.type !== 'text' || seg.value !== u.after || !seg.source || !seg.source.literal) {
        S.note = { tone: 'error', text: `Can’t undo: ${u.file} no longer holds the saved text. Nothing was written.`, rescan: true };
        renderBar();
        return;
      }
      const key = L.pieceKey(seg.source);
      if (seen.has(key)) continue;
      seen.add(key);
      edits.push({ file: seg.source.file, source: seg.source, value: u.before });
    }
    S.saving = true;
    renderBar();
    const out = await writeBatches(L.saveBatches(edits, S.inv));
    S.saving = false;
    await afterWrite(out, dirtyEdits());
    S.saved = null;
    if (out.failure) S.note = { tone: 'error', text: out.failure.text, rescan: out.failure.rescan };
    renderPanel();
    if (!out.failure) flash(`Undone. ${L.joinWords(out.saved)} ${out.saved.length === 1 ? 'is' : 'are'} back as before.`);
  }
  async function guardUnsaved() {
    const n = dirtyEdits().length;
    if (!n) return true;
    const ok = await confirmSheet(`Discard ${plural(n, 'unsaved change')}?`, 'Your edits haven’t been saved into your files yet.', 'Discard', 'Keep editing');
    if (ok) S.edits = new Map();
    return ok;
  }

  // ---------------------------------------------------------------- opening nodes
  function open(id) {
    if (!item(id)) return;
    if (S.sel !== id) { S.pane = 'prompt'; S.diff = null; S.editing = false; }
    S.sel = id;
    S.cur = id;
    closePop();
    hideTip();
    render();
    const pb = $('#pb');
    if (pb) pb.scrollTop = 0;
    reveal($$('#map .node').find((x) => x.dataset.ids.split(' ').includes(id)));
  }
  function close() {
    S.sel = null;
    S.editing = false;
    S.pane = 'prompt';
    render();
  }
  // The board's cards by lane, in reading order (a folded In tests lane has none).
  function laneCards() {
    return $$('#map .lane').map((l) => $$('.node', l));
  }
  function moveNode(key) {
    const lanes = laneCards();
    const all = lanes.flat();
    if (!all.length) return;
    if (S.browse === 'all') {
      const at = Math.max(0, all.findIndex((n) => n.dataset.ids.split(' ').includes(S.sel || S.cur)));
      const next = Math.max(0, Math.min(all.length - 1, at + (key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1)));
      S.kbd = true;
      if (S.sel) open(all[next].dataset.id);
      else { S.cur = all[next].dataset.id; markNodes(); reveal(all[next]); all[next].focus({ preventScroll: true }); }
      return;
    }
    if (!S.kbd && !S.sel) {
      S.kbd = true;
      if (!S.cur || !all.some((n) => n.dataset.ids.split(' ').includes(S.cur))) S.cur = all[0].dataset.id;
      markNodes();
      reveal(all.find((n) => n.dataset.ids.split(' ').includes(S.cur)));
      const first = all.find((n) => n.dataset.ids.split(' ').includes(S.cur));
      if (first) first.focus({ preventScroll: true });
      return;
    }
    S.kbd = true;
    const curId = S.sel || S.cur;
    let li = lanes.findIndex((cards) => cards.length);
    let ci = 0;
    lanes.forEach((cards, l) => cards.forEach((n, c) => { if (n.dataset.ids.split(' ').includes(curId)) { li = l; ci = c; } }));
    const centres = lanes.map((cards) => cards.map((n) => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }));
    const to = M.boardMove(centres, li, ci, key);
    const n = lanes[to.lane][to.card];
    if (!n) return;
    if (S.sel) open(n.dataset.id);
    else { S.cur = n.dataset.id; markNodes(); reveal(n); n.focus({ preventScroll: true }); }
  }
  // Scrolls a card into view inside the board, clear of the sticky lane headers and STEP row.
  function reveal(n) {
    const sc = $('#scroller');
    if (!n || !sc) return;
    const r = n.getBoundingClientRect();
    const box = sc.getBoundingClientRect();
    const lane = ($('.board', sc) && parseFloat(getComputedStyle($('.board', sc)).getPropertyValue('--lanew'))) || 0;
    const head = ($('.colh', sc) || { offsetHeight: 0 }).offsetHeight;
    const pad = 16;
    // sideways: whole step columns, so the card and the columns before it start on a clean edge
    const board = $('.board', sc);
    const colw = board ? parseFloat(getComputedStyle(board).getPropertyValue('--colw')) || 0 : 0;
    const gap = board ? parseFloat(getComputedStyle(board).getPropertyValue('--gap')) || 0 : 0;
    if (colw) {
      const k = Math.max(0, Math.round((r.left - box.left + sc.scrollLeft - lane) / colw));
      const room = sc.clientWidth - lane;
      let x = sc.scrollLeft;
      if (k * colw < x) x = k * colw;
      else if ((k + 1) * colw - gap > x + room) x = Math.min(k * colw, Math.ceil(((k + 1) * colw - gap - room) / colw) * colw);
      sc.scrollLeft = x;
    }
    if (r.top < box.top + head + pad) sc.scrollTop -= box.top + head + pad - r.top;
    else if (r.bottom > box.top + sc.clientHeight - 40) sc.scrollTop += r.bottom - (box.top + sc.clientHeight - 40);
  }

  // ---------------------------------------------------------------- popovers: projects and jump
  function closePop() {
    const m = $('#pop');
    if (m) m.remove();
    S.pop = null;
  }
  function showProjects(anchor) {
    closePop();
    const m = document.createElement('div');
    m.id = 'pop';
    m.className = 'pop';
    m.setAttribute('role', 'menu');
    const recents = (S.recents || []).slice(0, 8);
    m.innerHTML = recents.map((r) => `<button class="mi${S.root && r.root.toLowerCase() === S.root.toLowerCase() ? ' on' : ''}" role="menuitem" data-act="open-recent" data-root="${esc(r.root)}"${r.missing ? ' disabled' : ''} title="${esc(r.root)}"><span>${esc(r.name || L.projectName(r.root))}</span><code>${esc(r.missing ? 'not found' : L.timeAgo(r.lastScan))}</code></button>`).join('')
      + `${recents.length ? '<div class="mi-sep"></div>' : ''}<button class="mi" role="menuitem" data-act="open-folder"><span>Open another folder…</span><code>Ctrl O</code></button>`
      + `${S.root ? '<button class="mi" role="menuitem" data-act="scan"><span>Scan again</span><code>F5</code></button>' : ''}`;
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = `${r.bottom + 6}px`;
    m.style.left = `${r.left}px`;
    S.pop = 'projects';
  }
  function showJump() {
    if (!S.model || S.view !== 'map') return;
    closePop();
    const m = document.createElement('div');
    m.id = 'pop';
    m.className = 'jumpbox-wrap';
    m.innerHTML = '<div class="jumpbox" role="dialog" aria-label="Jump to a prompt"><div class="jb-in"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="M13 13l4 4"/></svg><input id="jq" placeholder="Jump to a prompt" autocomplete="off" spellcheck="false" aria-label="Jump to a prompt"><kbd>Esc</kbd></div><div class="jb-list" id="jl" role="listbox"></div></div>';
    document.body.appendChild(m);
    S.pop = 'jump';
    S.jumpIdx = 0;
    renderJump();
    $('#jq').focus();
  }
  function jumpItems() {
    const q = ($('#jq') ? $('#jq').value : '').trim();
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const candidates = S.browse === 'details' ? S.model.detailItems : S.model.promptItems;
    if (!words.length) return candidates.slice(0, 12);
    // names first, then workflow, provider and file, then prompt text
    const rank = (it) => {
      const name = it.name.toLowerCase();
      const hay = `${name} ${it.group.name} ${it.provider} ${it.file}`.toLowerCase();
      if (words.every((w) => name.includes(w))) return name.startsWith(words[0]) ? 0 : 1;
      if (words.every((w) => hay.includes(w))) return 2;
      if (it.kind === 'call' && words.every((w) => hay.includes(w) || L.callMatches(it.call, w))) return 3;
      return -1;
    };
    return candidates.map((it, i) => ({ it, r: rank(it), i })).filter((x) => x.r >= 0)
      .sort((a, b) => a.r - b.r || a.i - b.i).slice(0, 12).map((x) => x.it);
  }
  function renderJump() {
    const list = jumpItems();
    S.jumpIdx = Math.min(S.jumpIdx, Math.max(0, list.length - 1));
    $('#jl').innerHTML = list.map((it, i) => `<button class="jr${i === S.jumpIdx ? ' on' : ''}" role="option" aria-selected="${i === S.jumpIdx}" data-act="open" data-id="${esc(it.id)}"><i class="sd st-${M.itemState(it)}"></i><span class="jn">${esc(it.name)}</span><span class="jg">${esc(it.group.name)}</span><code>${esc(it.provider)}</code></button>`).join('')
      || '<div class="jr empty">No prompts match.</div>';
  }

  // ---------------------------------------------------------------- sheets: settings and confirm
  function closeSheet(value) {
    const w = $('#sheet');
    if (w) w.remove();
    const done = closeSheet.resolve;
    closeSheet.resolve = null;
    S.sheet = null;
    if (done) done(value);
  }
  function confirmSheet(title, text, yes, no) {
    closeSheet(false);
    const w = document.createElement('div');
    w.id = 'sheet';
    w.className = 'ovl';
    w.innerHTML = `<div class="sheet small" role="alertdialog" aria-modal="true" aria-labelledby="sh-t"><h2 id="sh-t">${esc(title)}</h2><p class="sh-p">${esc(text)}</p>
      <div class="sh-acts"><button class="btn" data-act="sheet-no">${esc(no)}</button><button class="btn primary" data-act="sheet-yes">${esc(yes)}</button></div></div>`;
    document.body.appendChild(w);
    S.sheet = 'confirm';
    $('[data-act="sheet-no"]', w).focus();
    return new Promise((resolve) => { closeSheet.resolve = resolve; });
  }
  function openSettings() {
    closePop();
    closeSheet(false);
    const w = document.createElement('div');
    w.id = 'sheet';
    w.className = 'ovl';
    w.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-t" id="settings"></div>';
    document.body.appendChild(w);
    S.sheet = 'settings';
    fillSettings();
    $('#api-key').focus();
  }
  function fillSettings(done, bad) {
    const box = $('#settings');
    if (!box) return;
    const s = S.settings;
    const words = L.keyWords(s);
    const tone = bad ? 'bad' : done ? 'ok' : words.tone;
    const folder = rc && rc.platform === 'win32' ? '<code>%APPDATA%\\Iris</code>' : 'Iris’s own data folder';
    const typed = $('#api-key') ? $('#api-key').value : '';
    box.innerHTML = `<div class="sh-h"><h2 id="sh-t">Settings</h2><span class="gap"></span><button class="x" data-act="sheet-close" aria-label="Close (Esc)"><kbd>Esc</kbd></button></div>
      <section class="sh-s"><h3>Claude discovery</h3>
        <p class="sh-p">Claude reads source code to find prompts, explain their purpose and suggest connections. Iris then checks the source text. Uncertain findings stay visible for review.</p>
        <label class="fl" for="api-key">Anthropic API key</label>
        <div class="key-row"><input type="password" id="api-key" autocomplete="off" spellcheck="false" placeholder="${s.hasKey ? 'A key is saved. Paste a new one to replace it' : 'sk-ant-…'}"><button class="btn primary small" data-act="key-save" id="key-save" disabled>Save key</button></div>
        <p class="sh-note ${esc(tone)}" id="key-status">${esc(bad || done || words.text)}</p>
        ${s.hasKey && s.keySource !== 'env' ? '<button class="link" data-act="key-clear">Remove the saved key</button>' : ''}
        <label class="sw${s.hasKey ? '' : ' off'}"><input type="checkbox" id="discover-on-scan"${s.discoveryOnScan !== false ? ' checked' : ''}${s.hasKey ? '' : ' disabled'}><span class="sw-t"><span></span></span>Use Claude to find prompts on every scan</label>
        <p class="sh-note">Source code is sent to Anthropic when Claude discovery or an independent check runs. Unchanged discovery results can be reused.</p>
        <details class="independent-check-setting"><summary>Independent prompt check</summary><p class="sh-p">For a second reading, open a prompt, expand “Code details”, and choose “Check with Claude”. Iris compares the two readings character for character.</p></details>
      </section>
      <section class="sh-s"><h3>Theme</h3>
        <div class="seg" role="radiogroup" aria-label="Theme">${THEMES.map((t) => `<button role="radio" aria-checked="${s.theme === t}" class="${s.theme === t ? 'on' : ''}" data-act="set-theme" data-theme="${t}"><i class="sw-${t}" aria-hidden="true"></i>${THEME_NAMES[t]}<kbd>Alt ${THEME_KEYS[t]}</kbd></button>`).join('')}</div>
      </section>
      <section class="sh-s"><h3>Your data</h3>
        <p class="sh-p">Settings, recent projects and Claude’s results are kept in ${folder} on this computer. The key is stored encrypted and never shown in this window. Iris never creates files in your project; the only change it makes is your own Save.</p>
      </section>`;
    if (typed) $('#api-key').value = typed;
    $('#key-save').disabled = !$('#api-key').value.trim();
  }
  async function updateSettings(patch, done) {
    try {
      const next = await rc.setSettings(patch);
      S.settings = { ...S.settings, ...(next || {}) };
      if (patch.apiKey !== undefined && next && next.hasKey === undefined) S.settings.hasKey = Boolean(patch.apiKey);
      if (patch.apiKey !== undefined && $('#api-key')) $('#api-key').value = '';
      fillSettings(done);
      if (done) announce(done);
      renderTop();
      if (S.model) { renderMap(); renderStatusOnly(); }
      return true;
    } catch (err) {
      const message = `Couldn’t save that: ${errText(err)}.`;
      if ($('#settings')) fillSettings(null, message); else flash(message);
      return false;
    }
  }

  function resizeView(delta, reset = false) {
    const zoom = reset ? 1 : Math.max(0.7, Math.min(1.3, Math.round(((S.settings.zoom || 0.9) + delta) * 100) / 100));
    return updateSettings({ zoom });
  }

  // ---------------------------------------------------------------- themes
  function setTheme(t, persist) {
    const theme = THEMES.includes(t) ? t : 'stone';
    S.settings.theme = theme;
    document.documentElement.dataset.theme = theme;
    renderTop();
    if ($('#settings')) fillSettings();
    requestAnimationFrame(() => { if (S.view === 'map') layoutBoard(); });
    if (persist) rc.setSettings({ theme }).catch((err) => flash(`Couldn’t keep the theme: ${errText(err)}.`));
  }

  // ---------------------------------------------------------------- events
  const ACT = {
    open: (el) => open(el.dataset.id),
    close,
    tests: () => { S.testsOpen = !S.testsOpen; renderMap(); },
    'menu-projects': (el) => (S.pop === 'projects' ? closePop() : showProjects(el)),
    'open-recent': (el) => openRoot(el.dataset.root),
    'open-folder': openFolder,
    jump: showJump,
    scan: () => { closePop(); S.note = null; scan(); },
    cancel,
    review,
    'edit-prompt': () => { const selected = item(S.sel); if (S.saving || !selected || selected.kind !== 'call' || M.isPossibleDiscovery(selected.call)) return; S.editing = true; S.saved = null; renderPanel(); const first = $('#pb .t[contenteditable]'); if (first) first.focus(); },
    'finish-edit': finishEdit,
    compare: () => { S.pane = 'compare'; renderPanel(); },
    back: () => { S.pane = 'prompt'; renderPanel(); },
    check: () => { const it = item(S.sel); if (it && it.kind === 'call') verify([it.id]); },
    save,
    undo: undoEdits,
    'undo-save': undoSave,
    dismiss: () => { S.note = null; renderBar(); },
    theme: () => setTheme(THEMES[(THEMES.indexOf(S.settings.theme) + 1) % THEMES.length], true),
    'zoom-out': () => resizeView(-0.1),
    'zoom-in': () => resizeView(0.1),
    'zoom-reset': () => resizeView(0, true),
    browse: (el) => { S.browse = el.dataset.browse; S.sel = S.browse === 'all' ? (S.model.promptItems[0] || {}).id || null : null; S.editing = false; S.pane = 'prompt'; render(); },
    'set-theme': (el) => setTheme(el.dataset.theme, true),
    settings: openSettings,
    'sheet-close': () => closeSheet(false),
    'sheet-yes': () => closeSheet(true),
    'sheet-no': () => closeSheet(false),
    'key-save': () => { const v = $('#api-key').value.trim(); if (v) updateSettings({ apiKey: v }, 'Key saved, encrypted on this computer.').then((ok) => { if (ok && S.inv && S.settings.discoveryOnScan !== false) flash('Key saved. Rescan to let Claude discover prompts.'); else if (ok && S.inv && !S.inv.discovery && S.settings.verifyOnScan) verify(null); }); },
    'key-clear': () => updateSettings({ apiKey: null }, 'The key was removed.'),
  };

  function wire() {
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (S.pop && !e.target.closest('.pop, .jumpbox') && !(el && el.dataset.act === 'menu-projects')) closePop();
      if (S.sheet && e.target.classList && e.target.classList.contains('ovl')) { closeSheet(false); return; }
      if (el && !el.disabled && ACT[el.dataset.act]) ACT[el.dataset.act](el, e);
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'discover-on-scan') updateSettings({ discoveryOnScan: e.target.checked });
    });
    document.addEventListener('input', (e) => {
      if (e.target.id === 'library-q') { S.libraryQuery = e.target.value; $('#scroller').innerHTML = libraryRows(); markNodes(); return; }
      if (e.target.id === 'jq') { S.jumpIdx = 0; renderJump(); return; }
      if (e.target.id === 'api-key') { $('#key-save').disabled = !e.target.value.trim(); return; }
      const el = e.target.closest && e.target.closest('.t[data-k]');
      if (el) setPiece(el.dataset.k, el.dataset.pl);
    });
    document.addEventListener('beforeinput', (e) => {
      const el = e.target.closest && e.target.closest('.t[data-k]');
      if (!el) return;
      if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') { e.preventDefault(); insertAt(el, '\n'); }
    });
    document.addEventListener('paste', (e) => {
      const el = e.target.closest && e.target.closest('.t[data-k]');
      if (!el) return;
      e.preventDefault();
      const text = L.normaliseNewlines((e.clipboardData && e.clipboardData.getData('text/plain')) || '');
      if (text) insertAt(el, text);
    });
    document.addEventListener('keydown', onKey);
    // tooltips (nodes, tokens, runtime parts, read-only text, shared marks), on hover or keyboard focus
    document.addEventListener('mouseover', (e) => {
      const el = e.target.closest('[data-tip]');
      if (el) showTip(el); else hideTip();
      lightShares(e.target.closest('#map .node'));
    });
    document.addEventListener('focusin', (e) => {
      const el = e.target.closest && e.target.closest('[data-tip]');
      if (el && !el.classList.contains('node')) showTip(el); else hideTip();
    });
    window.addEventListener('resize', () => { if (S.view === 'map') layoutBoard(); hideTip(); });
  }
  function onKey(e) {
    const inEdit = e.target.isContentEditable;
    const k = String(e.key || '').toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && ['-', '_', '=', '+', '0'].includes(k)) {
      e.preventDefault();
      if (k === '0') resizeView(0, true); else resizeView(k === '-' || k === '_' ? -0.1 : 0.1);
      return;
    }
    if (e.altKey && !mod && (/^[123]$/.test(e.key) || /^Digit[123]$/.test(e.code))) { e.preventDefault(); const n = e.key.match(/[123]/) || e.code.match(/[123]/); setTheme({ 1: 'royal', 2: 'nord', 3: 'stone' }[n[0]], true); return; }
    if (S.sheet) {
      if (e.key === 'Escape') { e.preventDefault(); closeSheet(false); }
      else if (e.key === 'Enter' && e.target.id === 'api-key') { e.preventDefault(); ACT['key-save'](); }
      return;
    }
    if (editorFocused()) {
      if (e.key === 'Tab') {
        const controls = $$('#panel button:not(:disabled), #panel [contenteditable="plaintext-only"], #panel [tabindex="0"], #panel summary').filter((el) => el.getClientRects().length);
        const at = controls.indexOf(document.activeElement);
        if (controls.length && (at < 0 || (!e.shiftKey && at === controls.length - 1) || (e.shiftKey && at === 0))) {
          e.preventDefault();
          controls[e.shiftKey ? controls.length - 1 : 0].focus();
        }
      }
      if (S.saving) { if (e.key === 'Escape' || (mod && k === 's')) e.preventDefault(); return; }
      if ((mod && ['k', 'o', ','].includes(k)) || e.key === 'F5') { e.preventDefault(); return; }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (S.pane === 'diff') { S.pane = 'prompt'; renderPanel(); }
        else finishEdit();
        return;
      }
      if (!inEdit && /^Arrow/.test(e.key)) return;
    }
    if (mod && k === 's') { e.preventDefault(); if (dirtyEdits().length) { if (S.pane === 'diff') save(); else review(); } return; }
    if (mod && k === 'k') { e.preventDefault(); showJump(); return; }
    if (mod && k === 'o') { e.preventDefault(); openFolder(); return; }
    if (mod && e.key === ',') { e.preventDefault(); openSettings(); return; }
    if (e.key === 'F5') { e.preventDefault(); if (S.root && !S.scan) scan(); return; }
    if (S.pop === 'jump') {
      const list = jumpItems();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); S.jumpIdx = Math.max(0, Math.min(list.length - 1, S.jumpIdx + (e.key === 'ArrowDown' ? 1 : -1))); renderJump(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list[S.jumpIdx]) open(list[S.jumpIdx].id); }
      else if (e.key === 'Escape') { e.preventDefault(); closePop(); }
      return;
    }
    if (inEdit && e.target.matches('.t[data-k]') && (e.key === 'Backspace' || e.key === 'Delete') && !mod) {
      const pos = caretIn(e.target);
      if (pos && pos.start === pos.end) {
        const atStart = e.key === 'Backspace' && pos.start === 0 && +e.target.dataset.i > 0;
        const atEnd = e.key === 'Delete' && pos.end === e.target.textContent.length;
        if ((atStart || atEnd) && joinLines(e.target, atStart)) { e.preventDefault(); return; }
      }
    }
    if (e.key === 'Escape') {
      if (S.pop) { closePop(); return; }
      if (inEdit) { e.target.blur(); return; }
      if (S.pane !== 'prompt') { S.pane = 'prompt'; renderPanel(); return; }
      if (S.sel) { close(); return; }
      return;
    }
    if (inEdit || S.view !== 'map' || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (/^Arrow/.test(e.key) && !mod && !e.altKey) { e.preventDefault(); moveNode(e.key); return; }
    if (e.key === 'Enter' && !S.sel && S.cur && !(e.target.closest && e.target.closest('button'))) { e.preventDefault(); open(S.cur); }
  }
  function showTip(el) {
    const t = $('#tip');
    t.innerHTML = el.dataset.tip;
    t.hidden = false;
    const isNode = el.classList.contains('node');
    t.classList.toggle('node-tip', isNode);
    const first = el.getClientRects()[0] || el.getBoundingClientRect();
    let top = first.bottom + 8;
    if (top + t.offsetHeight > innerHeight - 8) top = first.top - t.offsetHeight - 8;
    t.style.top = `${top}px`;
    t.style.left = `${Math.max(8, Math.min(first.left, innerWidth - t.offsetWidth - 8))}px`;
  }
  function hideTip() {
    const t = $('#tip');
    if (t) t.hidden = true;
  }
  function lightShares(el) {
    $$('#map .node.lit').forEach((n) => n.classList.remove('lit'));
    if (!el || !S.model) return;
    const set = new Set();
    for (const id of el.dataset.ids.split(' ')) for (const s of S.model.shares.get(id) || []) set.add(s);
    for (const n of $$('#map .node')) if (n !== el && n.dataset.ids.split(' ').some((i) => set.has(i))) n.classList.add('lit');
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    wire();
    if (!rc) {
      $('#map').innerHTML = '<div class="start"><div class="start-mark" aria-hidden="true">{ }</div><h1>Iris can’t start</h1><p>Its bridge to your computer isn’t available, so it can’t open folders. Restart the app.</p></div>';
      return;
    }
    try {
      S.settings = { ...S.settings, ...(await rc.getSettings()) };
    } catch (err) {
      flash(`Couldn’t load your settings: ${errText(err)}.`);
    }
    setTheme(S.settings.theme);
    await loadRecents();
    render();
  }

  root.IrisUI = {
    state: S, open, close, setTheme, showJump, review, openSettings, verify,
    compare: () => ACT.compare(),
    hover(id) {
      const n = $$('#map .node').find((x) => x.dataset.ids.split(' ').includes(id));
      if (n) { showTip(n); lightShares(n); }
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof globalThis === 'object' ? globalThis : this);
