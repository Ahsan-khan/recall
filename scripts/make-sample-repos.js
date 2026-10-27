#!/usr/bin/env node
'use strict';

/**
 * Makes the sample repos on the Desktop: one git repo per sample in test/corpus/samples that has an
 * expected.json, so Iris can be tried on realistic projects.
 *
 *   node scripts/make-sample-repos.js            (npm run samples)
 *
 * For each sample it copies the files (without expected.json) to
 * "<Desktop>/Iris samples/<name>/", runs git init with a local sample identity, and makes
 * two or three commits with fixed dates, so every run gives the same history.
 *
 * A folder is only ever replaced when it holds the marker file .git/iris-sample, which this
 * script writes (or the older .git/recall-sample or .git/recaller-code-sample). A folder of the same name without the marker is left alone and reported.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SAMPLES_DIR = path.join(__dirname, '..', 'test', 'corpus', 'samples');
const OUT_DIR = path.join(os.homedir(), 'Desktop', 'Iris samples');
const MARKER = 'iris-sample';
// The marker this script wrote when the app was still called Recaller Code; such folders are its own too.
const OLD_MARKERS = ['recall-sample', 'recaller-code-sample'];
const IDENTITY = { name: 'Iris samples', email: 'samples@example.invalid' };

// The history of each repo: the first commit holds everything not listed in a later one. A later
// commit takes the files under its prefixes (folders end with "/").
const HISTORY = {
  'helpdesk-ai': [
    ['Add the weekly digest and sentiment tags', ['app/features/']],
    ['Add tests', ['tests/']],
  ],
  'recipe-studio': [
    ['Add the meal planner chat', [
      'src/app/api/meal-plan/', 'src/app/plan/', 'src/components/meal-plan-chat.tsx', 'src/lib/meal-plans/',
      'src/lib/prompts/meal-plan.ts', 'src/lib/prompts/meal-planner.md',
    ]],
    ['Add tests', ['tests/', 'vitest.config.ts']],
  ],
  'research-agents': [
    ['Add the landscape and digest crews', ['src/briefhound/crews/']],
    ['Add tests', ['tests/']],
  ],
  'sales-copilot': [
    ['Add the worker jobs', ['apps/worker/']],
    ['Add tests', ['apps/api/test/']],
  ],
  'voice-concierge': [
    ['Add the post-call pipeline', ['src/postcall/', 'src/worker.js', 'prompts/followup-email.md']],
    ['Add tests', ['test/']],
  ],
};
const DATES = ['2026-09-01T10:12:00+00:00', '2026-09-09T15:40:00+00:00', '2026-09-17T11:05:00+00:00', '2026-09-24T09:30:00+00:00'];

const README = `Iris samples
==============

Each folder here is a small, realistic product repo that sends prompts to AI models. They were
made by Iris's build (scripts/make-sample-repos.js) from its test corpus, so you can try
the app on real-looking code without opening your own projects.

  helpdesk-ai       Python, FastAPI: support ticket triage, reply drafting, escalation (OpenAI, Claude, LangChain)
  recipe-studio     TypeScript, Next.js: recipe import and a meal planner chat (Vercel AI SDK)
  research-agents   Python: a research report graph and CrewAI crews (LangGraph, LiteLLM, Gemini, Pydantic AI)
  sales-copilot     TypeScript monorepo: outbound email sequences and reply triage (Claude, OpenAI, Gemini)
  voice-concierge   JavaScript, Node: a hotel phone concierge on the OpenAI Realtime API, plus post-call notes

How to open one in Iris:
  1. Start Iris.
  2. Choose "Open folder" and pick one of the folders above (for example "helpdesk-ai").
  3. Iris scans it and lists every prompt; edits are made in place in these files.

Each folder is its own git repo, so "git diff" shows what an edit changed and "git checkout ."
undoes it. Running "npm run samples" in the recall folder again rebuilds them from scratch
(only folders it made itself, marked by .git/iris-sample).

The code is made up. None of the products, companies or people are real, and nothing here is
meant to be installed or run.
`;

/**
 * Runs git in a folder with the sample identity and fixed dates.
 * @param {string} cwd
 * @param {string[]} args
 * @param {string} [date]
 * @returns {string}
 */
function git(cwd, args, date) {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1' };
  if (date) Object.assign(env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * Lists a folder's files, relative and with forward slashes.
 * @param {string} dir
 * @param {string} [prefix]
 * @returns {string[]}
 */
function listFiles(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const rel = prefix + e.name;
    if (e.isDirectory()) out.push(...listFiles(path.join(dir, e.name), `${rel}/`));
    else out.push(rel);
  }
  return out;
}

/**
 * Builds one sample repo. Returns a line for the summary.
 * @param {string} name
 * @returns {string}
 */
function makeRepo(name) {
  const from = path.join(SAMPLES_DIR, name);
  const to = path.join(OUT_DIR, name);
  if (fs.existsSync(to)) {
    if (![MARKER, ...OLD_MARKERS].some((m) => fs.existsSync(path.join(to, '.git', m)))) {
      return `skipped ${name}: ${to} exists and was not made by this script (no .git/${MARKER})`;
    }
    fs.rmSync(to, { recursive: true, force: true });
  }

  const files = listFiles(from).filter((f) => f !== 'expected.json');
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.copyFileSync(path.join(from, f), path.join(to, f));
  }

  git(to, ['init', '--quiet', '--initial-branch=main']);
  git(to, ['config', 'user.name', IDENTITY.name]);
  git(to, ['config', 'user.email', IDENTITY.email]);
  git(to, ['config', 'core.autocrlf', 'false']);
  git(to, ['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(to, '.git', MARKER), 'Made by recall/scripts/make-sample-repos.js. This folder is rebuilt from scratch on every run.\n');

  const later = HISTORY[name] || [];
  const claimed = new Set();
  const groups = later.map(([message, prefixes]) => {
    const own = files.filter((f) => !claimed.has(f) && prefixes.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)));
    own.forEach((f) => claimed.add(f));
    return { message, files: own };
  });
  const commits = [{ message: 'Initial commit', files: files.filter((f) => !claimed.has(f)) }, ...groups.filter((g) => g.files.length)];
  commits.forEach((c, i) => {
    for (let k = 0; k < c.files.length; k += 100) git(to, ['add', '--', ...c.files.slice(k, k + 100)]);
    git(to, ['commit', '--quiet', '--no-verify', '-m', c.message], DATES[i]);
  });
  const left = git(to, ['status', '--porcelain']).trim();
  if (left) throw new Error(`${name}: files left out of the commits:\n${left}`);
  return `made    ${name}: ${files.length} files, ${commits.length} commits`;
}

function main() {
  const names = fs.readdirSync(SAMPLES_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(SAMPLES_DIR, e.name, 'expected.json')))
    .map((e) => e.name)
    .sort();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const name of names) console.log(makeRepo(name));
  fs.writeFileSync(path.join(OUT_DIR, 'README.txt'), README.replace(/\n/g, os.EOL));
  console.log(`wrote   ${path.join(OUT_DIR, 'README.txt')}`);
}

if (require.main === module) main();

module.exports = { makeRepo, HISTORY };
