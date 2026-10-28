'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ResearchStore } = require('../../src/research/store');
const { ResearchWorker } = require('../../src/research/worker');
const { selectHints } = require('../../src/research/hints');
const { loadHints } = require('../../src/research/knowledge');

const DAY = 86400000;
const QUOTE = 'Synthetic paint accepts a caption field as model input.';
const URL = 'https://docs.synthetic.invalid/paint';
const temporary = [];
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
function directory() {
  const parent = path.resolve(__dirname, '../../tmp/research-worker-tests');
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'synthetic-'));
  temporary.push(dir);
  return dir;
}
test.after(() => { for (const dir of temporary) fs.rmSync(dir, { recursive: true, force: true }); });

function fixture(name, source, expression) {
  return { name, synthetic: true, polarity: expression === null ? 'negative' : 'positive', files: { 'app.mjs': source },
    expected: expression === null ? [] : [{ file: 'app.mjs', line: 2, expression }] };
}
function proposal(source) {
  return { title: 'Synthetic paint captions', claim: 'The synthetic caption option supplies text to the image model.', language: 'javascript',
    scope: { package: '@synthetic/paint', version: '1.0.0', api: 'paint' },
    selector: { importModule: '@synthetic/paint', symbol: 'paint', callee: 'paint', fieldPath: ['caption'] },
    guidance: 'Follow a directly imported paint call to the explicit caption field.',
    limitations: ['Only direct ES imports and explicit first options-object fields are covered.'],
    evidence: [{ sourceId: source.id, quote: QUOTE }], fixtures: [
      fixture('synthetic direct', 'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic blue kite" });', '"synthetic blue kite"'),
      fixture('synthetic alias', 'import { paint as draw } from "@synthetic/paint";\ndraw({ caption: "synthetic green kite" });', '"synthetic green kite"'),
      fixture('synthetic other module', 'import { paint } from "@synthetic/labels";\npaint({ caption: "synthetic label" });', null),
      fixture('synthetic other field', 'import { paint } from "@synthetic/paint";\npaint({ label: "synthetic heading" });', null),
    ] };
}
function review(p) {
  return { verdict: 'support', rationale: 'The evidence and independent synthetic tests support this narrow method.',
    checkedEvidence: structuredClone(p.evidence), counterexamples: [
      fixture('challenger empty caption', 'import { paint } from "@synthetic/paint";\npaint({ caption: "" });', '""'),
      fixture('challenger shadowed import', 'import { paint } from "@synthetic/paint";\nfunction label(paint) { paint({ caption: "synthetic ordinary log" }); }', null),
    ] };
}

function harness({ content = QUOTE, transformProposal, transformReview, hook, empty = false } = {}) {
  const store = new ResearchStore(directory());
  const clock = { value: Date.now() };
  const calls = [];
  const fetches = [];
  const sourceText = { value: content };
  const config = { auditIntervalMs: 7 * DAY, sweepIntervalMs: 6 * 3600000, maxAttempts: 3, sources: { seedUrls: [] } };
  const model = { complete: async (role, payload, options) => {
    calls.push({ role, payload: structuredClone(payload) });
    if (hook) await hook(role, payload, options, calls);
    if (role === 'researcher') {
      if (empty) return { proposals: [] };
      const p = proposal(payload.sources[0]);
      if (transformProposal) transformProposal(p);
      return { proposals: [p] };
    }
    const answer = review(payload.proposal);
    if (transformReview) transformReview(answer, payload.proposal);
    return answer;
  } };
  const sources = {
    fetchSource: async (url) => {
      fetches.push(url);
      return { id: 'synthetic-doc', url, content: sourceText.value, sha256: hash(sourceText.value), fetchedAt: new Date(clock.value).toISOString() };
    },
    searchWeb: async () => ({ results: [{ url: URL, title: 'Synthetic API documentation' }] }),
    searchGithub: async () => ({ results: [{ url: URL, title: 'Same synthetic evidence' }] }),
  };
  const makeWorker = () => new ResearchWorker({ store, model, sources, config, now: () => clock.value });
  return { store, clock, calls, fetches, sourceText, config, model, sources, makeWorker, worker: makeWorker() };
}

test('local worker accepts only a challenged, source-grounded synthetic method and writes a reviewable report', async () => {
  const h = harness();
  const job = await h.worker.enqueue({ urls: [URL] });
  assert.ok(job.id);
  assert.equal((await h.worker.runOne()).status, 'done');
  const state = await h.store.read();
  assert.equal(state.findings.length, 1);
  const finding = state.findings[0];
  assert.equal(finding.status, 'accepted', JSON.stringify(finding.validation));
  assert.equal(finding.validation.ok, true);
  assert.equal(finding.challenge.reviewer, 'challenger');
  assert.equal(finding.challenge.proposalHash, finding.proposalHash);
  assert.deepEqual(h.calls.map((entry) => entry.role), ['researcher', 'challenger']);
  assert.equal(finding.validation.evaluation.fixtures.length, 4);
  assert.equal(finding.validation.evaluation.challengerFixtures.length, 2);
  const report = JSON.parse(fs.readFileSync(path.join(h.store.directory, 'reports', finding.id + '.json'), 'utf8'));
  assert.deepEqual(report.proposal, finding.proposal);
  assert.deepEqual(report.validation, finding.validation);
  const knowledge = await loadHints(h.store.directory, { projectRoot: directory(), now: h.clock.value });
  assert.equal(knowledge.hints.length, 1);
  assert.equal(knowledge.hints[0].scope.version, '1.0.0');
});

test('hallucinated evidence and incorrect negative controls persist as rejected findings with reasons', async () => {
  for (const transformProposal of [
    (p) => { p.evidence[0].quote = 'An invented synthetic behavior absent from documentation.'; },
    (p) => { p.fixtures[2].files['app.mjs'] = 'import { paint } from "@synthetic/paint";\npaint({ caption: "synthetic false negative" });'; },
  ]) {
    const h = harness({ transformProposal });
    await h.worker.enqueue({ urls: [URL] });
    await h.worker.runOne();
    const finding = (await h.store.read()).findings[0];
    assert.equal(finding.status, 'rejected');
    assert.equal(finding.validation.ok, false);
    assert.ok(finding.validation.errors.length > 0);
    assert.deepEqual(selectHints([finding], { now: h.clock.value }).hints, []);
    const report = JSON.parse(fs.readFileSync(path.join(h.store.directory, 'reports', finding.id + '.json'), 'utf8'));
    assert.equal(report.status, 'rejected');
    assert.ok(report.validation.errors.length > 0);
    assert.equal((await h.store.evidence(finding.sourceKeys)).some((source) => source.content === QUOTE), true);
  }
});

test('a transient challenger failure resumes its saved proposal without refetching or reproposing', async () => {
  let fail = true;
  const h = harness({ hook: async (role) => {
    if (role === 'challenger' && fail) { fail = false; throw new Error('Synthetic upstream secret: do-not-persist-token'); }
  } });
  await h.worker.enqueue({ urls: [URL] });
  const first = await h.worker.runOne();
  assert.equal(first.status, 'retry');
  assert.equal(first.stage, 'challenge');
  assert.equal(first.proposals.length, 1);
  assert.equal(JSON.stringify(await h.store.read()).includes('do-not-persist-token'), false);
  h.clock.value = first.nextRunAt + 1;
  assert.equal((await h.makeWorker().runOne()).status, 'done');
  assert.deepEqual(h.calls.map((entry) => entry.role), ['researcher', 'challenger', 'challenger']);
  assert.equal(h.fetches.length, 1);
  assert.equal((await h.store.read()).findings[0].status, 'accepted');
});

test('a restarted worker recovers a running checkpoint at its challenge stage', async () => {
  let fail = true;
  const h = harness({ hook: async (role) => {
    if (role === 'challenger' && fail) { fail = false; throw new Error('Synthetic interrupted request.'); }
  } });
  await h.worker.enqueue({ urls: [URL] });
  await h.worker.runOne();
  await h.store.withLock(async () => {
    const state = await h.store.read();
    state.jobs[0].status = 'running';
    state.jobs[0].nextRunAt = h.clock.value;
    await h.store.save(state);
  });
  const result = await h.makeWorker().runOne();
  assert.equal(result.status, 'done');
  assert.equal(h.calls.filter((entry) => entry.role === 'researcher').length, 1);
  assert.equal((await h.store.read()).findings[0].status, 'accepted');
});

test('long fetched sources are all reviewed in bounded passages with their full parent evidence retained', async () => {
  const text = Array.from({ length: 220 }, (_, i) => `${i}: Synthetic reference section with original explanation ${i}.\n`).join('');
  assert.ok(text.length > 10000);
  const h = harness({ content: text, empty: true });
  await h.worker.enqueue({ urls: [URL] });
  assert.equal((await h.worker.runOne()).status, 'done');
  const passages = h.calls.map((entry) => entry.payload.sources[0]);
  assert.ok(passages.length >= 3);
  const visited = new Set();
  for (const passage of passages) {
    assert.ok(passage.content.length <= 5000);
    assert.equal(passage.content, text.slice(passage.startChar, passage.endChar));
    assert.match(passage.parentKey, /^[a-f0-9]{64}$/);
    assert.equal(passage.parentSha256, hash(text));
    for (let index = passage.startChar; index < passage.endChar; index++) visited.add(index);
  }
  assert.equal(visited.size, text.length);
  const state = await h.store.read();
  const evidence = await h.store.evidence(state.jobs[0].sourceKeys);
  assert.equal(evidence.filter((entry) => entry.content === text).length, 1);
  assert.equal(evidence.length, passages.length + 1);
  assert.equal(state.findings.length, 0);
  await h.worker.enqueue({ urls: [URL] });
  await h.worker.runOne();
  assert.equal(h.calls.length, passages.length, 'unchanged evidence is not researched twice');
});

test('a changed evidence quote quarantines an accepted finding during re-audit and removes its hints', async () => {
  const h = harness();
  await h.worker.enqueue({ urls: [URL] });
  await h.worker.runOne();
  const initial = (await h.store.read()).findings[0];
  assert.equal(selectHints([initial], { now: h.clock.value }).hints.length, 1);
  h.sourceText.value = 'Synthetic revised API no longer documents the old caption behavior.';
  h.clock.value += h.config.auditIntervalMs + 1;
  await h.worker.schedule();
  const result = await h.worker.runOne();
  assert.equal(result.kind, 'audit');
  assert.equal(result.status, 'done');
  const finding = (await h.store.read()).findings[0];
  assert.equal(finding.status, 'quarantined');
  assert.equal(finding.validation.ok, false);
  assert.ok(finding.validation.errors.some((error) => /quote is absent/.test(error)));
  assert.ok(finding.audits.length >= 1);
  assert.deepEqual(selectHints([finding], { now: h.clock.value }).hints, []);
  assert.deepEqual((await loadHints(h.store.directory, { now: h.clock.value })).hints, []);
  assert.equal(h.calls.filter((entry) => entry.role === 'researcher').length, 1);
});

test('identical passage text at different offsets retains distinct evidence identities', async () => {
  const text = 'x'.repeat(12000);
  const h = harness({ content: text, empty: true });
  await h.worker.enqueue({ urls: [URL] });
  await h.worker.runOne();
  const passages = h.calls.map((entry) => entry.payload.sources[0]);
  assert.deepEqual(passages.map((entry) => entry.startChar), [0, 4500, 9000]);
  assert.equal(new Set(passages.map((entry) => entry.id)).size, 3);
  const state = await h.store.read();
  assert.equal(new Set(state.jobs[0].sourceKeys).size, 3);
  assert.equal((await h.store.evidence(state.jobs[0].sourceKeys)).length, 4);
});

test('graceful cancellation preserves the proposal checkpoint without consuming a failure attempt', async () => {
  const controller = new AbortController();
  let stop = true;
  const h = harness({ hook: async (role) => {
    if (role === 'challenger' && stop) {
      stop = false;
      controller.abort(new Error('Synthetic graceful stop.'));
      throw controller.signal.reason;
    }
  } });
  await h.worker.enqueue({ urls: [URL] });
  await assert.rejects(h.worker.runOne({ signal: controller.signal }), /Synthetic graceful stop/);
  const state = await h.store.read();
  assert.equal(state.jobs[0].status, 'queued');
  assert.equal(state.jobs[0].attempts, 0);
  assert.equal(state.jobs[0].stage, 'challenge');
  assert.equal((await h.makeWorker().runOne()).status, 'done');
  assert.equal(h.calls.filter((entry) => entry.role === 'researcher').length, 1);
});

test('duplicate active research is deduplicated and queued cancellation remains durable', async () => {
  const h = harness({ empty: true });
  const job = await h.worker.enqueue({ query: 'synthetic model input API' });
  assert.equal(await h.worker.enqueue({ query: 'synthetic model input API' }), null);
  await h.worker.cancel(job.id);
  assert.equal((await h.store.read()).jobs[0].status, 'cancelled');
  assert.equal(await h.makeWorker().runOne(), null);
  assert.equal(h.calls.length, 0);
});

test('a truncated first passage records partial coverage and does not prevent review of later passages', async () => {
  let truncate = true;
  const h = harness({ content: 's'.repeat(12000), empty: true, hook: async (role, payload) => {
    if (role === 'researcher' && payload.sources[0].startChar === 0 && truncate) {
      truncate = false;
      const error = new Error('Synthetic model reached its output budget.');
      error.code = 'MODEL_TRUNCATED';
      throw error;
    }
  } });
  await h.worker.enqueue({ urls: [URL] });
  const result = await h.worker.runOne();
  assert.equal(result.status, 'partial');
  assert.deepEqual(h.calls.map((entry) => entry.payload.sources[0].startChar), [0, 4500, 9000]);
  assert.equal(result.unreviewedPassages.length, 1);
  assert.equal(result.unreviewedPassages[0].reason, 'MODEL_TRUNCATED');
  const state = await h.store.read();
  assert.equal(state.events.some((entry) => entry.type === 'passage-unresolved'), true);
  assert.equal(state.processedSources.length, 0, 'incomplete source coverage cannot enter the reviewed-source cache');
  assert.equal(state.findings.length, 0);
  assert.equal((await h.makeWorker().runOne()), null, 'partial jobs remain a documented terminal result');
});

test('model source requests persist with at most two follow-ups per job and a maximum depth of two', async () => {
  for (const depth of [0, 1, 2]) {
    const h = harness({ content: 'f'.repeat(12000), empty: true });
    h.model.complete = async (role, payload) => {
      h.calls.push({ role, payload: structuredClone(payload) });
      return { proposals: [], sourceRequests: [{ url: URL + '/related-source' }, { query: 'synthetic related prompt API' }] };
    };
    const parent = await h.worker.enqueue({ urls: [URL], depth });
    const result = await h.worker.runOne();
    assert.equal(result.status, 'done');
    assert.equal(h.calls.length, 3, 'every source passage can request more evidence');
    const state = await h.store.read();
    const children = state.jobs.filter((entry) => entry.id !== parent.id);
    assert.equal(children.length, depth < 2 ? 2 : 0);
    assert.ok(children.every((entry) => entry.payload.depth === depth + 1 && entry.payload.depth <= 2));
    assert.equal(state.jobs.find((entry) => entry.id === parent.id).followUps, depth < 2 ? 2 : 0);
    const reread = await new ResearchStore(h.store.directory).read();
    assert.deepEqual(reread.jobs.filter((entry) => entry.id !== parent.id).map((entry) => entry.payload), children.map((entry) => entry.payload));
    assert.ok(children.every((entry) => entry.status === 'queued'));
  }
});

test('unchanged evidence is researched again after its TTL or a local model change', async () => {
  const h = harness({ empty: true });
  const run = async () => {
    await h.worker.enqueue({ urls: [URL] });
    return h.makeWorker().runOne();
  };
  assert.equal((await run()).status, 'done');
  assert.equal(h.calls.length, 1);
  await run();
  assert.equal(h.calls.length, 1, 'fresh same-model evidence is deduplicated');
  h.clock.value += h.config.auditIntervalMs + 1;
  await run();
  assert.equal(h.calls.length, 2, 'expired research is reconsidered even if source text is unchanged');
  h.config.model = { model: 'qwen3.5:4b' };
  await run();
  assert.equal(h.calls.length, 3, 'a different local model does not inherit the previous model research cache');
  assert.equal((await h.store.read()).processedSources.length, 2);
});

test('re-audits preserve original research provenance and record the model used for each new challenge', async () => {
  const h = harness();
  await h.worker.enqueue({ urls: [URL] });
  await h.worker.runOne();
  const original = (await h.store.read()).findings[0];
  assert.equal(original.provenance.model, 'qwen3.5:9b');
  h.clock.value += h.config.auditIntervalMs + 1;
  h.config.model = { model: 'qwen3.5:4b' };
  const next = h.makeWorker();
  await next.schedule();
  const result = await next.runOne();
  assert.equal(result.kind, 'audit');
  const finding = (await h.store.read()).findings[0];
  assert.equal(finding.status, 'accepted', JSON.stringify(finding.validation));
  assert.equal(finding.provenance.model, 'qwen3.5:9b');
  assert.equal(finding.audits.at(-1).provenance.model, 'qwen3.5:4b');
  assert.equal(finding.audits.at(-1).provenance.reviewerRole, 'challenger');
  assert.deepEqual(finding.originalReview, original.originalReview);
  const report = JSON.parse(fs.readFileSync(path.join(h.store.directory, 'reports', finding.id + '.json'), 'utf8'));
  assert.equal(report.audits.at(-1).provenance.model, 'qwen3.5:4b');
  assert.equal(report.originalReview.at, original.originalReview.at);
});

test('a restart after the proposal checkpoint restores pending source requests and the original proposer model', async () => {
  const h = harness();
  const complete = h.model.complete;
  h.model.complete = async (role, payload, options) => {
    const answer = await complete(role, payload, options);
    return role === 'researcher' ? { ...answer, sourceRequests: [{ url: URL + '/next' }, { query: 'synthetic follow-up evidence' }] } : answer;
  };
  const checkpoint = h.worker.checkpoint.bind(h.worker);
  let interrupt = true;
  h.worker.checkpoint = async (state, job, type) => {
    await checkpoint(state, job, type);
    if (type === 'proposals-saved' && interrupt) {
      interrupt = false;
      throw new Error('Synthetic crash after proposal checkpoint.');
    }
  };
  const parent = await h.worker.enqueue({ urls: [URL] });
  const stopped = await h.worker.runOne();
  assert.equal(stopped.status, 'retry');
  assert.equal(stopped.stage, 'challenge');
  assert.equal(stopped.pendingSourceRequests.length, 2);
  assert.equal(stopped.proposerModel, 'qwen3.5:9b');
  assert.equal((await h.store.read()).jobs.length, 1, 'follow-ups had not been scheduled before interruption');
  h.clock.value = stopped.nextRunAt + 1;
  h.config.model = { model: 'qwen3.5:4b' };
  assert.equal((await h.makeWorker().runOne()).status, 'done');
  const state = await h.store.read();
  assert.equal(state.jobs.filter((entry) => entry.id !== parent.id).length, 2);
  assert.ok(state.jobs.filter((entry) => entry.id !== parent.id).every((entry) => entry.payload.depth === 1 && entry.status === 'queued'));
  assert.equal(h.calls.filter((entry) => entry.role === 'researcher').length, 1);
  assert.equal(state.findings[0].provenance.model, 'qwen3.5:9b');
  assert.equal(state.findings[0].provenance.reviewerModel, 'qwen3.5:4b');
  assert.equal(state.findings[0].originalReview.provenance.model, 'qwen3.5:9b');
});

test('failed report writes and missing reports are repaired on retry without repeating model review', async () => {
  const h = harness();
  const report = h.store.report.bind(h.store);
  let fail = true;
  h.store.report = async (finding) => {
    if (fail) { fail = false; throw new Error('Synthetic interrupted report write.'); }
    return report(finding);
  };
  await h.worker.enqueue({ urls: [URL] });
  const failed = await h.worker.runOne();
  assert.equal(failed.status, 'retry');
  assert.deepEqual(failed.findingIds, [], 'a report failure cannot mark its finding as fully checkpointed');
  const pending = await h.store.read();
  assert.equal(pending.findings.length, 1);
  const finding = pending.findings[0];
  const reportFile = path.join(h.store.directory, 'reports', finding.id + '.json');
  assert.equal(fs.existsSync(reportFile), false);
  h.clock.value = failed.nextRunAt + 1;
  assert.equal((await h.makeWorker().runOne()).status, 'done');
  assert.equal(fs.existsSync(reportFile), true);
  assert.deepEqual(h.calls.map((entry) => entry.role), ['researcher', 'challenger']);
  // Recreate an interrupted accepted-stage checkpoint whose report was lost.
  await h.store.withLock(async () => {
    const state = await h.store.read();
    Object.assign(state.jobs[0], { status: 'queued', stage: 'challenge', chunkIndex: 0, proposals: [finding.proposal], nextRunAt: h.clock.value });
    await h.store.save(state);
  });
  fs.rmSync(reportFile);
  assert.equal((await h.makeWorker().runOne()).status, 'done');
  assert.equal(fs.existsSync(reportFile), true);
  assert.deepEqual(h.calls.map((entry) => entry.role), ['researcher', 'challenger']);
});

test('reconsidering the same proposal with another model keeps its original provenance and previous review history', async () => {
  const h = harness();
  await h.worker.enqueue({ urls: [URL] });
  await h.worker.runOne();
  const first = (await h.store.read()).findings[0];
  h.clock.value += 1000;
  h.config.model = { model: 'qwen3.5:4b' };
  await h.worker.enqueue({ urls: [URL] });
  assert.equal((await h.makeWorker().runOne()).status, 'done');
  const state = await h.store.read();
  assert.equal(state.findings.length, 1, 'an identical proposal revises its durable record');
  const finding = state.findings[0];
  assert.equal(finding.id, first.id);
  assert.equal(finding.createdAt, first.createdAt);
  assert.equal(finding.provenance.model, 'qwen3.5:4b');
  assert.equal(finding.provenance.reviewerModel, 'qwen3.5:4b');
  assert.deepEqual(finding.originalReview, first.originalReview);
  assert.equal(finding.originalReview.provenance.model, 'qwen3.5:9b');
  assert.equal(finding.audits.at(-1).provenance.model, 'qwen3.5:9b');
  assert.deepEqual(finding.audits.at(-1).challenge, first.challenge);
  assert.deepEqual(h.calls.map((entry) => entry.role), ['researcher', 'challenger', 'researcher', 'challenger']);
});
