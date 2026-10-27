'use strict';
// Renders an SVG logo to a square PNG with a transparent background, in a hidden window (never
// shown). Used for design/assets/iris-flower.svg -> src/renderer/brand/iris.png.
// Usage (from recall/): node scripts/run-electron.js design/render-logo.js <in.svg> <out.png> [size]

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'iris-logo-')));
// argv: [electron, this script, in.svg, out.png, size?]
const [inFile, outFile, sizeArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const size = /^\d+$/.test(sizeArg || '') ? Number(sizeArg) : 1024;

app.whenReady().then(async () => {
  if (!inFile || !outFile) throw new Error('Give the SVG file and the PNG file to write.');
  const svg = fs.readFileSync(path.resolve(inFile), 'utf8');
  const win = new BrowserWindow({ show: false, width: 200, height: 200, webPreferences: { offscreen: true, sandbox: true } });
  await win.loadURL('data:text/html,<!doctype html><meta charset="utf-8"><body></body>');
  const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = ${size}; c.height = ${size};
      c.getContext('2d').drawImage(img, 0, 0, ${size}, ${size});
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('The SVG could not be drawn.'));
    img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg, 'utf8').toString('base64'))};
  })`);
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(path.resolve(outFile), Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log('wrote', path.resolve(outFile), size + 'x' + size);
  app.quit();
}).catch((e) => { console.error(e.message); app.exit(1); });
