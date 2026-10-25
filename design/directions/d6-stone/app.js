'use strict';

(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let project = window.RC_DATA.projects.find((p) => p.id === 'helpdesk-ai');
  let selected = null;
  let view = 'flows';
  const calls = () => new Map(project.inventory.calls.map((c) => [c.id, c]));
  const preview = (c) => c.prompt.parts.flatMap((p) => p.segments).map((s) => s.type === 'text' ? s.value : s.type === 'placeholder' ? `{${s.label || s.expr}}` : 'Chosen when your app runs').join(' ').replace(/\s+/g, ' ').slice(0, 180);
  function card(step, i) {
    const c = calls().get(step.callIds[0]);
    if (!c) return '';
    return `<button class="step${selected === c.id ? ' selected' : ''}" data-id="${esc(c.id)}"><div class="step-top"><span>${String(i + 1).padStart(2, '0')}</span><i></i></div><h3>${esc(step.name)}</h3><p>${esc(preview(c))}</p><div class="step-bottom"><span>${esc(c.api.provider)}</span><span>↗</span></div></button>`;
  }
  function render() {
    document.body.classList.toggle('split', !!selected);
    $('.project>span:nth-child(2)').innerHTML = `${esc(project.name)}<small>${esc(project.id)}</small>`;
    $('.project-icon').textContent = project.name[0];
    $('.toolbar>span').innerHTML = `${esc(project.name)} <i>/</i> <strong>${view === 'flows' ? 'Workflows' : 'All prompts'}</strong>`;
    $('h1').textContent = view === 'flows' ? 'Workflows' : 'All prompts';
    $('#flow-count').textContent = (project.inventory.flows || []).length;
    $('#call-count').textContent = project.inventory.calls.length;
    $('#total').textContent = `${project.inventory.calls.length} prompts`;
    if (view === 'flows') {
      $('#board').innerHTML = (project.inventory.flows || []).map((f, n) => `<article class="lane"><div class="lane-title"><span class="number">${String(n + 1).padStart(2, '0')}</span><h2>${esc(f.name)}</h2><small>${f.steps.length} steps</small></div><div class="steps">${f.steps.map(card).join('')}</div></article>`).join('');
    } else {
      $('#board').innerHTML = `<div class="all-grid">${project.inventory.calls.map((c, i) => card({ name: c.name, callIds: [c.id] }, i)).join('')}</div>`;
    }
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $('#editor').hidden = !selected;
    if (!selected) return;
    const c = calls().get(selected);
    const title = project.inventory.flows.flatMap(f => f.steps).find(s => s.callIds.includes(c.id))?.name || c.name;
    const model = typeof c.model === 'string' ? c.model : c.model?.value || c.model?.expr || 'Model set in code';
    $('#editor').innerHTML = `<div class="editor-head"><div><span class="small-label">PROMPT</span><button class="close" id="close" aria-label="Close prompt">×</button></div><h2>${esc(title)}</h2><p>${esc(c.api.provider)} &nbsp;·&nbsp; ${esc(model)}</p></div><div class="editor-tabs"><span>Prompt</span><span>${esc(c.file.split('/').pop())}:${c.line}</span></div><div class="parts">${c.prompt.parts.map((p) => `<section class="part"><h3>${esc(p.role === 'user' ? 'User message' : p.role === 'system' ? 'System' : p.role)}</h3><div class="part-text">${p.segments.map((s) => s.type === 'text' ? esc(s.value) : s.type === 'placeholder' ? `<span class="token">{${esc(s.label || s.expr)}}</span>` : `<span class="runtime">Chosen when your app runs: ${esc(s.reason)}.</span>`).join('')}</div></section>`).join('')}</div><div class="editor-note">Design preview · source files stay unchanged.</div>`;
    $('#close').onclick = () => { selected = null; render(); };
  }
  document.addEventListener('click', (e) => {
    const card = e.target.closest('[data-id]');
    if (card) { selected = card.dataset.id; render(); }
    const nav = e.target.closest('[data-view]');
    if (nav) { view = nav.dataset.view; selected = null; render(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { selected = null; render(); } });
  $('#switch-project').onclick = () => { const p = window.RC_DATA.projects; project = p[(p.indexOf(project) + 1) % p.length]; selected = null; render(); };
  $('#scan-button').onclick = () => { $('#scan-button').textContent = '✓ Sample loaded'; setTimeout(() => { $('#scan-button').textContent = '↻  Scan project'; }, 1200); };
  $('#search-button').onclick = () => { view = 'all'; selected = null; render(); };
  window.StonePreview = { open() { const f = project.inventory.flows.find((f) => /reply/i.test(f.name)) || project.inventory.flows[0]; selected = f.steps[0].callIds[0]; render(); }, close() { selected = null; render(); } };
  render();
})();
