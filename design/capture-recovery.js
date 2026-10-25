'use strict';

// Read-only check of the real renderer on a project. Saves and checks are faked in memory.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { scanProject } = require('../src/core');
const H = require('../src/renderer/fixtures/ui-harness');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'recall-recovery-ui-')));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const root = process.argv[2];
  if (!root) throw new Error('Pass a project folder to read.');
  const width = Number(process.argv[3]) || 1440;
  const height = width === 1280 ? 820 : 900;
  const inventory = await scanProject(root, { verify: false });
  const snapshot = path.join(os.tmpdir(), `recall-recovery-${process.pid}.json`);
  fs.writeFileSync(snapshot, JSON.stringify({ root: path.resolve(root), name: path.basename(root), inventory }));
  let win;
  try {
    win = await H.openPage({ projectFile: snapshot, scanDelayMs: 0, hasKey: false, verifyOnScan: false }, { width, height });
    await H.openSample(win);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 5, y: 5 });
    await H.sleep(100);
    const out = path.join(__dirname, 'shots', 'recovery', path.basename(root));
    fs.mkdirSync(out, { recursive: true });
    await H.shot(win, path.join(out, `board-${width}.png`));
    const selected = inventory.templates[0] || inventory.calls.find((c) => c.id === inventory.flows?.[0]?.steps[0]?.callIds[0]) || inventory.calls[0];
    if (selected) {
      await H.js(win, `window.RecallUI.open(${JSON.stringify(selected.id)})`);
      await H.sleep(150);
      await H.shot(win, path.join(out, `panel-${width}.png`));
    }
    const visible = await H.js(win, `({ templates:document.querySelectorAll('.lane.templates .node').length, editable:document.querySelectorAll('#pb [contenteditable="plaintext-only"]').length, labelled:!!document.querySelector('.template-notice'), overflow:document.documentElement.scrollWidth>innerWidth })`);
    console.log(JSON.stringify({ calls: inventory.calls.length, sourceTemplates: inventory.templates.length, visible }, null, 2));
  } finally {
    if (win) await H.closePage(win);
    fs.unlinkSync(snapshot);
  }
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
