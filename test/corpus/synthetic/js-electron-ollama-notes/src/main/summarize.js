'use strict';

const fs = require('fs');
const path = require('path');
const ollama = require('ollama').default;
const store = require('./store');
const settings = require('./settings');

const SUMMARIZE_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'summarize.md'), 'utf8');

/**
 * Summarizes one note and stores the summary on it.
 * @param {string} id
 * @returns {Promise<string>}
 */
async function summarizeNote(id) {
  const note = store.getNote(id);
  if (!note) throw new Error(`No note with id ${id}`);

  const response = await ollama.chat({
    model: settings.get('model'),
    messages: [
      { role: 'system', content: SUMMARIZE_PROMPT },
      { role: 'user', content: note.body },
    ],
    options: { temperature: 0.2 },
  });

  const summary = response.message.content.trim();
  store.saveNote({ id, summary });
  return summary;
}

module.exports = { summarizeNote };
