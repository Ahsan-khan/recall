'use strict';

const fs = require('fs');
const { ipcMain, dialog, BrowserWindow } = require('electron');
const store = require('./store');
const settings = require('./settings');
const { summarizeNote } = require('./summarize');
const { tagNote, suggestTitle } = require('./tagger');
const { askNotes } = require('./ask');

function registerIpc() {
  ipcMain.handle('notes:list', () => store.listNotes());
  ipcMain.handle('notes:get', (_event, id) => store.getNote(id));
  ipcMain.handle('notes:delete', (_event, id) => store.deleteNote(id));

  ipcMain.handle('notes:save', async (_event, note) => {
    const saved = store.saveNote(note);
    if (settings.get('autoTag') && saved.body.length > 40) {
      tagNote(saved.id).catch((error) => console.error('auto-tag failed', error));
    }
    return saved;
  });

  ipcMain.handle('notes:export', async (event, id) => {
    const note = store.getNote(id);
    const win = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: `${note.title}.md` });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, `# ${note.title}\n\n${note.body}\n`);
    return true;
  });

  ipcMain.handle('ai:summarize', (_event, id) => summarizeNote(id));
  ipcMain.handle('ai:tag', (_event, id) => tagNote(id));
  ipcMain.handle('ai:title', (_event, id) => suggestTitle(id));
  ipcMain.handle('ai:ask', (_event, question) => askNotes(question));

  ipcMain.handle('settings:get', (_event, key) => settings.get(key));
  ipcMain.handle('settings:set', (_event, key, value) => settings.set(key, value));
}

module.exports = { registerIpc };
