'use strict';
// Captures a design prototype's states as PNGs in hidden offscreen windows (never shown).
// Usage (from recall/): node scripts/run-electron.js design/capture.js <directionId> [stateName ...]
// design/directions/<id>/states.js exports [{ name, width?, height?, setup? }]; setup is a JS
// string run in the page after load (it may return a Promise). Shots go to design/shots/<id>/.

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

app.commandLine.appendSwitch('force-device-scale-factor', '1');
// Each state gets a fresh window; don't let Electron quit between them.
app.on('window-all-closed', () => {});

const args = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('capture.js'));
const [id, ...only] = args;
const DIR = path.join(__dirname, 'directions', id || '');
const OUT = path.join(__dirname, 'shots', id || '');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shoot(state, index) {
  const width = state.width || 1440;
  const height = state.height || 900;
  const win = new BrowserWindow({
    show: false, width, height, useContentSize: true, paintWhenInitiallyHidden: true,
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const errors = [];
  win.webContents.on('console-message', (event) => {
    const level = event.level !== undefined ? event.level : event.params && event.params.level;
    if (level === 'error' || level === 3) errors.push(event.message || (event.params && event.params.message));
  });
  win.webContents.on('preload-error', (_e, _p, err) => errors.push(String(err)));
  // A fresh offscreen window sometimes fails its first load (ERR_FAILED); retry like ui-harness.js.
  for (let attempt = 1; ; attempt++) {
    try {
      await win.loadFile(path.join(DIR, 'index.html'));
      break;
    } catch (err) {
      if (attempt >= 4) { win.destroy(); throw err; }
      await sleep(400);
    }
  }
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  if (state.setup) await win.webContents.executeJavaScript(`(async () => { ${state.setup}\n })()`);
  await sleep(state.wait || 450);
  const image = await win.webContents.capturePage();
  const file = path.join(OUT, `${String(index + 1).padStart(2, '0')}-${state.name}.png`);
  fs.writeFileSync(file, image.toPNG());
  win.destroy();
  console.log(`${errors.length ? 'ERRORS' : 'ok    '} ${path.relative(path.join(__dirname, '..'), file)} ${width}x${height}`);
  for (const e of errors) console.log('       page error: ' + e);
  return errors.length;
}

app.whenReady().then(async () => {
  if (!id || !fs.existsSync(path.join(DIR, 'states.js'))) {
    console.error(`No design/directions/${id || '<id>'}/states.js`);
    app.exit(2);
    return;
  }
  const states = require(path.join(DIR, 'states.js'));
  fs.mkdirSync(OUT, { recursive: true });
  let failures = 0;
  for (const [i, s] of states.entries()) {
    if (only.length && !only.includes(s.name)) continue;
    try {
      failures += await shoot(s, i);
    } catch (err) {
      failures++;
      console.log(`FAILED ${s.name}: ${err.message}`);
    }
  }
  console.log(failures ? `DONE with ${failures} problem(s)` : 'DONE, no problems');
  app.exit(failures ? 1 : 0);
});
