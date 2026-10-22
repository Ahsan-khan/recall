'use strict';
// Renders build/icon.png (512×512): Recaller's green tile with a { } code mark instead of the leaf,
// so the two apps sit side by side without looking alike. Hidden window, never shown.
// Run with: npm run icon

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

app.commandLine.appendSwitch('force-device-scale-factor', '1');

const SIZE = 512;

const html = `<!doctype html><html><head><style>html,body{margin:0;overflow:hidden;background:transparent}svg{display:block}</style></head><body>
<svg width="${SIZE}" height="${SIZE}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#63ad72"/>
      <stop offset="1" stop-color="#1f5530"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.3" cy="0.2" r="0.8">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="16" y="16" width="480" height="480" rx="116" fill="url(#bg)"/>
  <rect x="16" y="16" width="480" height="480" rx="116" fill="url(#glow)"/>
  <g fill="none" stroke="#eaf6dc" stroke-width="34" stroke-linecap="round" stroke-linejoin="round">
    <path d="M206 136 C168 136 160 156 160 186 L160 222 C160 244 148 256 124 256 C148 256 160 268 160 290 L160 326 C160 356 168 376 206 376"/>
    <path d="M306 136 C344 136 352 156 352 186 L352 222 C352 244 364 256 388 256 C364 256 352 268 352 290 L352 326 C352 356 344 376 306 376"/>
  </g>
  <circle cx="256" cy="256" r="22" fill="#eaf6dc"/>
</svg></body></html>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: SIZE, height: SIZE, show: false, transparent: true, frame: false, useContentSize: true });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  if (image.isEmpty()) {
    console.error('icon: empty capture');
    app.exit(1);
    return;
  }
  const out = path.join(__dirname, '..', 'build', 'icon.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, image.resize({ width: SIZE, height: SIZE }).toPNG());
  console.log('wrote', out, image.getSize());
  app.quit();
});
