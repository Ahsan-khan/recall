'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  model: 'llama3.2',
  theme: 'system',
  autoTag: true,
  windowBounds: { width: 1100, height: 760 },
};

let current = null;

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function load() {
  if (current) return current;
  try {
    current = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    current = { ...DEFAULTS };
  }
  return current;
}

function get(key) {
  return load()[key];
}

function set(key, value) {
  load()[key] = value;
  fs.writeFileSync(settingsFile(), JSON.stringify(current, null, 2));
}

module.exports = { get, set };
