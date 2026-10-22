'use strict';
// Opens the three design prototypes in one window for the owner to compare.
// Usage (from recall/): npm run designs   (or node scripts/run-electron.js design/viewer.js)
// Menu "Designs": Library (Ctrl+1), Flows (Ctrl+2), Tracker (Ctrl+3). The prototypes run on
// the real scans of the sample repos; saving and Claude's check are simulated, nothing is written.

const path = require('node:path');
const { app, BrowserWindow, Menu } = require('electron');

const DIRECTIONS = [
  { label: 'Workflow map: Nord / Royal (Alt+1/2 switch themes)', id: 'd5-map', key: 'CmdOrCtrl+5' },
  { label: 'Simple: just the prompt (new colours; Alt+1/2/3 switch schemes)', id: 'd4-simple', key: 'CmdOrCtrl+4' },
  { label: 'Library: one prompt at a time, like a document', id: 'd1-library', key: 'CmdOrCtrl+1' },
  { label: 'Flows: your workflows as pipelines of steps', id: 'd2-flows', key: 'CmdOrCtrl+2' },
  { label: 'Tracker: every prompt in one table', id: 'd3-tracker', key: 'CmdOrCtrl+3' },
];

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1440, height: 900, show: false, title: 'Recall: design options',
    backgroundColor: '#082a1f',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const open = (d) => {
    win.loadFile(path.join(__dirname, 'directions', d.id, 'index.html'));
    win.setTitle(`Recall: design options (${d.label.split(':')[0]})`);
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Designs', submenu: DIRECTIONS.map((d) => ({ label: d.label, accelerator: d.key, click: () => open(d) })) },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  ]));
  win.webContents.on('page-title-updated', (e) => e.preventDefault());
  win.once('ready-to-show', () => win.show());
  open(DIRECTIONS[0]);
});

app.on('window-all-closed', () => app.quit());
