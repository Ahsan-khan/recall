'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'recall-stone-preview-')));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  const out = path.join(__dirname, '..', '..', 'shots', 'd6-stone');
  fs.mkdirSync(out, { recursive: true });
  for (const [name, width, height, split] of [['overview', 1440, 900, false], ['prompt', 1440, 900, true], ['compact', 1280, 820, true]]) {
    const win = new BrowserWindow({ width, height, show: false, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await win.loadFile(path.join(__dirname, 'index.html'));
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    if (split) await win.webContents.executeJavaScript('StonePreview.open()');
    await new Promise((r) => setTimeout(r, 300));
    fs.writeFileSync(path.join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    console.log(name, await win.webContents.executeJavaScript('({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,cards:document.querySelectorAll(".step").length})'));
    win.destroy();
  }
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
