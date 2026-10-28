'use strict';

const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { ResearchStore, atomicJson, inside, resolveLocation } = require('../research/store');
const { ResearchWorker } = require('../research/worker');
const { loadConfig } = require('../research/config');
const { createLocalModel, createSourceClient } = require('../research/clients');

const HELP = `Iris Prompt Observatory — local research and independent challenge

node src/cli/research.js <command> [options]

  doctor                 Check local Ollama model availability (no inference).
  status                 Show durable jobs and finding counts.
  enqueue --url <https>   Research a public primary source; repeat --url to group.
  enqueue --query <text>  Search web/GitHub for evidence.
  once                   Schedule due research/audits and process one job.
  daemon                 Keep processing; Ctrl+C preserves the checkpoint.
  cancel --id <job>       Cancel a queued/retrying job.
  report --id <finding>   Print evidence, challenge and synthetic test results.
  export --out <file>     Save the shared findings ledger as JSON.

Options: --config <json>, --data-dir <absolute folder>, --help
Default data: %APPDATA%/Iris/prompt-observatory (outside scanned projects).
No models are installed or downloaded by these commands.
`;

function evidenceKeys(finding) {
  return [...finding.sourceKeys, ...(finding.originalReview && finding.originalReview.sourceKeys || []),
    ...(finding.audits || []).flatMap((audit) => audit.sourceKeys)];
}

function defaultDirectory(env = process.env) {
  return path.resolve(env.APPDATA || path.join(os.homedir(), '.config'), 'Iris', 'prompt-observatory');
}

function argumentsOf(args) {
  const out = { command: args[0] || 'help', urls: [] };
  if (out.command === '--help' || out.command === '-h') out.command = 'help';
  for (let index = 1; index < args.length; index++) {
    const flag = args[index];
    if (flag === '--help') { out.command = 'help'; continue; }
    if (!['--config', '--data-dir', '--url', '--query', '--id', '--out'].includes(flag) || !args[index + 1]) throw new Error('Unknown or incomplete research option. Use --help.');
    const value = args[++index];
    if (flag === '--url') out.urls.push(value);
    else out[flag.slice(2)] = value;
  }
  return out;
}

async function main(args = process.argv.slice(2), io = {}) {
  const print = io.print || ((value) => process.stdout.write(value + '\n'));
  const opts = argumentsOf(args);
  if (opts.command === 'help') { print(HELP); return 0; }
  if (!['doctor', 'status', 'enqueue', 'once', 'daemon', 'cancel', 'report', 'export'].includes(opts.command)) throw new Error('Unknown research command. Use --help.');
  const config = loadConfig(opts.config);
  const directory = opts['data-dir'] || defaultDirectory(io.env);
  const store = new ResearchStore(directory, { forbiddenRoots: [path.resolve(__dirname, '..', '..')] });
  if (opts.command === 'status') {
    const state = await store.read();
    const counts = (records) => records.reduce((out, entry) => { out[entry.status] = (out[entry.status] || 0) + 1; return out; }, {});
    print(JSON.stringify({ directory: store.directory, jobs: counts(state.jobs), findings: counts(state.findings),
      queuedJobs: state.jobs.filter((entry) => !['done', 'partial', 'failed', 'cancelled'].includes(entry.status)).map(({ id, kind, stage, status, nextRunAt, error }) => ({ id, kind, stage, status, nextRunAt, error })),
      nextSweepAt: state.nextSweepAt, events: state.events.slice(-10) }, null, 2));
    return 0;
  }
  if (opts.command === 'report') {
    const state = await store.read();
    const finding = state.findings.find((entry) => entry.id === opts.id);
    if (!finding) throw new Error('Finding was not found; use status or export to list records.');
    const evidence = await store.evidence(evidenceKeys(finding));
    print(JSON.stringify({ ...finding, evidence }, null, 2));
    return 0;
  }
  if (opts.command === 'export') {
    if (!opts.out) throw new Error('Export needs --out <file>.');
    if (inside(store.directory, path.resolve(opts.out))
      || inside(await resolveLocation(store.directory), await resolveLocation(opts.out))) throw new Error('Export must be outside the research data directory.');
    const state = await store.read();
    await atomicJson(path.resolve(opts.out), { version: 1, exportedAt: new Date().toISOString(), findings: state.findings,
      evidence: await store.evidence([...new Set(state.findings.flatMap(evidenceKeys))]) });
    print('Saved research ledger to ' + path.resolve(opts.out));
    return 0;
  }
  const model = io.model || createLocalModel(config);
  if (opts.command === 'doctor') {
    const health = await model.health();
    print(JSON.stringify({ directory: store.directory, hardware: config.hardware, health }, null, 2));
    return 0;
  }
  const controller = new AbortController();
  const stop = () => controller.abort(new Error('Research worker stopped.'));
  const worker = new ResearchWorker({ store, model, sources: io.sources || createSourceClient(config), config,
    onProgress: ({ type, jobId, stage }) => print(JSON.stringify({ type, jobId, stage })) });
  if (opts.command === 'enqueue') {
    if (!opts.urls.length && !opts.query) throw new Error('Provide --url or --query.');
    if (opts.urls.length && opts.query) throw new Error('Choose source URLs or a query for each job.');
    const job = await worker.enqueue(opts.urls.length ? { urls: opts.urls } : { query: opts.query });
    print(job ? 'Queued ' + job.id : 'This research is already queued.');
    return 0;
  }
  if (opts.command === 'cancel') {
    await worker.cancel(opts.id);
    print('Cancelled research job.');
    return 0;
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    do {
      await worker.schedule();
      const result = await worker.runOne({ signal: controller.signal });
      if (opts.command === 'once') { print(result ? JSON.stringify(result) : 'No research jobs are due.'); return result && ['failed', 'partial'].includes(result.status) ? 1 : 0; }
      if (!result) await delay(15000, undefined, { signal: controller.signal });
    } while (!controller.signal.aborted);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    print('Research stopped. The next run resumes saved work.');
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
  return 0;
}

if (require.main === module) main().then((code) => { process.exitCode = code; }).catch(() => {
  // Upstream errors and config JSON may include credentials; keep terminal output bounded.
  process.stderr.write('Research command failed. Check the command, local model, configuration and saved job status.\n');
  process.exitCode = 1;
});

module.exports = { main, argumentsOf, defaultDirectory, HELP };
