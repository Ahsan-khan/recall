'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { app } = require('electron');

let notes = null;

function notesFile() {
  return path.join(app.getPath('userData'), 'notes.json');
}

function load() {
  if (notes) return notes;
  try {
    notes = JSON.parse(fs.readFileSync(notesFile(), 'utf8'));
  } catch {
    notes = [];
  }
  return notes;
}

function persist() {
  const tmp = `${notesFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(notes, null, 2));
  fs.renameSync(tmp, notesFile());
}

function listNotes() {
  return load()
    .map(({ id, title, updatedAt, tags }) => ({ id, title, updatedAt, tags }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function getNote(id) {
  return load().find((note) => note.id === id) || null;
}

function saveNote(input) {
  const all = load();
  const now = new Date().toISOString();
  const existing = all.find((note) => note.id === input.id);
  if (existing) {
    Object.assign(existing, input, { updatedAt: now });
  } else {
    all.push({ id: randomUUID(), title: 'Untitled', body: '', tags: [], createdAt: now, ...input, updatedAt: now });
  }
  persist();
  return existing || all[all.length - 1];
}

function deleteNote(id) {
  notes = load().filter((note) => note.id !== id);
  persist();
}

function allTags() {
  return [...new Set(load().flatMap((note) => note.tags || []))].sort();
}

function setTags(id, tags) {
  const note = getNote(id);
  if (!note) return;
  note.tags = tags;
  persist();
}

/** Plain word-overlap search: good enough for a few thousand notes. */
function search(query, limit = 5) {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  return load()
    .map((note) => {
      const text = `${note.title} ${note.body}`.toLowerCase();
      const score = words.reduce((sum, w) => sum + (text.includes(w) ? 1 : 0), 0);
      return { note, score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((hit) => hit.note);
}

module.exports = { listNotes, getNote, saveNote, deleteNote, allTags, setTags, search };
