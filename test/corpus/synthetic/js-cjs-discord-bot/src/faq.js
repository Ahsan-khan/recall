'use strict';

const fs = require('fs');
const config = require('./config');

let entries = null;

function load() {
  if (!entries) entries = JSON.parse(fs.readFileSync(config.faqFile, 'utf8'));
  return entries;
}

/**
 * The FAQ entries that share the most words with the question.
 * @param {string} question
 * @param {number} limit
 */
function search(question, limit = 3) {
  const words = new Set(question.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
  return load()
    .map((entry) => ({
      entry,
      score: entry.question.toLowerCase().split(/\W+/).filter((w) => words.has(w)).length,
    }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((hit) => hit.entry);
}

function reload() {
  entries = null;
  return load().length;
}

module.exports = { search, reload };
