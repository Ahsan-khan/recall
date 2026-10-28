'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_STATE_BYTES = 32 * 1024 * 1024;
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
const emptyState = () => ({ version: 1, jobs: [], findings: [], events: [], nextSweepAt: 0 });

async function readJson(file, maxBytes = MAX_STATE_BYTES) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > maxBytes) throw new Error('Research record exceeds its storage limit.');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function atomicJson(file, value) {
  const text = JSON.stringify(value, null, 2);
  if (Buffer.byteLength(text) > MAX_STATE_BYTES) throw new Error('Research storage is full. Archive reviewed records before continuing.');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp-' + crypto.randomUUID();
  try {
    const handle = await fs.open(temporary, 'wx');
    try { await handle.writeFile(text, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
}

function inside(root, candidate) {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return !rel || !rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel);
}

async function resolveLocation(target) {
  const suffix = [];
  let current = path.resolve(target);
  for (;;) {
    try { return path.join(await fs.realpath(current), ...suffix.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      suffix.push(path.basename(current));
      current = parent;
    }
  }
}

class ResearchStore {
  constructor(directory, { forbiddenRoots = [] } = {}) {
    if (!directory || !path.isAbsolute(directory)) throw new Error('Research data directory must be absolute.');
    this.directory = path.resolve(directory);
    this.forbiddenRoots = forbiddenRoots.map((root) => path.resolve(root));
    if (forbiddenRoots.some((root) => inside(root, this.directory))) throw new Error('Research data must stay outside project folders.');
    this.file = path.join(this.directory, 'state.json');
    this.lockFile = path.join(this.directory, 'worker.lock');
    this.locked = false;
  }

  async checkLocation() {
    // Resolve existing ancestors before creating anything, including when the
    // selected folder does not exist yet beneath a Windows junction.
    const target = await resolveLocation(this.directory);
    for (const root of this.forbiddenRoots) {
      if (inside(await resolveLocation(root), target)) throw new Error('Research data must stay outside project folders.');
    }
  }

  async read() {
    await this.checkLocation();
    try {
      const state = await readJson(this.file);
      if (!state || state.version !== 1 || !Array.isArray(state.jobs) || !Array.isArray(state.findings) || !Array.isArray(state.events)) {
        throw new Error('Research state is invalid; preserve it for recovery.');
      }
      return state;
    } catch (error) {
      if (error.code === 'ENOENT') return emptyState();
      throw error; // Never overwrite a corrupt checkpoint with an empty one.
    }
  }

  async save(state) {
    if (!this.locked) throw new Error('Research writes require the worker lock.');
    if (state.jobs.length > 600) {
      const terminal = state.jobs.filter((job) => ['done', 'partial', 'failed', 'cancelled'].includes(job.status));
      const archive = terminal.slice(0, Math.max(0, state.jobs.length - 500));
      for (const job of archive) {
        if (!/^[a-f0-9-]{36}$/.test(job.id)) throw new Error('Invalid archived job identity.');
        await atomicJson(path.join(this.directory, 'jobs', job.id + '.json'), job);
      }
      const ids = new Set(archive.map((job) => job.id));
      state.jobs = state.jobs.filter((job) => !ids.has(job.id));
      state.archivedJobs = (state.archivedJobs || 0) + archive.length;
    }
    if (state.jobs.length > 2000 || state.findings.length > 1000) throw new Error('Research queue is full. Archive reviewed records before continuing.');
    state.events = state.events.slice(-500);
    await atomicJson(this.file, state);
  }

  async withLock(action) {
    if (this.locked) throw new Error('Research worker is already running.');
    await this.checkLocation();
    await fs.mkdir(this.directory, { recursive: true });
    const nonce = crypto.randomUUID();
    const acquire = async () => {
      const handle = await fs.open(this.lockFile, 'wx');
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, nonce }), 'utf8'); await handle.sync(); }
      finally { await handle.close(); }
    };
    try { await acquire(); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      // Serialize recovery itself. Rechecking a nonce followed by unlink alone
      // would allow two recoverers to delete one another's newly acquired lock.
      const recoveryFile = this.lockFile + '.recover';
      let guard;
      try { guard = await fs.open(recoveryFile, 'wx'); }
      catch { throw new Error('Research lock recovery is already in progress; preserve the lock if interrupted.'); }
      try {
        let owner;
        try { owner = await readJson(this.lockFile, 4096); } catch { throw new Error('Research lock cannot be verified; preserve it for recovery.'); }
        if (!Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error('Research lock cannot be verified.');
        let alive = true;
        try { process.kill(owner.pid, 0); } catch (failure) { if (failure.code === 'ESRCH') alive = false; }
        if (alive) throw new Error('Another research worker owns this data directory.');
        await fs.unlink(this.lockFile);
        await acquire();
      } finally { await guard.close(); await fs.rm(recoveryFile, { force: true }); }
    }
    this.locked = true;
    try { return await action(); } finally {
      this.locked = false;
      const owner = await readJson(this.lockFile, 4096).catch(() => null);
      if (owner && owner.nonce === nonce) await fs.unlink(this.lockFile);
    }
  }

  async saveSource(source) {
    if (!this.locked) throw new Error('Research writes require the worker lock.');
    if (!source || typeof source.content !== 'string' || Buffer.byteLength(source.content) > 512 * 1024
      || source.sha256 !== hash(source.content) || !/^[a-f0-9]{64}$/.test(source.sha256)) throw new Error('Source content does not match its evidence hash.');
    const key = hash(JSON.stringify([source.url, source.sha256, source.fetchedAt, source.id,
      source.parentKey, source.startChar, source.endChar]));
    const target = path.join(this.directory, 'evidence', key + '.json');
    try { await fs.access(target); } catch { await atomicJson(target, source); }
    return key;
  }

  async evidence(keys) {
    const found = new Map();
    const pending = [...keys];
    while (pending.length) {
      const key = pending.shift();
      if (found.has(key)) continue;
      const source = await this.source(key);
      found.set(key, { key, ...source });
      if (source.parentKey) pending.push(source.parentKey);
    }
    return [...found.values()];
  }

  async source(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid evidence reference.');
    const source = await readJson(path.join(this.directory, 'evidence', key + '.json'), 1024 * 1024);
    if (source.sha256 !== hash(source.content)) throw new Error('Saved evidence hash does not match.');
    return source;
  }

  async report(finding) {
    if (!this.locked || !/^[a-f0-9]{64}$/.test(finding.id)) throw new Error('Invalid research report.');
    await atomicJson(path.join(this.directory, 'reports', finding.id + '.json'), finding);
  }
}

module.exports = { ResearchStore, atomicJson, readJson, inside, emptyState, resolveLocation };
