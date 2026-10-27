'use strict';

const fs = require('fs');
const path = require('path');
const ollama = require('ollama').default;
const store = require('./store');
const settings = require('./settings');

const ASK_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'ask.md'), 'utf8');

/**
 * Answers a question from the notes that match it best.
 * @param {string} question
 * @returns {Promise<string>}
 */
async function askNotes(question) {
  const context = store
    .search(question, 6)
    .map((note) => `## ${note.title}\n${note.body}`)
    .join('\n\n');

  const messages = [{ role: 'system', content: ASK_PROMPT }];
  messages.push({ role: 'system', content: 'Notes you may quote from:\n\n' + context });
  messages.push({ role: 'user', content: question });

  const response = await ollama.chat({ model: settings.get('model'), messages });
  return response.message.content;
}

module.exports = { askNotes };
