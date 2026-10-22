'use strict';
// Launches Electron with ELECTRON_RUN_AS_NODE removed. Some hosts (for example VS Code
// terminals) set it, which makes Electron start as plain Node. Adapted from Recaller's
// scripts/run-electron.js; the working directory is always recall/.
//
// Usage: node scripts/run-electron.js <app folder or main script> [args...]
//   npm start  ->  node scripts/run-electron.js .

const { spawn } = require('node:child_process');
const path = require('node:path');

const APP_DIR = path.join(__dirname, '..');

/**
 * Returns the path of the Electron binary, or exits with a plain message when it is missing.
 * @returns {string}
 */
function electronBinary() {
  try {
    return require('electron'); // under plain Node this resolves to the binary's path
  } catch (err) {
    console.error('Electron is not installed correctly: ' + err.message);
    console.error('Run "node node_modules/electron/install.js" in ' + APP_DIR + ' and try again.');
    return process.exit(1);
  }
}

/**
 * Copies an environment without ELECTRON_RUN_AS_NODE. Windows variable names are
 * case-insensitive, so every spelling of the name is removed.
 * @param {Record<string, string | undefined>} source
 * @returns {Record<string, string | undefined>}
 */
function electronEnv(source) {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key];
  }
  return env;
}

function main() {
  const child = spawn(electronBinary(), process.argv.slice(2), {
    stdio: 'inherit',
    env: electronEnv(process.env),
    cwd: APP_DIR,
    windowsHide: false,
  });
  child.on('error', (err) => {
    console.error('Could not start Electron: ' + err.message);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    if (signal) console.error('Electron stopped by ' + signal);
    process.exit(code === null ? 1 : code);
  });
}

main();
