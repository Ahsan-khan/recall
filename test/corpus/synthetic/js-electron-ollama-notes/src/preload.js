'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quill', {
  listNotes: () => ipcRenderer.invoke('notes:list'),
  getNote: (id) => ipcRenderer.invoke('notes:get', id),
  saveNote: (note) => ipcRenderer.invoke('notes:save', note),
  deleteNote: (id) => ipcRenderer.invoke('notes:delete', id),
  exportNote: (id) => ipcRenderer.invoke('notes:export', id),
  summarize: (id) => ipcRenderer.invoke('ai:summarize', id),
  tag: (id) => ipcRenderer.invoke('ai:tag', id),
  suggestTitle: (id) => ipcRenderer.invoke('ai:title', id),
  ask: (question) => ipcRenderer.invoke('ai:ask', question),
  getSetting: (key) => ipcRenderer.invoke('settings:get', key),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),
});
