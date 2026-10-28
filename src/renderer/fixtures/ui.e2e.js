'use strict';
// UI behaviour tests for the renderer (the swimlane board), in offscreen Electron windows
// (nothing is ever shown) with the fake bridge (fixtures/fake-rc.js): no network, no disk
// writes outside a temp profile folder.
//
// Run: node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js
// Prints PASS/FAIL per check and "ui.e2e: <n> passed, <m> failed"; exits 1 on any failure.

const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const H = require('./ui-harness.js');
const L = require('../logic.js');
const inventory = require('./sample-inventory.js');
const fs = require('node:fs');
const { withProject } = require('../../../test/helpers/scan-temp');

// One fixed profile folder in the system temp folder, reused by every run.
const PROFILE = path.join(os.tmpdir(), 'iris-ui-e2e');
app.setPath('userData', PROFILE);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

const results = [];

/**
 * Runs one check in a fresh page.
 * @param {string} name
 * @param {object} fake  createFakeRc options
 * @param {(win: object) => Promise<void>} fn
 * @param {{width?: number, height?: number}} [size]
 */
async function check(name, fake, fn, size) {
  let win = null;
  try {
    win = await H.openPage(fake, size || { width: 1440, height: 900 });
    await fn(win);
    if (win.pageErrors.length) throw new Error('page errors: ' + win.pageErrors.join(' | '));
    results.push({ name, ok: true });
    console.log('PASS', name);
  } catch (err) {
    results.push({ name, ok: false });
    console.log('FAIL', name + ':', err && err.message ? err.message : err);
  } finally {
    await H.closePage(win);
  }
}

/** Throws unless a and b are equal (compared as JSON). */
function eq(actual, expected, what) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

/** Throws unless the value is truthy. */
function ok(value, what) {
  if (!value) throw new Error(what);
}

const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const text = (sel) => `((${q(sel)} || {}).textContent || '').replace(/\\s+/g, ' ').trim()`;
const texts = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent.replace(/\\s+/g, ' ').trim())`;
const nodeBy = (name) => `[...document.querySelectorAll('#map .node')].find((n) => n.querySelector('.nm').textContent === ${JSON.stringify(name)})`;
const log = (win) => H.js(win, 'window.rc._log()');
const calls = (entries, name) => entries.filter((e) => e.name === name);
const sha = (file) => inventory.files.find((f) => f.path === file).sha256;

/** Hovers the dot of a node with a real mouse move. */
async function hover(win, name) {
  const { x, y } = await H.js(win, `(() => { const d = ${nodeBy(name)}.querySelector('.dot').getBoundingClientRect(); return { x: Math.round(d.left + d.width / 2), y: Math.round(d.top + d.height / 2) }; })()`);
  win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  await H.sleep(120);
}

/** Opens Extract fields and types " Be brief." after the first EXTRACT_RULES sentence. */
async function editExtract(win) {
  await H.openSample(win);
  await H.selectPrompt(win, 'Extract fields');
  await H.caretIn(win, 'Return JSON', 'end');
  await H.type(win, 'Be brief. ');
  await H.waitFor(win, `${text('#ebar')}.startsWith('1 change')`);
}

/** Opens Extract fields in the already open sample and types " Be brief." after its first rule. */
async function editExtractOpen(win) {
  await H.selectPrompt(win, 'Extract fields');
  await H.caretIn(win, 'Return JSON', 'end');
  await H.type(win, 'Be brief. ');
  await H.waitFor(win, `${text('#ebar')}.startsWith('1 change')`);
}

app.whenReady().then(async () => {
  await check('first run: Open a project folder scans with progress in plain words, then the map appears', { scanDelayMs: 45 }, async (win) => {
    eq(await H.js(win, text('.start h1')), 'Open a project folder', 'first-run title');
    eq(await H.js(win, texts('.recent .rn')), ['acme-helpdesk', 'billing-service'], 'recent projects');
    await H.click(win, q('#open-folder'));
    const reading = await H.waitFor(win, `/^Reading \\d+ of \\d+ files…$/.test(${text('#reading-text')}) && ${text('#reading-text')}`);
    ok(/^Reading \d+ of 26 files…$/.test(reading), 'reading text: ' + reading);
    eq(await H.js(win, text('.start h1')), 'Scanning acme-helpdesk', 'scanning title');
    await H.waitFor(win, 'document.querySelectorAll(\'#map .node\').length > 0', 8000);
    eq(await H.js(win, text('#workspace-title')), 'What AI does in your app', 'overview opens first');
    eq((await H.js(win, texts('.overview-sequence h2'))).includes('Handle ticket'), true, 'overview contains code-established jobs');
    eq(await H.js(win, 'document.querySelectorAll(".overview-step").length'), 6, 'connected steps are visible at a glance');
    eq(await H.js(win, `${q('#panel')}.hidden`), true, 'overview starts with the whole app visible');
    eq(await H.js(win, 'document.querySelectorAll("#pb .t[contenteditable]").length'), 0, 'reading does not accidentally edit');
    eq(await H.js(win, text('#proj')), 'acme-helpdesk', 'project switcher');
    const entries = await log(win);
    eq(calls(entries, 'openProject').length, 1, 'the folder picker opened once');
    eq(calls(entries, 'scan').map((e) => e.args[0]), [inventory.root], 'scanned the chosen folder');
    eq(calls(entries, 'verify').length, 0, 'no check without a key');
  });

  await check('Cancel stops the first scan and says so plainly', { scanDelayMs: 90 }, async (win) => {
    await H.click(win, q('#open-folder'));
    await H.waitFor(win, `/^Reading/.test(${text('#reading-text')})`);
    await H.click(win, q('#map [data-act="cancel"]'));
    await H.waitFor(win, `${text('.start h1')} === 'The scan stopped'`);
    ok((await H.js(win, text('.start p'))).startsWith('You stopped the scan.'), 'stopped words');
    eq(calls(await log(win), 'cancelScan').length, 1, 'cancelScan called');
  });

  await check('the board: a lane per workflow, steps in shared STEP columns, connectors between steps', {}, async (win) => {
    await H.openSample(win);
    eq(await H.js(win, texts('.colh .ch')), ['Step 1', 'Step 2', 'Step 3', 'Step 4'], 'STEP columns up to the longest workflow');
    eq(await H.js(win, `getComputedStyle(${q('.colh .ch')}).textTransform`), 'uppercase', 'column labels in capitals');
    const grid = await H.js(win, `[...document.querySelectorAll('.lane.wf')].map((l) => [...l.querySelectorAll('.cell')].map((c) => Math.round(c.getBoundingClientRect().left)))`);
    eq(grid[1], grid[0].slice(0, 2), 'step columns line up across lanes');
    const heads = await H.js(win, `[...document.querySelectorAll('.colh .ch')].map((c) => Math.round(c.getBoundingClientRect().left))`);
    ok(heads.every((x, i) => Math.abs(x - grid[0][i]) <= 2), 'each STEP label sits over its column');
    const widths = await H.js(win, `[...new Set([...document.querySelectorAll('#map .node')].map((n) => Math.round(n.getBoundingClientRect().width)))]`);
    eq(widths.length, 1, 'every card has the same width');
    ok(widths[0] >= 210 && widths[0] <= 340, 'readable preview card width ' + widths[0]);
    ok((await H.js(win, text('.node .excerpt'))).length > 10, 'cards show prompt text before opening');
    eq(await H.js(win, `document.querySelectorAll('.lane.wf .cell.join').length`), 4, 'one connector before each step after the first');
    eq(await H.js(win, `document.querySelectorAll('.lane.loose .cell.join, .lane.loose .cell').length`), 0, 'no connectors outside workflows');
    const mid = await H.js(win, `(() => { const c = document.querySelectorAll('.lane.wf .cell.join')[0]; const n = c.querySelector('.node').getBoundingClientRect(); const r = c.getBoundingClientRect(); const a = getComputedStyle(c, '::before'); return { line: Math.round(r.top + parseFloat(a.top) + parseFloat(a.marginTop) + parseFloat(a.height) / 2 - (n.top + n.height / 2)), w: parseFloat(a.width) }; })()`);
    ok(Math.abs(mid.line) <= 1 && mid.w > 10, 'the connector is centred on the cards: ' + JSON.stringify(mid));
    eq(await H.js(win, texts('.lane.wf .lane-m')), ['handle_ticket() · 4 steps', 'build_crew() · 2 steps'], 'entry function and step count');
    ok((await H.js(win, `${q('.lane.wf .lane-h')}.dataset.tip`)).includes('support/pipeline.py:12'), 'the lane header shows file:line on hover');
    const accents = await H.js(win, `[...document.querySelectorAll('.lane.wf')].map((l) => getComputedStyle(l.querySelector('.node')).borderTopColor)`);
    ok(accents[0] !== accents[1], 'workflow accents distinguish the lanes');
    eq(await H.js(win, `getComputedStyle(${q('.lane')}).borderBottomStyle`), 'solid', 'lanes are separated by rules');
    eq(await H.js(win, `[...document.querySelectorAll('.lane.wf')][0].querySelectorAll('.node .nm').length`), 4, 'four cards in the first lane');
    eq(await H.js(win, `[...document.querySelectorAll('.lane.wf')[0].querySelectorAll('.node .nm')].map((n) => n.textContent)`), ['Triage ticket', 'Extract fields', 'Write reply', 'Score answer'], 'Handle ticket steps');
    eq(await H.js(win, `${nodeBy('Score answer')}.classList.contains('st-look')`), true, 'a mismatch needs a look');
    eq(await H.js(win, `Boolean(${nodeBy('Escalation note')})`), false, 'unread request is kept out of the prompt board');
    eq(await H.js(win, `Boolean(${nodeBy('A possible AI call')})`), false, 'warnings are kept out of the prompt board');
    await H.click(win, q('[data-browse="details"]'));
    eq(await H.js(win, `${nodeBy('Escalation note')}.classList.contains('st-bad')`), true, 'unread request remains in Scan details');
    eq(await H.js(win, `${nodeBy('A possible AI call')}.classList.contains('st-bad')`), true, 'warning remains in Scan details');
    eq(await H.js(win, `getComputedStyle(${nodeBy('Escalation note')}).borderTopStyle`), 'dashed', 'couldn’t read: a dashed card');
    eq(await H.js(win, `getComputedStyle(${nodeBy('Escalation note')}.querySelector('.dot')).backgroundColor`), 'rgba(0, 0, 0, 0)', 'couldn’t read: a hollow dot');
    await H.click(win, q('[data-browse="workflows"]'));
    ok((await H.js(win, `getComputedStyle(${nodeBy('Score answer')}.querySelector('.dot')).boxShadow`)).includes('rgb(166, 117, 42)'), 'needs a look: a ring in the status colour');
    eq(await H.js(win, `${nodeBy('Extract fields')}.querySelector('.pn').textContent`), 'openai', 'provider in lower case');
    eq(await H.js(win, `getComputedStyle(${nodeBy('Extract fields')}.querySelector('.pm')).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue('--pv-openai').trim().replace(/^#(..)(..)(..)$/, (m, r, g, b) => \`rgb(\${parseInt(r, 16)}, \${parseInt(g, 16)}, \${parseInt(b, 16)})\`)`), true, 'the provider mark uses the openai hue');
    await hover(win, 'Extract fields');
    eq(await H.js(win, '!document.querySelector(\'#tip\').hidden'), true, 'tooltip shown');
    eq(await H.js(win, text('#tip .tl')), 'You are the support assistant for Acme Helpdesk.', 'tooltip first line');
    eq(await H.js(win, text('#tip code')), 'support/extract.py:10', 'tooltip file:line');
    eq(await H.js(win, `${nodeBy('Write reply')}.classList.contains('lit')`), true, 'the node sharing text lights up');
    ok((await H.js(win, text('.stats'))).startsWith('15 prompts · 2 workflows'), 'stats count actual prompt records');
  });

  await check('keys: arrows move, Enter opens, arrows follow in the panel, Esc closes', {}, async (win) => {
    await H.openSample(win);
    eq(await H.js(win, 'document.querySelectorAll(\'#map .node.cur\').length'), 0, 'no cursor until the keys are used');
    await H.key(win, 'Right');
    eq(await H.js(win, `${nodeBy('Triage ticket')}.classList.contains('cur')`), true, 'the first arrow shows the cursor on the first step');
    await H.key(win, 'Right');
    eq(await H.js(win, `${nodeBy('Extract fields')}.classList.contains('cur')`), true, 'Right moves the cursor');
    await H.key(win, 'Enter');
    await H.waitFor(win, `${text('#panel h1')} === 'Extract fields'`);
    await H.key(win, 'Right');
    await H.waitFor(win, `${text('#panel h1')} === 'Write reply'`);
    await H.key(win, 'Down');
    await H.waitFor(win, `${text('#panel h1')} !== 'Write reply'`);
    eq(await H.js(win, text('#panel h1')), 'Notes task', 'Down goes to the nearest card in the lane below');
    await H.key(win, 'Right');
    await H.sleep(120);
    eq(await H.js(win, text('#panel h1')), 'Notes task', 'Right stops at the end of a lane');
    await H.key(win, 'Up');
    await H.waitFor(win, `${text('#panel h1')} === 'Extract fields'`);
    eq(await H.js(win, `${nodeBy('Extract fields')}.classList.contains('sel')`), true, 'the open card stays highlighted');
    eq(await H.js(win, 'document.body.classList.contains(\'split\')'), true, 'the board stays beside the panel');
    await H.key(win, 'Escape');
    await H.waitFor(win, `${q('#panel')}.hidden`);
    eq(await H.js(win, 'document.body.classList.contains(\'split\')'), false, 'the map is full width again');
  });

  await check('the prompt panel shows sections, line numbers, {expr} tokens, runtime lines and the header', {}, async (win) => {
    await H.openSample(win);
    await H.selectPrompt(win, 'Extract fields');
    eq(await H.js(win, texts('#pb .sec .sl')), ['Rules for the AI', 'Message sent to the AI'], 'plain-language sections');
    eq(await H.js(win, texts('#pb .ln .g')), ['1', '2', '3', '4', '5', '6', '7'], 'line numbers');
    eq(await H.js(win, texts('#pb .tok')), ['Ticket id', 'Ticket customer name', 'Ticket body'], 'readable values');
    eq(await H.js(win, text('.ph-wf')), 'Handle ticket · step 2 of 4', 'workflow and step');
    eq(await H.js(win, text('.ph-2 > span:first-child')), 'openai · gpt-4.1-mini', 'provider and model');
    eq(await H.js(win, text('.ph-2 .file')), 'support/extract.py:10', 'file:line');
    eq(await H.js(win, text('.source-codebase')), 'Codebase · acme-helpdesk', 'linked project is visible');
    eq(await H.js(win, texts('.prompt-source-strip .source-destination')), ['support/prompts.py', 'support/extract.py'], 'actual editable files are visible before opening details');
    eq(await H.js(win, 'document.querySelectorAll(".prompt-source-strip [data-act=edit-prompt]").length'), 1, 'Edit is visible in the header');
    eq(await H.js(win, 'document.querySelectorAll("#ebar [data-act=edit-prompt]").length'), 0, 'no duplicate footer Edit');
    eq(await H.js(win, text('#ph-status')), '✓Used in an AI request · checked', 'status');
    eq(await H.js(win, 'document.querySelectorAll(\'#pb .ln.shr\').length'), 3, 'shared text is marked');
    ok((await H.js(win, `${q('#pb .ln.shr .g')}.dataset.tip`)).startsWith('Also used in 1 other prompt: Write reply.'), 'shared tip');
    await H.selectPrompt(win, 'Triage ticket');
    eq(await H.js(win, texts('#pb .dyn')), ['Filled in while your app runs: joined from a list built in a loop'], 'runtime line');
  });

  await check('read-only text says why it can’t be edited', {}, async (win) => {
    await H.openSample(win);
    await H.selectPrompt(win, 'Tag ticket');
    eq(await H.js(win, 'document.querySelectorAll(\'#pb .t[contenteditable]\').length'), 0, 'nothing editable');
    ok((await H.js(win, `${q('#pb .t.ro')}.dataset.tip`)).startsWith('Can’t be edited here: opened with newline=&#39;&#39;'), 'reason');
    eq(await H.js(win, texts('.prompt-source-strip .source-destination')), ['scripts/tag_rules.md'], 'read-only source is shown instead of the usage file');
    ok((await H.js(win, text('.source-edit-note'))).includes('line endings'), 'the read-only reason is visible');
  });

  await check('edit, review the exact diff, save through the bridge, then undo with a second save', {}, async (win) => {
    const before = await (async () => { await editExtract(win); return H.js(win, 'window.rc._file(\'support/prompts.py\')'); })();
    eq(await H.js(win, `${nodeBy('Extract fields')}.classList.contains('edited')`), true, 'the node shows an unsaved edit');
    eq(await H.js(win, 'document.querySelectorAll(\'#pb .ln.chg\').length'), 1, 'the changed line is marked');
    await H.click(win, q('[data-act="review"]'));
    await H.waitFor(win, q('.df'));
    eq(await H.js(win, text('.df-h code')), 'support/prompts.py', 'diff file');
    eq(await H.js(win, texts('.prompt-source-strip .source-destination')), ['support/prompts.py'], 'review lists only the file with actual changes');
    ok((await H.js(win, text('[data-act="save"]'))).includes('Save to codebase'), 'the final write action names the codebase');
    const lines = before.split('\n');
    const at = lines.findIndex((l) => l.includes('Return JSON')) + 1;
    eq(await H.js(win, texts('.dl.del .c')), [lines[at - 1].trim()], 'removed line');
    eq(await H.js(win, texts('.dl.add .c')), [lines[at - 1].replace('problem. "', 'problem. Be brief. "').trim()], 'added line');
    eq(await H.js(win, `[...document.querySelectorAll('.dl.del .o')].map((e) => +e.textContent)`), [at], 'old line number');
    const marked = await H.js(win, '[...document.querySelectorAll(\'.dl.add mark\')].map((m) => m.textContent)');
    ok(marked.length === 1 && marked[0].trim() === 'Be brief.', 'the inserted words are marked: ' + JSON.stringify(marked));
    eq(await H.js(win, 'document.querySelectorAll(\'.dl.del mark\').length'), 0, 'nothing removed is marked');
    ok(/^@@ -\d+,7 \+\d+,7 @@$/.test(await H.js(win, text('.hh'))), 'hunk header');
    await H.key(win, 's', ['control']);
    await H.waitFor(win, `${text('#ebar')}.startsWith('✓Saved into support/prompts.py')`);
    const after = await H.js(win, 'window.rc._file(\'support/prompts.py\')');
    eq(after, before.replace('problem. "', 'problem. Be brief. "'), 'the file holds the edit and nothing else changed');
    const saves = calls(await log(win), 'saveEdits');
    eq(saves.map((e) => [e.args[1], e.args[3], e.args[2].map((x) => x.newValue)]), [['support/prompts.py', sha('support/prompts.py'), ['Return JSON with the keys order_id, product and problem. Be brief. ']]], 'saveEdits arguments');
    ok((await H.js(win, texts('#pb .t'))).includes('Return JSON with the keys order_id, product and problem. Be brief.'), 'the panel shows the saved text');
    const busyUndo = await H.js(win, `(() => { document.querySelector('[data-act="undo-save"]').click(); const edit=document.querySelector('.source-edit-button'); const busy={ saving:window.IrisUI.state.saving, disabled:edit.disabled }; edit.disabled=false; edit.click(); busy.editing=window.IrisUI.state.editing; edit.disabled=true; return busy; })()`);
    eq(busyUndo, { saving:true, disabled:true, editing:false }, 'a pending Undo disables header Edit and its action rejects a bypassed click');
    await H.waitFor(win, `${text('#ebar')}.startsWith('Undone.')`);
    eq(await H.js(win, `${q('.source-edit-button')}.disabled`), false, 'header Edit is restored after Undo finishes');
    eq(await H.js(win, 'window.rc._file(\'support/prompts.py\')'), before, 'undo wrote the old text back');
    eq(calls(await log(win), 'saveEdits').length, 2, 'undo is a second save');
  });

  for (const code of ['FILE_CHANGED', 'CANNOT_ENCODE', 'VERIFY_FAILED']) {
    const res = { code, message: 'details from the core' };
    await check(`a failed save (${code}) says so plainly and writes nothing`, { failSave: res }, async (win) => {
      await editExtract(win);
      const before = await H.js(win, 'window.rc._file(\'support/prompts.py\')');
      await H.click(win, q('[data-act="review"]'));
      await H.waitFor(win, q('.df'));
      await H.click(win, q('[data-act="save"]'));
      await H.waitFor(win, q('#ebar .msg.bad'));
      eq(await H.js(win, text('#ebar .msg')), L.saveErrorText('support/prompts.py', res), 'message');
      eq(await H.js(win, 'window.rc._file(\'support/prompts.py\')'), before, 'nothing written');
      eq(await H.js(win, `!!${q('#ebar [data-act="scan"]')}`), code === 'FILE_CHANGED', 'Scan again is offered when the scan is out of date');
    });
  }

  await check('Enter splits a line and Backspace joins it back', {}, async (win) => {
    await H.openSample(win);
    await H.selectPrompt(win, 'Extract fields');
    await H.caretIn(win, 'Be warm', 8);
    await H.key(win, 'Enter');
    await H.waitFor(win, 'document.querySelectorAll(\'#pb .ln\').length === 8');
    ok((await H.js(win, texts('#pb .t[data-k]'))).includes('brief and exact. Never promise refunds or dates.'), 'the line was split');
    eq(await H.js(win, text('#ebar .msg')), '1 change', 'one change');
    await H.key(win, 'Backspace');
    await H.waitFor(win, 'document.querySelectorAll(\'#pb .ln\').length === 7');
    eq(await H.js(win, 'window.IrisUI.state.edits.size'), 0, 'back to the original: no changes');
  });

  await check('compare: a mismatch opens the two readings side by side', {}, async (win) => {
    await H.openSample(win);
    await H.selectPrompt(win, 'Refund agent');
    eq(await H.js(win, text('#ph-status')), 'needs a look·compare', 'status');
    await H.click(win, q('#ph-status [data-act="compare"]'));
    await H.waitFor(win, q('.cmp'));
    eq(await H.js(win, texts('.cmp-h b')), ['Iris read', 'Claude read'], 'two columns');
    const call = inventory.calls.find((c) => c.name === 'Refund agent');
    eq(await H.js(win, text('.cmp-lead')), L.differenceWords(call.verification, L.scannerReading(call), L.claudeReading(call.verification)), 'what differs');
    eq(await H.js(win, 'document.querySelectorAll(\'.cmp-c:last-child mark.cm\').length > 0 && document.querySelectorAll(\'.cmp-c:first-child .gapm\').length > 0'), true, 'the difference is marked on both sides');
    await H.key(win, 'Escape');
    await H.waitFor(win, `!${q('.cmp')}`);
  });

  await check('Claude’s check runs after a scan when a key is set, with quiet progress', { hasKey: true, verifyOnScan: true, verifyDelayMs: 160 }, async (win) => {
    await H.openSample(win);
    await H.waitFor(win, `/^Checking with Claude/.test(${text('#scanline')})`);
    await H.waitFor(win, `${text('#scanline')} === ''`, 8000);
    const verifies = calls(await log(win), 'verify');
    eq(verifies.length, 1, 'one check');
    await H.selectPrompt(win, 'Triage ticket');
    eq(await H.js(win, text('#ph-status')), '✓Used in an AI request · checked', 'the unchecked prompt is now double-checked');
  });

  await check('independent checking is optional and lives under details', {}, async (win) => {
    await H.openSample(win);
    await H.selectPrompt(win, 'Tag ticket');
    eq(await H.js(win, text('#ph-status')), 'Used in an AI request', 'status');
    await H.click(win, q('.prompt-origin summary'));
    await H.click(win, q('.prompt-origin [data-act="settings"]'));
    await H.waitFor(win, q('#settings'));
    eq(await H.js(win, 'document.activeElement.id'), 'api-key', 'the key field has focus');
  });

  await check('themes: Stone by default; the toggle, legacy shortcuts and Settings switch and remember it', {}, async (win) => {
    eq(await H.js(win, 'document.documentElement.dataset.theme'), 'stone', 'default');
    eq(await H.js(win, 'getComputedStyle(document.body).backgroundColor'), 'rgb(245, 243, 238)', 'cream canvas');
    await H.click(win, q('#theme'));
    eq(await H.js(win, 'document.documentElement.dataset.theme'), 'royal', 'toggle');
    await H.key(win, '1', ['alt']);
    eq(await H.js(win, 'document.documentElement.dataset.theme'), 'royal', 'Alt+1');
    await H.key(win, '2', ['alt']);
    eq(await H.js(win, 'document.documentElement.dataset.theme'), 'nord', 'Alt+2');
    await H.click(win, q('#settings-btn'));
    await H.click(win, q('#settings [data-theme="stone"]'));
    eq(await H.js(win, 'document.documentElement.dataset.theme'), 'stone', 'Settings');
    eq(await H.js(win, `getComputedStyle(document.body).backgroundColor`), 'rgb(245, 243, 238)', 'Stone background');
    eq(calls(await log(win), 'setSettings').map((e) => e.args[0].theme), ['royal', 'royal', 'nord', 'stone'], 'each change is saved in settings');
  });

  await check('a saved theme is used at start', { theme: 'nord' }, async (win) => {
    eq(await H.js(win, 'document.documentElement.dataset.theme'), 'nord', 'theme from settings');
    eq(await H.js(win, `getComputedStyle(document.body).backgroundColor`), 'rgb(46, 52, 64)', 'Nord background');
  });

  await check('settings: the key is set and cleared through the bridge and never comes back', {}, async (win) => {
    await H.key(win, ',', ['control']);
    await H.waitFor(win, q('#settings'));
    await H.type(win, 'sk-ant-test-123');
    await H.click(win, q('#key-save'));
    await H.waitFor(win, `${text('#key-status')} === 'Key saved, encrypted on this computer.'`);
    eq(await H.js(win, `${q('#api-key')}.value`), '', 'the field is cleared');
    eq(await H.js(win, 'window.IrisUI.state.settings.hasKey'), true, 'has a key');
    eq(await H.js(win, 'JSON.stringify(window.IrisUI.state.settings).includes(\'sk-ant\')'), false, 'the key is not kept in the page');
    await H.click(win, q('[data-act="key-clear"]'));
    await H.waitFor(win, `${text('#key-status')} === 'The key was removed.'`);
    eq(await H.js(win, 'window.IrisUI.state.settings.hasKey'), false, 'no key');
    ok((await H.js(win, text('#settings'))).includes('Iris never creates files in your project'), 'data folder note');
    await H.key(win, 'Escape');
    await H.waitFor(win, `!${q('#settings')}`);
  });

  await check('Ctrl+K jumps to a prompt', {}, async (win) => {
    await H.openSample(win);
    await H.key(win, 'k', ['control']);
    await H.waitFor(win, 'document.activeElement && document.activeElement.id === \'jq\'');
    await H.type(win, 'refund');
    eq(await H.js(win, text('.jr.on .jn')), 'Refund agent', 'first match');
    await H.key(win, 'Enter');
    await H.waitFor(win, `${text('#panel h1')} === 'Refund agent'`);
  });

  await check('the project menu: recent projects, Open another folder…, Scan again', {}, async (win) => {
    await H.openSample(win);
    await H.click(win, q('#proj'));
    eq(await H.js(win, texts('.pop .mi span')), ['acme-helpdesk', 'billing-service', 'Open another folder…', 'Scan again'], 'menu');
    await H.click(win, `[...document.querySelectorAll('.pop .mi')].find((m) => m.textContent.includes('Scan again'))`);
    await H.waitFor(win, `${text('#scanline')} === '' && !window.IrisUI.state.scan`);
    eq(calls(await log(win), 'scan').length, 2, 'scanned again');
  });

  await check('without workflows from the core, the prompt library opens grouped by source file', { flows: false }, async (win) => {
    await H.openSample(win);
    eq(await H.js(win, 'document.querySelectorAll(\'.lane.wf\').length'), 0, 'no workflow lanes');
    eq(await H.js(win, `!!${q('.colh')}`), false, 'no STEP columns');
    eq(await H.js(win, text('#workspace-title')), 'Your AI prompts', 'library opens first');
    const files = await H.js(win, texts('.library-group .lane-k'));
    ok(files.includes('Extract') && files.includes('Crew'), 'readable file-derived groups');
    ok((await H.js(win, text('.stats'))).includes('15 prompts'), 'stats');
    await H.click(win, q('[data-browse="workflows"]'));
    ok((await H.js(win, text('.nowf'))).startsWith('No fixed prompt sequence was found'), 'no order is invented');
  });

  await check('split: the board scrolls sideways beside the panel, the open card stays in view; 2560 shows it all', {}, async (win) => {
    await H.openSample(win);
    await H.selectPrompt(win, 'Score answer');
    const unnamed = await H.js(win, '[...document.querySelectorAll(\'button\')].filter((b) => !b.closest(\'[hidden]\') && !(b.textContent.trim() || b.getAttribute(\'aria-label\'))).length');
    eq(unnamed, 0, 'unnamed buttons');
    const seen = `(() => { const sc = ${q('#scroller')}.getBoundingClientRect(); const n = ${q('#map .node.sel')}.getBoundingClientRect(); return n.left >= sc.left - 1 && n.right <= sc.right + 1; })()`;
    for (const [w, h] of [[1280, 820], [1440, 900], [2560, 860]]) {
      win.setContentSize(w, h);
      await H.sleep(300);
      await H.js(win, 'window.IrisUI.open(window.IrisUI.state.sel)');
      await H.sleep(150);
      const r = await H.js(win, `({ page: document.documentElement.scrollWidth > innerWidth, pb: ${q('#pb')}.scrollWidth > ${q('#pb')}.clientWidth + 1, board: ${q('#scroller')}.scrollWidth > ${q('#scroller')}.clientWidth + 1 })`);
      eq(r, { page: false, pb: false, board: w < 2200 }, 'sideways scroll at ' + w);
      eq(await H.js(win, seen), true, 'the open card is in view, clear of the lane headers, at ' + w);
    }
    win.setContentSize(1280, 820);
    await H.sleep(300);
    const sticky = await H.js(win, `(() => { const sc = ${q('#scroller')}; sc.scrollLeft = 0; sc.scrollTop = 0; const a = ${q('.lane-h')}.getBoundingClientRect().left; const t = ${q('.colh')}.getBoundingClientRect().top; sc.scrollLeft = 200; sc.scrollTop = 120; return { lane: ${q('.lane-h')}.getBoundingClientRect().left === a, head: ${q('.colh')}.getBoundingClientRect().top === t, moved: sc.scrollLeft > 0 }; })()`);
    eq(sticky, { lane: true, head: true, moved: true }, 'lane headers stay put sideways, the STEP row stays put going down');
  });

  await check('states and lanes: two calls in a step, an unsaved edit, In tests folded and opened in place', { extras: true }, async (win) => {
    await H.openSample(win);
    eq(await H.js(win, `${nodeBy('Notes task')}.querySelector('.nt').textContent`), '2 calls', 'a step with two calls says so');
    await H.selectPrompt(win, 'Notes task');
    eq(await H.js(win, '[...document.querySelectorAll(\'.vers button\')].length'), 2, 'the version switch is there');
    eq(await H.js(win, '[...document.querySelectorAll(\'.vers button\')].findIndex((b) => b.classList.contains(\'on\'))'), 0, 'the first call is shown');
    await H.key(win, 'Escape');
    eq(await H.js(win, `Boolean(document.querySelector('.lane.tests'))`), false, 'test prompts are not on the main board');
    await H.click(win, q('[data-browse="details"]'));
    ok((await H.js(win, texts('.lane.loose .lane-k'))).includes('In tests (2)'), 'test prompts remain available in Scan details');
    eq(await H.js(win, `document.querySelectorAll('.lane.tests .node').length`), 0, 'folded');
    await H.click(win, q('.lane.tests [data-act="tests"]'));
    eq(await H.js(win, `document.querySelectorAll('.lane.tests .node').length`), 2, 'opens in place');
    eq(await H.js(win, `${q('.lane.tests [data-act="tests"]')}.getAttribute('aria-expanded')`), 'true', 'says it is open');
    await H.click(win, q('[data-browse="workflows"]'));
    const wrap = await H.js(win, `(() => { const cols = [...document.querySelectorAll('.lane.wf')[0].querySelectorAll('.cell')].map((c) => Math.round(c.getBoundingClientRect().left)); const sa = [...document.querySelectorAll('.lane.standalone .node')].map((n) => Math.round(n.getBoundingClientRect().left)); return sa.every((x) => cols.includes(x) || x > cols[cols.length - 1]); })()`);
    eq(wrap, true, 'standalone cards sit on the step columns');
    await editExtractOpen(win);
    eq(await H.js(win, `getComputedStyle(${nodeBy('Extract fields')}.querySelector('.ed')).display`), 'block', 'an unsaved edit shows a dot on the card');
  });

  await check('the stats line stays at the bottom with a soft fade above it', {}, async (win) => {
    await H.openSample(win);
    win.setContentSize(1280, 520);
    await H.sleep(300);
    const r = await H.js(win, `(() => { const s = ${q('.stats')}.getBoundingClientRect(); const f = getComputedStyle(${q('.stats')}, '::before'); return { bottom: Math.round(s.bottom) === innerHeight, fade: f.backgroundImage.includes('gradient') && parseFloat(f.height) > 10 }; })()`);
    eq(r, { bottom: true, fade: true }, 'stats and fade');
    const last = await H.js(win, `(() => { const sc = ${q('#scroller')}; sc.scrollTop = sc.scrollHeight; const lanes = document.querySelectorAll('.lane'); const l = lanes[lanes.length - 1].getBoundingClientRect(); const f = ${q('.stats')}.getBoundingClientRect().top - 28; return l.bottom <= f + 1; })()`);
    eq(last, true, 'scrolled to the end, the last lane clears the fade');
  });

  await check('themes: the provider marks have their own muted hues in Royal and Nord', {}, async (win) => {
    const keys = ['openai', 'anthropic', 'gemini', 'langchain', 'llamaindex', 'crewai', 'litellm', 'other'];
    const read = () => H.js(win, `[${JSON.stringify(keys)}].flat().map((k) => getComputedStyle(document.documentElement).getPropertyValue('--pv-' + k).trim())`);
    const royal = await read();
    await H.key(win, '2', ['alt']);
    const nord = await read();
    ok(royal.every(Boolean) && nord.every(Boolean), 'every mark is defined in both themes');
    eq(new Set(royal).size, keys.length, 'Royal hues are distinct');
    eq(new Set(nord).size, keys.length, 'Nord hues are distinct');
    ok(royal.some((c, i) => c !== nord[i]), 'the hues follow the theme');
  });

  await withProject({ 'prompts.py': 'DEFAULT_SYSTEM_PROMPT = "Be helpful."\n' }, async (dir, tools) => {
    const inv = (await tools.scan()).inv;
    const projectFile = path.join(os.tmpdir(), `iris-template-ui-${process.pid}.json`);
    fs.writeFileSync(projectFile, JSON.stringify({ root: dir, name: 'template-project', inventory: inv }));
    try {
      await check('source templates: visible without AI calls, clearly labelled, editable with diff, save and undo', { projectFile, recents: [] }, async (win) => {
        await H.openSample(win);
        eq(await H.js(win, text('#workspace-title')), 'Your AI prompts', 'source definitions open in the library');
        eq(await H.js(win, texts('.library-row .nm')), ['Default system prompt'], 'the source definition is visible');
        await H.selectPrompt(win, 'Default system prompt');
        ok((await H.js(win, text('.template-notice'))).includes('runtime values'), 'runtime limits are explicit');
        ok((await H.js(win, text('#ph-status'))).includes('use unconfirmed'), 'not claimed to be a checked model request');
        await H.caretIn(win, 'Be helpful.', 'end');
        await H.type(win, ' Be concise.');
        await H.waitFor(win, `${text('#ebar')}.startsWith('1 change')`);
        await H.click(win, q('[data-act="review"]'));
        await H.waitFor(win, `${text('#pb')}.includes('Be helpful. Be concise.')`);
        ok((await H.js(win, text('#pb'))).includes('DEFAULT_SYSTEM_PROMPT'), 'review shows the exact source definition');
        await H.key(win, 's', ['control']);
        await H.waitFor(win, `${text('#ebar')}.includes('Saved into prompts.py')`);
        ok((await H.js(win, text('#pb'))).includes('Be helpful. Be concise.'), 'the template remains open after saving');
        eq(calls(await log(win), 'saveEdits').length, 1, 'one source save');
        eq(tools.read('prompts.py'), 'DEFAULT_SYSTEM_PROMPT = "Be helpful."\n', 'the fake UI never changes the source on disk');
        await H.click(win, q('[data-act="undo-save"]'));
        await H.waitFor(win, `${text('#ebar')}.includes('Undone.')`);
        ok(!(await H.js(win, text('#pb'))).includes('Be concise.'), 'saved source changes can be undone');
      });
    } finally {
      fs.unlinkSync(projectFile);
    }
  });

  await check('sidebar: all prompts and workflows keep their entries and unsaved text', {}, async (win) => {
    await H.openSample(win);
    eq(await H.js(win, text('#nav-flows')), '2', 'workflow count');
    eq(await H.js(win, text('#nav-all')), '15', 'prompt count');
    await H.selectPrompt(win, 'Extract fields');
    await H.caretIn(win, 'Return JSON', 'end');
    await H.type(win, ' Be brief.');
    await H.click(win, q('.editor-heading [data-act="finish-edit"]'));
    await H.click(win, q('[data-browse="all"]'));
    eq(await H.js(win, text('#workspace-title')), 'Your AI prompts', 'library heading');
    eq(await H.js(win, 'document.querySelectorAll(".library-row").length === window.IrisUI.state.model.promptItems.length'), true, 'every recovered prompt appears in the library');
    await H.selectPrompt(win, 'Extract fields');
    ok((await H.js(win, text('#pb'))).includes('Be brief.'), 'unsaved text survives navigation');
    await H.click(win, q('[data-browse="workflows"]'));
    eq(await H.js(win, 'document.querySelectorAll(".lane.wf").length'), 2, 'workflow lanes return');
  });

  await check('selected library design: search, readable prompt, explicit editing and review before save', {}, async (win) => {
    await H.openSample(win, { library: true });
    eq(await H.js(win, text('#workspace-title')), 'Your AI prompts', 'home screen');
    eq(await H.js(win, `${q('#panel')}.hidden`), false, 'a prompt is open immediately');
    eq(await H.js(win, 'document.querySelectorAll("#pb .t[contenteditable]").length'), 0, 'read mode is protected');
    await H.click(win, q('#library-q'));
    await H.type(win, 'refund');
    const names = await H.js(win, texts('.library-row .nm'));
    ok(names.includes('Refund agent'), 'search finds prompt content and names');
    ok(names.length < 15, 'search narrows the list');
    await H.key(win, 'a', ['control']);
    await H.key(win, 'Backspace');
    await H.selectPrompt(win, 'Extract fields');
    eq(await H.js(win, `${q('.prompt-origin')}.open`), false, 'technical details start closed');
    eq(await H.js(win, `getComputedStyle(${q('#pb .ln .g')}).display`), 'none', 'reading does not look like a code editor');
    await H.caretIn(win, 'Return JSON', 'end');
    await H.type(win, ' Use synthetic examples.');
    eq(await H.js(win, 'document.querySelector("[data-act=save]") === null'), true, 'Save is offered only after review');
    await H.key(win, 's', ['control']);
    await H.waitFor(win, q('.df'));
    eq(calls(await log(win), 'saveEdits').length, 0, 'review does not write a file');
    ok(await H.js(win, `Boolean(${q('[data-act="save"]')})`), 'review offers Save');
  });

  await check('library layout fits desktop sizes and keeps the prompt list visible', {}, async (win) => {
    await H.openSample(win, { library: true });
    for (const width of [900, 1280, 1440, 2560]) {
      win.setContentSize(width, 820);
      await H.sleep(150);
      const boxes = await H.js(win, `(() => { const list=${q('#map')}.getBoundingClientRect(), pane=${q('#panel')}.getBoundingClientRect(); return { overflow:document.documentElement.scrollWidth>innerWidth, visible:list.width>0 && pane.width>0, beside:list.right<=pane.left+1, readable:pane.width>=350, footer:${q('.stats')}.getBoundingClientRect().bottom<=innerHeight+1 }; })()`);
      eq(boxes, { overflow:false, visible:true, beside:true, readable:true, footer:true }, 'library fit at '+width);
    }
  });

  await check('overview: all jobs before prompt text, exact sequences, and source-aware drilldown', {}, async (win) => {
    await H.openSample(win, { overview: true });
    eq(await H.js(win, text('#workspace-title')), 'What AI does in your app', 'overview title');
    eq(await H.js(win, 'document.querySelectorAll(".overview-sequence").length'), 2, 'known sequences');
    eq(await H.js(win, 'document.querySelectorAll(".overview-request").length'), 9, 'other requests stay outside sequences');
    eq(await H.js(win, '[...document.querySelectorAll(".overview-sequence:first-of-type .overview-step .nm")].map(e=>e.textContent)'), ['Triage ticket','Extract fields','Write reply','Score answer'], 'step order is preserved');
    ok(!(await H.js(win, text('.overview-content'))).includes('support/prompts.py'), 'file paths stay out of the main overview');
    await H.click(win, `[...document.querySelectorAll('.overview-step')].find(e=>e.textContent==='Extract fields')`);
    await H.waitFor(win, `${text('#panel h1')} === 'Extract fields'`);
    ok((await H.js(win, text('#pb'))).includes('Return JSON'), 'the job opens the actual prompt');
    eq(await H.js(win, 'document.querySelectorAll("#pb .t[contenteditable]").length'), 0, 'opening a step does not edit it');
    await H.key(win, 'Escape');
    eq(await H.js(win, `${q('#panel')}.hidden`), true, 'closing restores the whole overview');
    await H.click(win, q('.overview-stats [data-browse="all"]'));
    eq(await H.js(win, 'document.querySelectorAll(".library-row").length'), 15, 'all prompt text remains in the library');
  });

  await check('overview fits the window before and after opening a step', {}, async (win) => {
    await H.openSample(win, { overview: true });
    for (const width of [900, 1280, 1440, 2560]) {
      win.setContentSize(width, 820);
      await H.sleep(120);
      eq(await H.js(win, 'document.documentElement.scrollWidth > innerWidth'), false, 'no page overflow at '+width);
      await H.click(win, `[...document.querySelectorAll('.overview-step')].find(e=>e.textContent==='Extract fields')`);
      const layout = await H.js(win, `(() => { const map=${q('#map')}.getBoundingClientRect(), panel=${q('#panel')}.getBoundingClientRect(), sc=${q('#scroller')}; return { beside:map.right<=panel.left+1, visible:map.width>=280 && panel.width>=350, contentFits:sc.scrollWidth<=sc.clientWidth+1, pageFits:document.documentElement.scrollWidth<=innerWidth }; })()`);
      eq(layout, { beside:true, visible:true, contentFits:true, pageFits:true }, 'overview and prompt at '+width);
      await H.key(win, 'Escape');
    }
  });

  await check('view size: visible controls, keyboard shortcuts, bounds, and saved preferences', {}, async (win) => {
    await H.openSample(win, { overview: true });
    eq(await H.js(win, text('#zoom-value')), '90%', 'compact default');
    await H.click(win, q('[data-act="zoom-out"]'));
    await H.waitFor(win, `${text('#zoom-value')} === '80%'`);
    eq((await log(win)).filter(e=>e.name==='setSettings').at(-1).args[0], {zoom:0.8}, 'size saved through the bridge');
    await H.key(win, '0', ['control']);
    await H.waitFor(win, `${text('#zoom-value')} === '100%'`);
    await H.key(win, '-', ['control']);
    await H.waitFor(win, `${text('#zoom-value')} === '90%'`);
    await H.key(win, '=', ['control']);
    await H.waitFor(win, `${text('#zoom-value')} === '100%'`);
    for (let i=0;i<5;i++) await H.click(win, q('[data-act="zoom-out"]'));
    eq(await H.js(win, text('#zoom-value')), '70%', 'minimum readable size');
    eq(await H.js(win, `${q('[data-act="zoom-out"]')}.disabled`), true, 'smaller button stops at minimum');
    await H.click(win, q('#zoom-value'));
    await H.waitFor(win, `${text('#zoom-value')} === '100%'`);
  });

  await check('native zoom: overview remains readable and fits from 70% to 130%', {}, async (win) => {
    await H.openSample(win, { overview: true });
    for (const width of [900,1280,2560]) {
      win.setContentSize(width,820);
      for (const zoom of [0.7,0.9,1,1.3]) {
        win.webContents.setZoomFactor(zoom);
        await H.js(win, `window.IrisUI.state.settings.zoom=${zoom}; document.documentElement.style.setProperty('--app-view-scale','${zoom}');`);
        await H.sleep(120);
        eq(await H.js(win, 'document.documentElement.scrollWidth <= innerWidth+1'), true, 'whole page fits '+width+' at '+zoom);
        if (width===1280 && zoom===0.9) {
          const count = await H.js(win, `(() => { const area=${q('#scroller')}.getBoundingClientRect(); return [...document.querySelectorAll('.overview-job')].filter(e=>{const r=e.getBoundingClientRect();return r.top>=area.top && r.bottom<=area.bottom;}).length; })()`);
          ok(count>=9, 'at least nine synthetic jobs are visible at once, got '+count);
        }
        await H.js(win, `[...document.querySelectorAll('.overview-step')].find(e=>e.textContent==='Extract fields').click()`);
        eq(await H.js(win, 'document.documentElement.scrollWidth <= innerWidth+1'), true, 'prompt page fits '+width+' at '+zoom);
        eq(await H.js(win, `${q('#panel')}.getBoundingClientRect().width>=350`), true, 'prompt reader stays usable');
        await H.js(win, `document.querySelector('#panel [data-act="close"]').click()`);
      }
    }
  });

  await withProject({ 'images.mjs': [
    'import OpenAI from "openai";',
    'const client = new OpenAI();',
    'export async function imageJob(flag) {',
    'const draft = await client.responses.create({ input: "Describe a synthetic paper village." });',
    'const N = {',
    'p: { class_type: "CLIPTextEncode", inputs: { text: flag ? `${draft.output_text} close-up of a paper kite` : "close-up of a wooden boat" } },',
    'n: { class_type: "CLIPTextEncode", inputs: { text: "blur" } },',
    's: { class_type: "KSampler", inputs: { positive: ["p", 0], negative: ["n", 0] } },',
    'd: { class_type: "VAEDecode", inputs: { samples: ["s", 0] } },',
    'out: { class_type: "SaveImage", inputs: { images: ["d", 0] } }',
    '}; return N; }',
  ].join('\n') }, async (dir, tools) => {
    const inv = (await tools.scan()).inv;
    const projectFile = path.join(os.tmpdir(), `iris-image-input-ui-${process.pid}.json`);
    fs.writeFileSync(projectFile, JSON.stringify({ root: dir, name: 'synthetic-images', inventory: inv }));
    try {
      await check('image prompts: readable titles, conditions, downstream image impact, and AI result links', { projectFile, recents: [] }, async (win) => {
        await H.openSample(win, { overview: true });
        ok((await H.js(win, text('.overview-dataflow'))).includes('feeds'), 'the overview exposes the model-output dependency');
        await H.click(win, q('.overview-stats [data-browse="all"]'));
        const titles = await H.js(win, texts('.library-row .nm'));
        ok(titles.some((t) => t.includes('close-up of a wooden boat')), 'the alternate prompt is titled by purpose');
        ok(titles.includes('Avoid in image: blur'), 'short negative text is visible');
        await H.selectPrompt(win, 'Avoid in image: blur');
        ok((await H.js(win, text('.prompt-impact'))).includes('should avoid'), 'negative purpose is explicit');
        eq(await H.js(win, texts('.impact-path li')), ['Generate image', 'Decode image', 'Save image'], 'actual downstream links');
        await H.click(win, `[...document.querySelectorAll('.library-row')].find(e=>e.querySelector('.nm').textContent.includes('close-up of a wooden boat'))`);
        ok((await H.js(win, text('.prompt-conditions'))).includes('false'), 'variant condition is shown');
        eq(await H.js(win, 'document.querySelectorAll(".prompt-dependencies").length'), 0, 'the other branch does not inherit the model result');
        await H.click(win, `[...document.querySelectorAll('.library-row')].find(e=>e.querySelector('.nm').textContent.includes('close-up of a paper kite'))`);
        ok((await H.js(win, text('.prompt-dependencies'))).includes('Uses output from'), 'input provenance is shown');
        await H.click(win, q('.prompt-more summary'));
        await H.click(win, q('.prompt-dependencies [data-act="open"]'));
        eq(await H.js(win, text('#panel h1')), 'Image job', 'dependency opens the source model prompt');
        for (const width of [900,1280,2560]) {
          win.setContentSize(width, 820);
          await H.sleep(80);
          eq(await H.js(win, 'document.documentElement.scrollWidth <= innerWidth+1'), true, 'dependency view fits '+width);
        }
      });
    } finally { fs.unlinkSync(projectFile); }
  });

  await withProject({
    'instructions/synthetic_image_generation_prompt_definitions.mjs': 'export const RULES = "Use synthetic paper kites.";\n',
    'pipeline.mjs': [
      'import OpenAI from "openai";',
      'import { RULES } from "./instructions/synthetic_image_generation_prompt_definitions.mjs";',
      'const client = new OpenAI();',
      'export function createDraft(text) { return client.responses.create({ instructions: RULES, input: text }); }',
    ].join('\n'),
  }, async (dir, tools) => {
    const inv = (await tools.scan()).inv;
    const projectFile = path.join(os.tmpdir(), `iris-edit-destination-ui-${process.pid}.json`);
    fs.writeFileSync(projectFile, JSON.stringify({ root: dir, name: 'synthetic-source-link', inventory: inv }));
    try {
      await check('source-linked editing: imported original file, visible Edit, reviewed destination and codebase save', { projectFile, recents: [] }, async (win) => {
        await H.openSample(win, { library: true });
        const target = 'instructions/synthetic_image_generation_prompt_definitions.mjs';
        eq(await H.js(win, texts('.prompt-source-strip .source-destination')), [target], 'the source file, not pipeline.mjs, is the edit destination');
        eq(await H.js(win, `${q('.prompt-origin')}.open`), false, 'editing needs no disclosure');
        eq(await H.js(win, text('.prompt-origin .source-callsite-label')), 'Used in', 'call-site file is labelled separately');
        ok((await H.js(win, text('.prompt-origin .file'))).startsWith('pipeline.mjs:'), 'usage lives in a different file');
        for (const width of [900,1280,2560]) {
          win.setContentSize(width, 820);
          await H.sleep(80);
          eq(await H.js(win, 'document.documentElement.scrollWidth <= innerWidth+1'), true, 'long source destination fits '+width);
        }
        await H.click(win, q('.prompt-source-strip [data-act="edit-prompt"]'));
        await H.caretIn(win, 'Use synthetic paper kites.', 'end');
        await H.type(win, ' Keep them blue.');
        eq(await H.js(win, 'document.querySelectorAll("#panel .btn.primary").length'), 1, 'only Review is primary while dirty');
        await H.click(win, q('[data-act="review"]'));
        await H.waitFor(win, q('.df'));
        eq(await H.js(win, texts('.prompt-source-strip .source-destination')), [target], 'save target is the original imported file');
        ok((await H.js(win, text('#ebar'))).includes(target), 'the destination is beside the final save action');
        eq(await H.js(win, 'document.querySelectorAll("#panel .btn.primary").length'), 1, 'only Save is primary in review');
        await H.click(win, q('[data-act="save"]'));
        await H.waitFor(win, `${text('#ebar')}.includes('Saved into')`);
        eq(calls(await log(win), 'saveEdits').map((e) => e.args[1]), [target], 'Save routes to the source file');
        ok((await H.js(win, `window.rc._file(${JSON.stringify(target)})`)).includes('Keep them blue.'), 'the synthetic code file holds the edit');
        eq(tools.read(target), 'export const RULES = "Use synthetic paper kites.";\n', 'the UI fixture never changes the synthetic file on disk');
      });
    } finally { fs.unlinkSync(projectFile); }
  });

  const groundedDiscovery = structuredClone(inventory.calls.find((c) => c.name === 'Triage ticket'));
  groundedDiscovery.name = 'Explain a synthetic kite';
  groundedDiscovery.analysis = { discovery: { candidateId: 'synthetic-grounded', title: 'Explain a synthetic kite',
    summary: '<img src=x onerror="synthetic()"> describes a paper kite.', confidence: 'likely', sourceChecked: true,
    evidence: [{ file: groundedDiscovery.file, line: groundedDiscovery.line, reason: 'The synthetic input is passed to the model.' }] } };
  const possibleDiscovery = { id: 'synthetic-possible', name: 'Possible custom-model input', file: groundedDiscovery.file, line: groundedDiscovery.line,
    api: { provider: 'synthetic-custom', id: 'discovery.synthetic', kind: 'sdk' }, model: { value: null }, enclosing: { kind: 'module', name: '', qualname: '' },
    prompt: { status: 'unresolved', parts: [] }, verification: { state: 'unchecked' },
    analysis: { discovery: { candidateId: 'synthetic-possible', title: 'Possible custom-model input', summary: 'May guide a synthetic image model.',
      confidence: 'possible', sourceChecked: false, reason: 'The model destination is injected at runtime.',
      evidence: [{ file: 'src/<synthetic>.mjs', line: 7, reason: '<script>synthetic()</script>' }] } } };
  const sharedPossible = structuredClone(possibleDiscovery);
  sharedPossible.id = 'synthetic-possible-shared';
  sharedPossible.name = 'Possible shared-source input';
  sharedPossible.prompt = structuredClone(groundedDiscovery.prompt);
  for (const part of sharedPossible.prompt.parts) for (const segment of part.segments) if (segment.type === 'text') {
    segment.editable = false;
    segment.readonlyReason = 'This speculative reading needs review.';
  }
  const completeDiscovery = { state: 'complete', totalFiles: 3, reviewedFiles: 3, totalChunks: 4, reviewedChunks: 4, cachedChunks: 1,
    contextLimited: true, message: 'Related synthetic helper context was bounded; runtime behavior was not observed.',
    files: [{ file: groundedDiscovery.file, state: 'reviewed' }] };

  await check('Claude discovery: source-checked prompts, visible read-only possibilities, escaped explanations, and manual verification', {
    hasKey: true, verifyOnScan: true, discovery: completeDiscovery, discoveredCalls: [groundedDiscovery, possibleDiscovery, sharedPossible],
    discoveryConnections: [{ from: groundedDiscovery.id, to: possibleDiscovery.id, kind: 'ai-inferred', certainty: 'possible' }],
  }, async (win) => {
    await H.openSample(win, { overview: true });
    eq(calls(await log(win), 'verify').length, 0, 'discovery inside scan does not launch the old verifier again');
    ok((await H.js(win, text('.discovery-coverage summary'))).includes('3 of 3 source files'), 'coverage is explicit');
    ok((await H.js(win, text('.discovery-coverage-note'))).includes('context was bounded'), 'bounded context is visible even when every chunk was reviewed');
    ok((await H.js(win, text('.overview-possible'))).includes('Possible custom-model input'), 'the uncertain candidate stays visible');
    ok((await H.js(win, text('.overview-dataflow'))).includes('Possible connection'), 'AI inference is not labelled confirmed output flow');
    await H.click(win, q('.overview-stats [data-browse="all"]'));
    ok((await H.js(win, texts('.library-row .nm'))).includes('Possible custom-model input'), 'the candidate is in the prompt library');
    await H.selectPrompt(win, 'Possible custom-model input');
    eq(await H.js(win, text('#ph-status')), 'Possible prompt · review needed', 'candidate status');
    eq(await H.js(win, 'document.querySelectorAll("#pb .t[contenteditable],#panel [data-act=edit-prompt]").length'), 0, 'unverified source cannot be edited');
    ok((await H.js(win, text('.prompt-discovery'))).includes('Editing is disabled'), 'read-only reason is visible');
    eq(await H.js(win, 'document.querySelectorAll("#pb script,#pb img").length'), 0, 'evidence cannot inject markup');
    await H.selectPrompt(win, 'Explain a synthetic kite');
    eq(await H.js(win, text('#ph-status')), 'Claude found · source checked', 'source checking has its own status');
    ok((await H.js(win, text('.discovery-explanation'))).includes('<img src=x'), 'the summary is kept as literal explanation text');
    eq(await H.js(win, 'document.querySelectorAll("#pb img").length'), 0, 'Claude summary markup is escaped');
    ok(await H.js(win, `Boolean(${q('.prompt-source-strip [data-act="edit-prompt"]')})`), 'a speculative reading of shared bytes cannot lock grounded original source');
    await H.click(win, q('.prompt-origin summary'));
    await H.click(win, q('.prompt-origin [data-act="check"]'));
    await H.waitFor(win, '!window.IrisUI.state.verifying');
    eq(calls(await log(win), 'verify').length, 1, 'an explicit independent check still runs');
  });

  await check('Claude discovery without a key: persistent explanation and default-on setup setting', {
    discovery: { state: 'disabled', totalFiles: 6, reviewedFiles: 0, totalChunks: 0, reviewedChunks: 0, cachedChunks: 0,
      message: 'Add an Anthropic API key to let Claude discover prompts.' },
  }, async (win) => {
    await H.openSample(win, { library: true });
    ok((await H.js(win, text('.discovery-coverage'))).includes('Add an Anthropic API key'), 'missing discovery is not hidden');
    ok((await H.js(win, text('.library-stats'))).includes('Code scan finished'), 'a code-only scan is not presented as complete discovery');
    await H.click(win, q('.discovery-coverage [data-act="settings"]'));
    eq(await H.js(win, `${q('#discover-on-scan')}.checked`), true, 'discovery defaults on');
    eq(await H.js(win, `${q('#discover-on-scan')}.disabled`), true, 'the key is required');
    eq(await H.js(win, 'document.querySelectorAll("#verify-on-scan").length'), 0, 'no ineffective auto-check control is shown');
    ok((await H.js(win, text('#settings'))).includes('Source code is sent to Anthropic'), 'the data use is clear');
  });

  await check('partial Claude discovery: incomplete counts and errors stay visible across views', {
    hasKey: true, discovery: { state: 'partial', totalFiles: 5, reviewedFiles: 2, totalChunks: 8, reviewedChunks: 3, cachedChunks: 0,
      message: 'Synthetic timeout <script>bad()</script>', files: [{ file: 'src/synthetic.mjs', state: 'error', message: '<img src=x>' }] },
  }, async (win) => {
    await H.openSample(win, { overview: true });
    ok((await H.js(win, text('.discovery-coverage summary'))).includes('incomplete'), 'partial results never claim complete');
    await H.click(win, q('.discovery-coverage summary'));
    ok((await H.js(win, text('.discovery-coverage'))).includes('2 of 5 source files, 3 of 8 sections'), 'both coverage counts are shown');
    eq(await H.js(win, 'document.querySelectorAll(".discovery-coverage script,.discovery-coverage img").length'), 0, 'error strings are escaped');
    await H.click(win, q('.overview-stats [data-browse="all"]'));
    ok((await H.js(win, text('.discovery-coverage'))).includes('Synthetic timeout'), 'the partial-coverage message remains in the library');
  });

  await check('switching off Claude discovery does not silently invoke the legacy auto-verifier', {
    hasKey: true, discoveryOnScan: false, verifyOnScan: true,
    discovery: { state: 'disabled', totalFiles: 4, reviewedFiles: 0, totalChunks: 0, reviewedChunks: 0, cachedChunks: 0,
      message: 'Claude discovery is switched off. These results come from the code scanner only.' },
  }, async (win) => {
    await H.openSample(win, { overview: true });
    await H.sleep(350);
    eq(calls(await log(win), 'verify').length, 0, 'the legacy setting cannot bypass discovery being off');
    ok((await H.js(win, text('.discovery-coverage'))).includes('switched off'), 'the actual scan mode is visible');
  });

  await check('saved discovery explanations are marked earlier and discovery preference is stored', {
    hasKey: true, discoveredCalls: [groundedDiscovery], discovery: { ...completeDiscovery, state: 'reused', message: 'Saved text was checked. Rescan to refresh Claude’s discoveries.' },
  }, async (win) => {
    await H.openSample(win, { library: true });
    await H.selectPrompt(win, 'Explain a synthetic kite');
    ok((await H.js(win, text('.discovery-explanation'))).includes('earlier summary'), 'saved source does not imply a fresh AI explanation');
    ok((await H.js(win, text('.discovery-coverage'))).includes('full discovery needs a rescan'), 'stale discovery is explicit');
    await H.key(win, ',', ['control']);
    await H.click(win, q('#discover-on-scan'));
    await H.waitFor(win, 'window.IrisUI.state.settings.discoveryOnScan === false');
    eq(calls(await log(win), 'setSettings').at(-1).args[0], { discoveryOnScan: false }, 'discovery setting goes through the bridge');
  });

  await check('focused editor: small centered dialog, isolated keyboard focus, draft close and reopen, review and save', {}, async (win) => {
    await H.openSample(win, { overview: true });
    await H.click(win, `[...document.querySelectorAll('.overview-step')].find(e=>e.textContent==='Extract fields')`);
    await H.click(win, q('.source-edit-button'));
    eq(await H.js(win, `${q('#panel')}.getAttribute('role')`), 'dialog', 'Edit opens a dialog');
    eq(await H.js(win, `${q('#panel')}.getAttribute('aria-modal')`), 'true', 'assistive technology sees the focused editor');
    eq(await H.js(win, '[...document.querySelectorAll(".sidebar,#top,#workspace-heading,#map")].every(e=>e.inert)'), true, 'the background is inert');
    eq(await H.js(win, 'document.querySelectorAll("#panel .prompt-origin,#panel .prompt-discovery,#panel .prompt-dependencies").length'), 0, 'editing shows no evidence or flow panels');
    ok((await H.js(win, text('.shared-edit-note'))).includes('shared'), 'shared edits still have a visible warning');
    eq(await H.js(win, texts('#pb .tok')), ['Ticket id', 'Ticket customer name', 'Ticket body'], 'runtime values are preserved');
    await H.js(win, 'document.querySelector("#panel [data-act=finish-edit]").focus()');
    await H.key(win, 'Tab', ['shift']);
    eq(await H.js(win, 'document.activeElement.dataset.act'), 'finish-edit', 'Shift Tab wraps to the footer');
    await H.key(win, 'Tab');
    eq(await H.js(win, 'document.activeElement.closest(".editor-heading") !== null'), true, 'Tab wraps back to the dialog header');
    await H.key(win, 'k', ['control']);
    await H.key(win, 'F5');
    eq(await H.js(win, 'window.IrisUI.state.pop'), null, 'project shortcuts cannot open behind the editor');
    eq(calls(await log(win), 'scan').length, 1, 'a background scan cannot discard the edit session');
    await H.caretIn(win, 'Return JSON', 'end');
    await H.type(win, ' Use synthetic boats.');
    await H.key(win, 'Escape');
    eq(await H.js(win, 'document.body.classList.contains("focus-editor")'), false, 'Escape closes the small editor');
    eq(await H.js(win, `${q('#map')}.inert`), false, 'the overview is usable again');
    ok((await H.js(win, text('#pb'))).includes('Use synthetic boats.'), 'closing retains the draft');
    eq(calls(await log(win), 'saveEdits').length, 0, 'closing does not save');
    await H.click(win, q('.source-edit-button'));
    ok((await H.js(win, text('#pb'))).includes('Use synthetic boats.'), 'reopening retains the draft');
    await H.key(win, 's', ['control']);
    await H.waitFor(win, q('.df'));
    eq(await H.js(win, `${q('#panel')}.getAttribute('role')`), 'dialog', 'review stays in the small window');
    eq(calls(await log(win), 'saveEdits').length, 0, 'review does not write');
    await H.key(win, 'Escape');
    eq(await H.js(win, 'window.IrisUI.state.editing'), true, 'Escape from review returns to editing');
    await H.key(win, 's', ['control']);
    await H.waitFor(win, q('.df'));
    await H.click(win, q('[data-act="save"]'));
    await H.waitFor(win, `${text('#ebar')}.includes('Saved into')`);
    eq(await H.js(win, 'document.body.classList.contains("focus-editor")'), false, 'successful save returns to the reader');
    eq(calls(await log(win), 'saveEdits').map(e=>e.args[1]), ['support/prompts.py'], 'the source definition receives the edit');
  });

  await check('focused editor: compact geometry and reachable actions with long text across sizes and zoom', {}, async (win) => {
    await H.openSample(win, { library: true });
    await H.selectPrompt(win, 'Extract fields');
    await H.caretIn(win, 'Return JSON', 'end');
    await H.type(win, ' Synthetic instructions for a paper boat.'.repeat(90));
    for (const width of [600,900,1280,2560]) {
      win.setContentSize(width, 820);
      for (const zoom of [0.7,1,1.3]) {
        win.webContents.setZoomFactor(zoom);
        await H.sleep(90);
        const geometry = await H.js(win, `(() => { const p=${q('#panel')}.getBoundingClientRect(), b=${q('#ebar')}.getBoundingClientRect(), pb=${q('#pb')}; return { centered:Math.abs((p.left+p.right)/2-innerWidth/2)<2 && Math.abs((p.top+p.bottom)/2-innerHeight/2)<2, compact:p.width<=721, fits:p.left>=0&&p.right<=innerWidth+1&&p.top>=0&&p.bottom<=innerHeight+1, footer:b.top>=p.top&&b.bottom<=p.bottom+1, scrolls:pb.scrollHeight>pb.clientHeight, pageFits:document.documentElement.scrollWidth<=innerWidth+1 }; })()`);
        eq(geometry, { centered:true,compact:true,fits:true,footer:true,scrolls:true,pageFits:true }, 'dialog fits '+width+' at '+zoom);
      }
    }
    win.webContents.setZoomFactor(1);
    win.setContentSize(900,820);
    await H.sleep(100);
    await H.click(win, q('[data-act="review"]'));
    await H.waitFor(win, q('.df'));
    const reviewFits = await H.js(win, `(() => { const p=${q('#panel')}.getBoundingClientRect(), b=${q('[data-act="save"]')}.getBoundingClientRect(); return b.top>=p.top && b.bottom<=p.bottom && b.right<=p.right; })()`);
    eq(reviewFits, true, 'Save stays visible with a long diff');
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`ui.e2e: ${results.length - failed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});
