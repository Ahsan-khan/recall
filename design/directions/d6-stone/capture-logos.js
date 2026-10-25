'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'recall-logo-study-')));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadFile(path.join(__dirname, 'logo-study.html'));
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  await new Promise((r) => setTimeout(r, 200));
  const out = path.join(__dirname, '..', '..', 'shots', 'd6-stone', 'arrow-studies.png');
  fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG());
  console.log(out);
  win.destroy();
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
