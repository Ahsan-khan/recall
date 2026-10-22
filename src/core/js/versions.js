'use strict';

/**
 * Which release of a template-tag package (dedent, ts-dedent, outdent, common-tags) the scanned
 * project runs, and so which behaviour families of tags.js can apply.
 *
 * Order of evidence: node_modules/<pkg>/package.json (what is installed), then the lockfile
 * (package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml, bun.lock), then the range
 * in package.json. Every published version is listed below with its family (null = a release
 * whose behaviour is not ported, or that throws). The lists are the npm registry as of
 * 2026-10-16; a newer version is "unknown".
 *
 * With no evidence at all (no installed copy, no lockfile entry, no package.json range inside
 * the scanned folder), the project does not say which release it runs, so the newest stable
 * release is used: the one `npm install <pkg>` gives. That choice is reported as source 'newest'.
 */

const path = require('node:path');

/** version → family (tags.js), for every release on npm as of 2026-10-16. */
const PUBLISHED = Object.freeze({
  dedent: {
    '0.1.0': 'd01', '0.1.1': 'd01', '0.2.0': null, '0.2.1': null, '0.2.2': 'd02', '0.3.0': 'd02', '0.4.0': 'd04',
    '0.6.0': 'd06', '0.7.0': 'd07', '0.8.0-beta': 'd10', '1.0.0': 'd10', '1.0.1': 'd10', '1.0.2': 'd10', '1.1.0': 'd10',
    '1.2.0': 'd10', '1.3.0': 'd10', '1.4.0': 'd14', '1.5.0': 'd150', '1.5.1': 'd150', '1.5.2': 'd152', '1.5.3': 'd152',
    '1.6.0': 'd16', '1.7.0': 'd16', '1.7.1': 'd171', '1.7.2': 'd172',
  },
  'ts-dedent': {
    '1.0.0': 't1', '1.1.0': 't1', '1.1.1': 't1', '1.2.0': 't1', '2.0.0': 't20', '2.1.0': 't21', '2.1.1': 't211',
    '2.2.0': 't211', '2.3.0-beta.1': 't211', '2.3.0-beta.2': 't211', '2.3.0-beta.3': 't211', '2.3.0': 't211',
  },
  outdent: {
    '0.1.0': null, '0.1.1': null, '0.1.2': null, '0.2.0': null, '0.2.1': null, '0.3.0': null, '0.4.0-rc1': 'o4',
    '0.4.0-rc2': 'o4', '0.4.1': 'o4', '0.5.0': 'o5', '0.6.0': 'o5', '0.7.0': 'o5', '0.7.1': 'o5', '0.8.0': 'o8',
  },
  'common-tags': {
    '0.0.1': null, '0.0.2': null, '0.0.3': null, '0.1.0': null, '0.1.1': null, '1.0.0': null, '1.1.0': null,
    '1.1.1': null, '1.1.2': null, '1.2.0': null, '1.2.1': null, '1.2.2': null, '1.3.0': null, '1.3.1': null,
    '1.4.0': 'c14', '1.5.0': 'c15', '1.5.1': 'c151', '1.6.0': 'c16', '1.7.0': 'c16', '1.7.1': 'c16', '1.7.2': 'c16',
    '1.8.0-rc.1': 'c16', '1.8.0': 'c16', '2.0.0-alpha.1': null, '1.8.1': 'c181', '1.8.2': 'c16',
  },
});

/** Families that behave differently when the code runs on Bun (dedent 1.7.1+). */
const BUN_VARIANTS = Object.freeze({ d171: 'd171-bun', d172: 'd172-bun' });

// ---------------------------------------------------------------------------------------------
// semver (the subset npm ranges use)

/**
 * @param {string} v
 * @returns {{major: number, minor: number, patch: number, pre: Array<string|number>}|null}
 */
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
  if (!m) return null;
  const pre = m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [];
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre };
}

/**
 * semver comparison: negative, 0 or positive.
 * @param {object} a  parsed
 * @param {object} b  parsed
 * @returns {number}
 */
function compareParsed(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.pre.length || !b.pre.length) return (a.pre.length ? -1 : 0) + (b.pre.length ? 1 : 0);
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * A partial version like "1", "1.2", "1.x", "1.2.*", "*" or "1.2.3-beta".
 * @param {string} s
 * @returns {{parts: Array<number|null>, pre: string}|null}
 */
function parsePartial(s) {
  const t = s.trim().replace(/^v/, '');
  if (t === '' || t === '*' || t === 'x' || t === 'X') return { parts: [null, null, null], pre: '' };
  const m = /^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(t);
  if (!m) return null;
  const num = (x) => (x === undefined || /^[xX*]$/.test(x) ? null : Number(x));
  const parts = [num(m[1]), num(m[2]), num(m[3])];
  for (let i = 1; i < 3; i++) if (parts[i - 1] === null) parts[i] = null;
  return { parts, pre: m[4] || '' };
}

/**
 * Turns one comparator ("^1.2", ">=2", "~1.4.0", "1.x") into [op, version] pairs.
 * @param {string} op
 * @param {{parts: Array<number|null>, pre: string}} p
 * @returns {Array<[string, string]>|null}  an empty array means "anything"
 */
function desugar(op, p) {
  const [ma, mi, pa] = p.parts;
  const pre = p.pre ? `-${p.pre}` : '';
  const v = (a, b, c, suffix = '') => `${a}.${b}.${c}${suffix}`;
  if (ma === null) return op === '<' || op === '>' ? [['<', '0.0.0-0']] : [];
  if (op === '^') {
    if (ma > 0) return [['>=', v(ma, mi || 0, pa || 0, pre)], ['<', v(ma + 1, 0, 0, '-0')]];
    if (mi === null) return [['>=', v(0, 0, 0)], ['<', v(1, 0, 0, '-0')]];
    if (mi > 0 || pa === null) return [['>=', v(0, mi, pa || 0, pre)], ['<', v(0, mi + 1, 0, '-0')]];
    return [['>=', v(0, 0, pa, pre)], ['<', v(0, 0, pa + 1, '-0')]];
  }
  if (op === '~' || op === '~>') {
    if (mi === null) return [['>=', v(ma, 0, 0)], ['<', v(ma + 1, 0, 0, '-0')]];
    return [['>=', v(ma, mi, pa || 0, pre)], ['<', v(ma, mi + 1, 0, '-0')]];
  }
  if (op === '' || op === '=') {
    if (mi === null) return [['>=', v(ma, 0, 0)], ['<', v(ma + 1, 0, 0, '-0')]];
    if (pa === null) return [['>=', v(ma, mi, 0)], ['<', v(ma, mi + 1, 0, '-0')]];
    return [['=', v(ma, mi, pa, pre)]];
  }
  if (op === '>=') return [['>=', v(ma, mi || 0, pa || 0, pre)]];
  if (op === '<') return [['<', v(ma, mi || 0, pa || 0, pre || (mi === null || pa === null ? '-0' : ''))]];
  if (op === '>') {
    if (mi === null) return [['>=', v(ma + 1, 0, 0, '-0')]];
    if (pa === null) return [['>=', v(ma, mi + 1, 0, '-0')]];
    return [['>', v(ma, mi, pa, pre)]];
  }
  if (op === '<=') {
    if (mi === null) return [['<', v(ma + 1, 0, 0, '-0')]];
    if (pa === null) return [['<', v(ma, mi + 1, 0, '-0')]];
    return [['<=', v(ma, mi, pa, pre)]];
  }
  return null;
}

/**
 * Parses an npm range into comparator sets, or null when it is not a semver range
 * (a tag, a git URL, file:, workspace:...).
 * @param {string} range
 * @returns {Array<Array<[string, string]>>|null}
 */
function parseRange(range) {
  const sets = [];
  for (const alt of String(range).split('||')) {
    const s = alt.trim();
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(s);
    if (hyphen) {
      const a = parsePartial(hyphen[1]);
      const b = parsePartial(hyphen[2]);
      if (!a || !b) return null;
      sets.push([...desugar('>=', a), ...desugar('<=', b)]);
      continue;
    }
    const set = [];
    const tokens = s.replace(/(>=|<=|>|<|=|\^|~>|~)\s+/g, '$1').split(/\s+/).filter(Boolean);
    if (!tokens.length) tokens.push('*');
    for (const tok of tokens) {
      const m = /^(>=|<=|>|<|=|\^|~>|~)?(.*)$/.exec(tok);
      const p = parsePartial(m[2]);
      if (!p) return null;
      const parts = desugar(m[1] || '', p);
      if (!parts) return null;
      set.push(...parts);
    }
    sets.push(set);
  }
  return sets;
}

/**
 * Whether a version satisfies a range (npm semantics, including the prerelease rule).
 * @param {string} version
 * @param {string} range
 * @returns {boolean|null}  null when the range is not a semver range
 */
function satisfies(version, range) {
  const sets = parseRange(range);
  const v = parseVersion(version);
  if (!sets || !v) return null;
  return sets.some((set) => {
    const ok = set.every(([op, bound]) => {
      const c = compareParsed(v, parseVersion(bound));
      return op === '>=' ? c >= 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : op === '<' ? c < 0 : c === 0;
    });
    if (!ok || !v.pre.length) return ok;
    return set.some(([, bound]) => {
      const b = parseVersion(bound);
      return b.pre.length && !(b.pre.length === 1 && b.pre[0] === 0)
        && b.major === v.major && b.minor === v.minor && b.patch === v.patch;
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Reading the project (read-only, through project.read)

/**
 * Text of a project file, or null when it is missing or unreadable.
 * @param {object} project
 * @param {string} rel
 * @returns {string|null}
 */
function readText(project, rel) {
  try {
    const r = project.read(rel);
    if (!r) return null;
    if (typeof r.text === 'string') return r.text;
    if (r.bytes) return Buffer.from(r.bytes).toString('utf8').replace(/^\uFEFF/, '');
    return null;
  } catch {
    return null;
  }
}

/**
 * Parses JSON text, or null.
 * @param {string|null} text
 * @returns {any}
 */
function parseJson(text) {
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * The folders from the file's folder up to the project root ('' is the root), deepest first.
 * @param {string} fileRel  forward-slash path relative to the root
 * @returns {string[]}
 */
function folderChain(fileRel) {
  const dirs = [];
  let dir = path.posix.dirname(String(fileRel).replace(/\\/g, '/'));
  for (;;) {
    dirs.push(dir === '.' ? '' : dir);
    if (dir === '.' || dir === '' || dir === '/') break;
    dir = path.posix.dirname(dir);
  }
  return dirs;
}

/** @param {string} dir  @param {string} name */
const join = (dir, name) => (dir ? `${dir}/${name}` : name);

/**
 * The exact versions a lockfile in `dir` gives `pkg` for a file in `fileDirs`, or null.
 * @param {object} project
 * @param {string} dir
 * @param {string} pkg
 * @param {string[]} fileDirs  folder chain of the importing file
 * @param {string|null} declared  the range package.json declares, if any
 * @returns {string[]|null}
 */
function lockfileVersions(project, dir, pkg, fileDirs, declared) {
  for (const name of ['package-lock.json', 'npm-shrinkwrap.json']) {
    const lock = parseJson(readText(project, join(dir, name)));
    if (!lock) continue;
    if (lock.packages) {
      for (const d of fileDirs) {
        if (dir && d !== dir && !d.startsWith(dir + '/')) continue;
        const local = dir ? (d === dir ? '' : d.slice(dir.length + 1)) : d;
        const entry = lock.packages[join(local, `node_modules/${pkg}`)];
        if (entry && entry.version) return [entry.version];
      }
    }
    if (lock.dependencies && lock.dependencies[pkg] && lock.dependencies[pkg].version) return [lock.dependencies[pkg].version];
  }
  const yarn = readText(project, join(dir, 'yarn.lock'));
  if (yarn !== null) {
    const found = yarnVersions(yarn, pkg, declared);
    if (found.length) return found;
  }
  const pnpm = readText(project, join(dir, 'pnpm-lock.yaml'));
  if (pnpm !== null) {
    const found = new Set();
    const esc = pkg.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const re = new RegExp(`^\\s*['"]?/?${esc}[@/](\\d+\\.\\d+\\.\\d+[^:'"(\\s]*)`, 'gm');
    let m;
    while ((m = re.exec(pnpm)) !== null) found.add(m[1]);
    if (found.size) return [...found];
  }
  const bun = readText(project, join(dir, 'bun.lock'));
  if (bun !== null) {
    const esc = pkg.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const re = new RegExp(`"${esc}"\\s*:\\s*\\[\\s*"${esc}@([^"]+)"`, 'g');
    const found = new Set();
    let m;
    while ((m = re.exec(bun)) !== null) found.add(m[1]);
    if (found.size) return [...found];
  }
  return null;
}

/**
 * Versions yarn.lock (v1 or berry) resolves for `pkg`; only the entry for `declared` when known.
 * @param {string} text
 * @param {string} pkg
 * @param {string|null} declared
 * @returns {string[]}
 */
function yarnVersions(text, pkg, declared) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || /^\s/.test(line) || !line.endsWith(':')) continue;
    const specs = line.slice(0, -1).split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    const mine = specs.filter((s) => s.startsWith(`${pkg}@`));
    if (!mine.length) continue;
    const ranges = mine.map((s) => s.slice(pkg.length + 1).replace(/^npm:/, ''));
    let version = null;
    for (let j = i + 1; j < lines.length && /^\s/.test(lines[j]); j++) {
      const m = /^\s+version:?\s+"?([^"\s]+)"?/.exec(lines[j]);
      if (m) { version = m[1]; break; }
    }
    if (!version) continue;
    if (declared && !ranges.includes(declared)) continue;
    out.push(version);
  }
  return [...new Set(out)];
}

/**
 * The range a package.json in the file's folder chain declares for `pkg`, or null.
 * @param {object} project
 * @param {string[]} dirs
 * @param {string} pkg
 * @returns {{range: string, dir: string}|null}
 */
function declaredRange(project, dirs, pkg) {
  for (const dir of dirs) {
    const manifest = parseJson(readText(project, join(dir, 'package.json')));
    if (!manifest) continue;
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const deps = manifest[field];
      if (deps && typeof deps[pkg] === 'string') return { range: deps[pkg], dir };
    }
  }
  return null;
}

/**
 * Whether the project looks like it runs on Bun (a bun lockfile, or bun in package.json).
 * @param {object} project
 * @param {string[]} dirs
 * @returns {boolean}
 */
function looksLikeBun(project, dirs) {
  for (const dir of dirs) {
    if (readText(project, join(dir, 'bun.lock')) !== null) return true;
    try { if (project.read(join(dir, 'bun.lockb'))) return true; } catch { /* missing */ }
  }
  return false;
}

/**
 * The newest stable (non-prerelease) published version of a package in PUBLISHED, or null.
 * @param {string} pkg
 * @returns {string|null}
 */
function newestVersion(pkg) {
  let best = null;
  for (const v of Object.keys(PUBLISHED[pkg] || {})) {
    const p = parseVersion(v);
    if (!p || p.pre.length) continue;
    if (!best || compareParsed(p, parseVersion(best)) > 0) best = v;
  }
  return best;
}

/**
 * The versions of `pkg` a file of the project can be running, with how they were found.
 * @param {object} project  { read(rel) }
 * @param {string} fileRel
 * @param {string} pkg
 * @returns {{versions: string[], source: 'installed'|'lockfile'|'package.json'|'newest', bun: boolean}}
 */
function candidateVersions(project, fileRel, pkg) {
  const dirs = folderChain(fileRel);
  const bun = looksLikeBun(project, dirs);
  for (const dir of dirs) {
    const manifest = parseJson(readText(project, join(dir, `node_modules/${pkg}/package.json`)));
    if (manifest && typeof manifest.version === 'string') return { versions: [manifest.version], source: 'installed', bun };
  }
  const declared = declaredRange(project, dirs, pkg);
  for (const dir of dirs) {
    const locked = lockfileVersions(project, dir, pkg, dirs, declared ? declared.range : null);
    if (locked) return { versions: locked, source: 'lockfile', bun };
  }
  const known = Object.keys(PUBLISHED[pkg] || {});
  if (declared) {
    let range = declared.range.trim();
    const alias = /^npm:(@?[^@]+)@(.+)$/.exec(range);
    if (alias && alias[1] === pkg) range = alias[2];
    if (parseRange(range)) {
      const matching = known.filter((v) => satisfies(v, range));
      // a range no known release satisfies is a release newer than these tables
      return { versions: matching.length ? matching : [`unknown(${range})`], source: 'package.json', bun };
    }
    if (range === 'latest') {
      const newest = newestVersion(pkg);
      return { versions: newest ? [newest] : [], source: 'package.json', bun };
    }
    // another tag, a git URL, file:, workspace:...: the version cannot be told from the range
    return { versions: [`unknown(${range})`], source: 'package.json', bun };
  }
  const newest = newestVersion(pkg);
  return { versions: newest ? [newest] : [], source: 'newest', bun };
}

/**
 * The behaviour families the candidate versions map to. `unported` lists versions that have no
 * ported family (unknown releases, releases that throw, or ones too old to port).
 * @param {string} pkg
 * @param {{versions: string[], bun: boolean}} candidates
 * @returns {{families: string[], unported: string[]}}
 */
function familiesFor(pkg, candidates) {
  const table = PUBLISHED[pkg] || {};
  const families = new Set();
  const unported = [];
  for (const v of candidates.versions) {
    const fam = Object.prototype.hasOwnProperty.call(table, v) ? table[v] : undefined;
    if (!fam) { unported.push(v); continue; }
    families.add(fam);
    if (candidates.bun && BUN_VARIANTS[fam]) families.add(BUN_VARIANTS[fam]);
  }
  return { families: [...families], unported };
}

module.exports = {
  PUBLISHED,
  parseVersion,
  parseRange,
  satisfies,
  newestVersion,
  candidateVersions,
  familiesFor,
  yarnVersions,
  folderChain,
};
