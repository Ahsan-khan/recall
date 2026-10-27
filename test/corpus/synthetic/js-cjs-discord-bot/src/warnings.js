'use strict';

const fs = require('fs');
const config = require('./config');

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(config.warningsFile, 'utf8'));
  } catch {
    return {};
  }
}

function add(userId, reason) {
  const all = readAll();
  all[userId] = [...(all[userId] || []), { reason, at: new Date().toISOString() }];
  fs.writeFileSync(config.warningsFile, JSON.stringify(all, null, 2));
  return all[userId].length;
}

function list(userId) {
  return readAll()[userId] || [];
}

module.exports = { add, list };
