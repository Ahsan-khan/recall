'use strict';

const path = require('path');
const { app, BrowserWindow, Menu, shell } = require('electron');
const ollama = require('ollama').default;
const settings = require('./settings');
const { registerIpc } = require('./ipc');

function createWindow() {
  const { width, height } = settings.get('windowBounds');
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 720,
    minHeight: 480,
    title: 'Quillnest',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', () => settings.set('windowBounds', win.getBounds()));
  return win;
}

/** Loads the model into memory in the background, so the first real request is fast. */
async function warmUpModel() {
  try {
    await ollama.generate({
      model: settings.get('model'),
      prompt: 'Reply with the single word ready.',
      keep_alive: '30m',
    });
  } catch (error) {
    console.warn('Ollama is not reachable yet:', error.message);
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerIpc();
  createWindow();
  warmUpModel();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
