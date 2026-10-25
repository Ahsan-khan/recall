'use strict';
// The approved AI prompt cards and return arrow, also used in the app. No window is opened.
const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'recall-icon-')));
app.whenReady().then(() => {
  const source = path.join(__dirname, '..', 'src', 'renderer', 'brand', 'recall.png');
  const icon = nativeImage.createFromPath(source);
  if (icon.isEmpty()) throw new Error('The Recall logo could not be read.');
  const out = path.join(__dirname, '..', 'build', 'icon.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, icon.resize({ width: 512, height: 512, quality: 'best' }).toPNG());
  console.log('wrote', out);
  app.quit();
}).catch((e) => { console.error(e.message); app.exit(1); });
