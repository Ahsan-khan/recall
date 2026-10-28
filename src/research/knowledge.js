'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { readJson, inside } = require('./store');
const { selectHints } = require('./hints');

async function loadHints(directory, { projectRoot, now } = {}) {
  const empty = { hints: [], revision: '', warnings: [] };
  try {
    const real = await fs.realpath(directory);
    const root = projectRoot ? await fs.realpath(projectRoot) : null;
    if (root && inside(root, real)) return { ...empty, warnings: ['Research guidance was ignored because its store is inside the project.'] };
    const state = await readJson(path.join(real, 'state.json'));
    if (state.version !== 1 || !Array.isArray(state.findings)) throw new Error('Invalid research store.');
    return selectHints(state.findings, { now });
  } catch (error) {
    return error.code === 'ENOENT' ? empty : { ...empty, warnings: ['Research guidance could not be read; source discovery still runs.'] };
  }
}

module.exports = { loadHints };
