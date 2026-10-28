'use strict';

// A durable, local research pipeline. Model answers are proposals; only the host
// owns job state, evidence hashes, review bindings and acceptance decisions.
const crypto = require('node:crypto');
const { validateProposal, proposalHash } = require('./validate');

const DAY = 86400000;
const TERMINAL = new Set(['done', 'partial', 'failed', 'cancelled']);
const QUERIES = [
  'llm sdk',
  'mcp prompts',
  'agent framework',
  'prompt template',
];
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso = (now) => new Date(now).toISOString();
const methodKey = (proposal) => digest([proposal.language, proposal.scope, proposal.selector]);

function addJob(state, kind, payload, now) {
  const key = digest([kind, payload]);
  if (state.jobs.some((job) => job.key === key && !TERMINAL.has(job.status))) return null;
  const job = { id: crypto.randomUUID(), key, kind, payload, status: 'queued', stage: 'gather', attempts: 0,
    createdAt: iso(now), nextRunAt: now, sourceKeys: [], findingIds: [] };
  state.jobs.push(job);
  return job;
}

function event(state, now, type, detail) {
  state.events.push({ at: iso(now), type, ...detail });
}

class ResearchWorker {
  constructor({ store, model, sources, config = {}, now = Date.now, onProgress = () => {} }) {
    this.store = store;
    this.model = model;
    this.sources = sources;
    this.now = now;
    this.onProgress = onProgress;
    this.maxAttempts = config.maxAttempts || 3;
    this.auditIntervalMs = config.auditIntervalMs || 7 * DAY;
    this.sweepIntervalMs = config.sweepIntervalMs || 6 * 3600000;
    this.seedUrls = config.sources && config.sources.seedUrls || [];
    this.modelTag = config.model && config.model.model || 'qwen3.5:9b';
    this.maxSourcesPerJob = 4;
  }

  async enqueue(payload) {
    return this.store.withLock(async () => {
      const state = await this.store.read();
      const job = addJob(state, 'research', payload, this.now());
      await this.store.save(state);
      return job;
    });
  }

  async schedule() {
    return this.store.withLock(async () => {
      const state = await this.store.read();
      const now = this.now();
      for (const finding of state.findings) {
        if (finding.status === 'accepted' && Date.parse(finding.expiresAt) <= now) {
          finding.status = 'stale';
          event(state, now, 'expired', { findingId: finding.id });
        }
        if (['accepted', 'stale', 'quarantined'].includes(finding.status) && finding.nextAuditAt <= now) {
          addJob(state, 'audit', { findingId: finding.id }, now);
        }
      }
      if (state.nextSweepAt <= now) {
        for (const url of this.seedUrls) addJob(state, 'research', { urls: [url] }, now);
        for (const query of QUERIES) addJob(state, 'research', { query }, now);
        state.nextSweepAt = now + this.sweepIntervalMs;
        event(state, now, 'sweep-scheduled', {});
      }
      await this.store.save(state);
      return state;
    });
  }

  async cancel(id) {
    return this.store.withLock(async () => {
      const state = await this.store.read();
      const job = state.jobs.find((entry) => entry.id === id);
      if (!job) throw new Error('Research job was not found.');
      if (!TERMINAL.has(job.status)) job.status = 'cancelled';
      event(state, this.now(), 'cancelled', { jobId: id });
      await this.store.save(state);
      return job;
    });
  }

  async runOne({ signal } = {}) {
    return this.store.withLock(async () => {
      signal?.throwIfAborted();
      const state = await this.store.read();
      const now = this.now();
      // The process lock proves no older worker is still using this checkpoint.
      for (const job of state.jobs) if (job.status === 'running') job.status = 'queued';
      const job = state.jobs.find((entry) => ['queued', 'retry'].includes(entry.status) && entry.nextRunAt <= now);
      if (!job) { await this.store.save(state); return null; }
      job.status = 'running';
      job.attempts++;
      job.startedAt = iso(now);
      await this.checkpoint(state, job, 'started');
      try {
        if (job.kind === 'audit') await this.audit(state, job, signal);
        else await this.research(state, job, signal);
        job.status = job.unreviewedPassages && job.unreviewedPassages.length ? 'partial' : 'done';
        job.finishedAt = iso(this.now());
        delete job.error;
        await this.checkpoint(state, job, job.status);
      } catch (error) {
        const aborted = signal && signal.aborted;
        if (aborted) job.attempts--;
        job.status = aborted ? 'queued' : job.attempts >= this.maxAttempts ? 'failed' : 'retry';
        // Avoid persisting arbitrary upstream errors, which may contain secrets.
        job.error = aborted ? 'Worker stopped; checkpoint retained.' : 'A research source, model response, or validation step failed. Check local configuration and retry.';
        job.failureCode = error && /^[A-Z_]{2,40}$/.test(error.code) ? error.code : 'RESEARCH_STEP_FAILED';
        const retryMs = Number.isFinite(error && error.retryAfterMs) ? Math.min(DAY, Math.max(1000, error.retryAfterMs)) : 60000 * 2 ** Math.min(job.attempts - 1, 8);
        job.nextRunAt = this.now() + (aborted ? 0 : retryMs);
        if (job.kind === 'audit') {
          const finding = state.findings.find((entry) => entry.id === job.payload.findingId);
          if (finding) {
            finding.status = 'quarantined'; finding.nextAuditAt = this.now() + this.auditIntervalMs;
            await this.store.report(finding);
          }
        }
        await this.checkpoint(state, job, aborted ? 'stopped' : job.status);
        if (aborted) throw error;
      }
      return structuredClone(job);
    });
  }

  async checkpoint(state, job, type) {
    event(state, this.now(), type, { jobId: job.id, stage: job.stage });
    await this.store.save(state);
    try { this.onProgress({ type, jobId: job.id, stage: job.stage }); } catch { /* progress is advisory */ }
  }

  async gather(state, job, signal) {
    let urls = job.payload.urls;
    if (!urls) {
      const query = job.payload.query;
      if (typeof query !== 'string' || !query.trim() || query.length > 500) throw new Error('A bounded research query is required.');
      const results = await Promise.allSettled([
        this.sources.searchWeb(query, { signal }), this.sources.searchGithub(query, { signal }),
      ]);
      urls = [...new Set(results.flatMap((result) => result.status === 'fulfilled' ? result.value.results.map((entry) => entry.url) : []))];
      if (!urls.length) {
        const limited = results.find((result) => result.status === 'rejected' && result.reason && result.reason.code === 'RATE_LIMITED');
        if (limited) throw limited.reason;
        throw new Error('Search returned no usable evidence. Configure web search or add primary source URLs.');
      }
    }
    if (!Array.isArray(urls) || urls.length > 20 || urls.some((url) => typeof url !== 'string' || url.length > 2000)) throw new Error('Invalid source URLs.');
    const keys = [];
    job.sourceSnapshots = [];
    state.processedSources ||= [];
    for (const url of urls.slice(0, this.maxSourcesPerJob)) {
      signal?.throwIfAborted();
      const source = await this.sources.fetchSource(url, { signal });
      const sourceIdentity = digest([source.url, source.sha256, this.modelTag, 1]);
      if (state.processedSources.some((entry) => entry.identity === sourceIdentity && entry.reviewedAt > this.now() - this.auditIntervalMs)) continue;
      const parentKey = await this.store.saveSource(source);
      job.sourceSnapshots.push({ key: parentKey, identity: sourceIdentity });
      // Process the whole fetched page in bounded passages. Never silently slice
      // a long source to the first model context window.
      for (let start = 0; start < source.content.length; start += 4500) {
        const content = source.content.slice(start, start + 5000);
        const passage = { ...source, id: source.id + ':' + start, content,
          sha256: crypto.createHash('sha256').update(content).digest('hex'),
          parentKey, parentSha256: source.sha256, startChar: start, endChar: start + content.length };
        keys.push(await this.store.saveSource(passage));
        if (start + content.length >= source.content.length) break;
      }
    }
    if (urls.length > this.maxSourcesPerJob) job.coverageNote = 'Only the first four search results were fetched; search coverage is partial.';
    return keys;
  }

  async research(state, job, signal) {
    if (job.stage === 'gather') {
      job.sourceKeys = await this.gather(state, job, signal);
      job.chunkIndex = 0;
      job.stage = 'propose';
      await this.checkpoint(state, job, 'evidence-saved');
    }
    while (job.chunkIndex < job.sourceKeys.length) {
      signal?.throwIfAborted();
      try {
        const sources = [await this.store.source(job.sourceKeys[job.chunkIndex])];
        if (job.stage === 'propose') {
          const answer = await this.model.complete('researcher', { sources }, { signal });
          signal?.throwIfAborted();
          if (!answer || !Array.isArray(answer.proposals) || answer.proposals.length > 4) throw new Error('Invalid proposal batch.');
          job.proposals = answer.proposals;
          job.proposerModel = this.modelTag;
          job.pendingSourceRequests = answer.sourceRequests || [];
          job.stage = 'challenge';
          await this.checkpoint(state, job, 'proposals-saved');
        }
        if (job.pendingSourceRequests && job.pendingSourceRequests.length) {
          if (!Array.isArray(job.pendingSourceRequests) || job.pendingSourceRequests.length > 2) throw new Error('Invalid source requests.');
          const depth = Number.isInteger(job.payload.depth) ? job.payload.depth : 0;
          job.followUps ||= 0;
          for (const request of job.pendingSourceRequests) {
            if (depth >= 2 || job.followUps >= 2) break;
            if (request && Object.keys(request).length === 1 && typeof request.url === 'string' && request.url.length <= 2000) {
              addJob(state, 'research', { urls: [request.url], depth: depth + 1 }, this.now());
            } else if (request && Object.keys(request).length === 1 && typeof request.query === 'string' && request.query.length <= 500 && request.query.trim()) {
              addJob(state, 'research', { query: request.query, depth: depth + 1 }, this.now());
            } else throw new Error('Invalid source request.');
            job.followUps++;
          }
          delete job.pendingSourceRequests;
          await this.checkpoint(state, job, 'followups-scheduled');
        }
        for (const proposal of job.proposals) {
          signal?.throwIfAborted();
          const id = proposalHash(proposal);
          const prior = state.findings.find((finding) => finding.id === id);
          if (job.findingIds.includes(id)) {
            if (prior) await this.store.report(prior);
            continue;
          }
          if (prior && prior.provenance && prior.provenance.model === this.modelTag
            && Date.parse(prior.lastReviewedAt || prior.createdAt) > this.now() - this.auditIntervalMs) {
            await this.store.report(prior);
            job.findingIds.push(id);
            continue;
          }
          // Fresh conversation; the host binds the reviewer to the proposal.
          const review = await this.model.complete('challenger', { proposal, sources }, { signal });
          signal?.throwIfAborted();
          const challenge = { ...review, proposalHash: id, reviewer: 'challenger' };
          const validation = await validateProposal(proposal, sources, challenge, { now: this.now() });
          signal?.throwIfAborted();
          const now = this.now();
          const provenance = { pipelineVersion: 1, model: job.proposerModel || this.modelTag, reviewerModel: this.modelTag,
            researcherRole: 'researcher', reviewerRole: 'challenger', sequentialContexts: true };
          const finding = { id, proposalHash: id, proposal, sourceKeys: [job.sourceKeys[job.chunkIndex]], challenge, validation,
            methodKey: methodKey(proposal), lastReviewedAt: iso(now), provenance,
            status: validation.ok ? 'accepted' : 'rejected', createdAt: prior ? prior.createdAt : iso(now),
            ...(validation.ok ? { acceptedAt: iso(now), expiresAt: iso(now + this.auditIntervalMs) } : {}),
            nextAuditAt: now + this.auditIntervalMs, audits: prior ? [...prior.audits, { at: prior.lastReviewedAt || prior.createdAt,
              sourceKeys: prior.sourceKeys, challenge: prior.challenge, validation: prior.validation, provenance: prior.provenance }] : [],
            originalReview: prior && prior.originalReview || { at: iso(now), sourceKeys: [job.sourceKeys[job.chunkIndex]], challenge, validation, provenance } };
          if (validation.ok) for (const previous of state.findings) {
            if (previous.id !== id && previous.methodKey === finding.methodKey && previous.status === 'accepted') {
              previous.status = 'superseded';
              previous.supersededBy = id;
              await this.store.report(previous);
            }
          }
          if (prior) state.findings[state.findings.indexOf(prior)] = finding;
          else state.findings.push(finding);
          await this.store.report(finding);
          job.findingIds.push(id);
          await this.checkpoint(state, job, finding.status);
        }
      } catch (error) {
        if (!['PAYLOAD_TOO_LARGE', 'MODEL_TRUNCATED'].includes(error.code)) throw error;
        job.unreviewedPassages ||= [];
        job.unreviewedPassages.push({ sourceKey: job.sourceKeys[job.chunkIndex], reason: error.code, at: iso(this.now()) });
        event(state, this.now(), 'passage-unresolved', { jobId: job.id, sourceKey: job.sourceKeys[job.chunkIndex], reason: error.code });
      }
      delete job.proposals;
      delete job.pendingSourceRequests;
      job.chunkIndex++;
      job.stage = 'propose';
      await this.checkpoint(state, job, 'passage-reviewed');
    }
    const fresh = job.unreviewedPassages && job.unreviewedPassages.length ? []
      : (job.sourceSnapshots || []).map((entry) => ({ identity: entry.identity, reviewedAt: this.now() }));
    const ids = new Set(fresh.map((entry) => entry.identity));
    state.processedSources = [...state.processedSources.filter((entry) => !ids.has(entry.identity)), ...fresh].slice(-10000);
  }

  async audit(state, job, signal) {
    const finding = state.findings.find((entry) => entry.id === job.payload.findingId);
    if (!finding) throw new Error('Audit finding is missing.');
    // Quarantine before network/model work: a crash cannot keep a failed audit live.
    finding.status = 'quarantined';
    job.stage = 'audit';
    await this.store.report(finding);
    await this.checkpoint(state, job, 'audit-started');
    const old = await Promise.all(finding.sourceKeys.map((key) => this.store.source(key)));
    const sources = [];
    const sourceKeys = [];
    for (const previous of old) {
      signal?.throwIfAborted();
      const full = await this.sources.fetchSource(previous.url, { signal });
      const parentKey = await this.store.saveSource(full);
      const content = previous.parentKey ? full.content.slice(previous.startChar, previous.endChar) : full.content;
      const source = { ...full, content, sha256: crypto.createHash('sha256').update(content).digest('hex'),
        ...(previous.parentKey ? { parentKey, parentSha256: full.sha256, startChar: previous.startChar, endChar: previous.startChar + content.length } : {}) };
      // Evidence IDs are stable across re-fetches even when source content changes.
      sources.push({ ...source, id: previous.id });
      sourceKeys.push(await this.store.saveSource(sources.at(-1)));
    }
    const review = await this.model.complete('challenger', { proposal: finding.proposal, sources, audit: true }, { signal });
    signal?.throwIfAborted();
    const challenge = { ...review, proposalHash: finding.id, reviewer: 'challenger' };
    const validation = await validateProposal(finding.proposal, sources, challenge, { now: this.now() });
    const now = this.now();
    finding.audits.push({ at: iso(now), sourceKeys, challenge, validation,
      provenance: { model: this.modelTag, pipelineVersion: 1, reviewerRole: 'challenger' } });
    finding.challenge = challenge;
    finding.validation = validation;
    finding.sourceKeys = sourceKeys;
    finding.status = validation.ok ? 'accepted' : 'quarantined';
    finding.lastReviewedAt = iso(now);
    finding.nextAuditAt = now + this.auditIntervalMs;
    if (validation.ok) { finding.acceptedAt = iso(now); finding.expiresAt = iso(now + this.auditIntervalMs); }
    await this.store.report(finding);
  }
}

module.exports = { ResearchWorker, QUERIES, addJob };
