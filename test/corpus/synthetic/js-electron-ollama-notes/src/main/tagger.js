'use strict';

const { Ollama } = require('ollama');
const store = require('./store');
const settings = require('./settings');

const client = new Ollama({ host: process.env.OLLAMA_HOST || 'http://127.0.0.1:11434' });

const TAGGER_SYSTEM = `You file notes in a personal notebook by adding tags.
Pick between one and four tags for the note. Reuse an existing tag whenever one fits, and keep new tags to one or two lowercase words.
Never tag a note with a person's name unless the note is mainly about that person.
Answer with JSON only, in this shape: {"tags": ["..."]}`;

async function tagNote(id) {
  const note = store.getNote(id);
  if (!note) return [];
  const existing = store.allTags();

  const response = await client.chat({
    model: settings.get('model'),
    format: 'json',
    messages: [
      { role: 'system', content: TAGGER_SYSTEM },
      { role: 'user', content: `Existing tags: ${existing.join(', ')}\n\nTitle: ${note.title}\n\n${note.body}` },
    ],
  });

  const { tags } = JSON.parse(response.message.content);
  store.setTags(id, tags.slice(0, 4));
  return tags;
}

async function suggestTitle(id) {
  const note = store.getNote(id);
  if (!note) return '';
  const response = await client.generate({
    model: settings.get('model'),
    system: 'You suggest a title for a note. Reply with the title only: at most eight words, no quotes, and no full stop at the end.',
    prompt: `Suggest a title for this note:\n\n${note.body.slice(0, 4000)}`,
    options: { temperature: 0.3 },
  });
  return response.response.trim();
}

module.exports = { tagNote, suggestTitle };
