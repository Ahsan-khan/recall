'use strict';

// Research can suggest places to look. It cannot grant source checks, create
// editable text, or change the scanner catalogue.
const { sha256 } = require('../core/model');

const MAX_HINTS = 16;
const MAX_HINT_CHARS = 16 * 1024;
const MAX_LIFETIME_MS = 31 * 24 * 60 * 60 * 1000;
const KEYS = ['id', 'title', 'language', 'scope', 'guidance', 'limitations', 'expiresAt'];
const LANGUAGES = new Set(['javascript', 'typescript', 'python']);

function plain(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function text(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function instant(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) ? Date.parse(value) : NaN;
}

function timeOf(value) {
  const now = value === undefined ? Date.now() : value instanceof Date ? value.getTime() : Number(value);
  if (!Number.isFinite(now)) throw new Error('Research hint time must be valid.');
  return now;
}

function validHint(value, now) {
  if (!plain(value) || Object.keys(value).some((k) => !KEYS.includes(k))) return false;
  if (!text(value.id, 128) || !/^[a-zA-Z0-9_.:-]+$/.test(value.id)
    || !text(value.title, 160) || !LANGUAGES.has(value.language) || !text(value.guidance, 4000)) return false;
  if (!plain(value.scope) || Object.keys(value.scope).some((k) => !['package', 'version', 'api'].includes(k))) return false;
  if (!['package', 'version', 'api'].every((k) => text(value.scope[k], 200))) return false;
  if (!Array.isArray(value.limitations) || !value.limitations.length || value.limitations.length > 12
    || !value.limitations.every((s) => text(s, 1000))) return false;
  const expires = instant(value.expiresAt);
  return Number.isFinite(expires) && expires > now && expires - now <= MAX_LIFETIME_MS;
}

/** Bounded data projection; unknown fields cannot become model instructions. */
function normalizeHints(values, { now: suppliedNow } = {}) {
  const now = timeOf(suppliedNow);
  const warnings = [];
  const hints = [];
  const seen = new Set();
  let used = 2;
  let ignored = 0;
  if (values !== undefined && !Array.isArray(values)) {
    return { hints, revision: sha256('[]'), warnings: ['Research hints were ignored because their format is invalid.'] };
  }
  const list = values || [];
  // Bound even locally supplied records before inspecting their contents.
  for (const value of list.slice(0, 1000)) {
    if (!validHint(value, now) || seen.has(value.id)) { ignored++; continue; }
    const hint = { id: value.id, title: value.title, language: value.language,
      scope: { package: value.scope.package, version: value.scope.version, api: value.scope.api },
      guidance: value.guidance, limitations: [...value.limitations], expiresAt: value.expiresAt };
    const size = JSON.stringify(hint).length + 1;
    if (hints.length === MAX_HINTS || used + size > MAX_HINT_CHARS) { ignored++; continue; }
    hints.push(hint);
    seen.add(hint.id);
    used += size;
  }
  ignored += Math.max(0, list.length - 1000);
  hints.sort((a, b) => a.id.localeCompare(b.id));
  if (ignored) warnings.push(`${ignored} expired, invalid, duplicate or excess research hints were ignored.`);
  return { hints, revision: sha256(JSON.stringify(hints)), warnings };
}

/** Only accepted, current, hash-bound findings cross into source discovery. */
function selectHints(records, { now: suppliedNow } = {}) {
  const now = timeOf(suppliedNow);
  const candidates = [];
  let invalid = 0;
  if (!Array.isArray(records)) return normalizeHints(records, { now });
  for (const record of records.slice(0, 1000)) {
    if (!plain(record) || record.status !== 'accepted') continue;
    const challenge = record.challenge;
    const accepted = instant(record.acceptedAt);
    const expires = instant(record.expiresAt);
    let bound = false;
    try {
      bound = typeof record.proposalHash === 'string' && /^[a-f0-9]{64}$/.test(record.proposalHash)
        && require('./validate').proposalHash(record.proposal) === record.proposalHash;
    } catch { /* An unavailable validator fails closed. */ }
    if (!bound || !plain(challenge) || challenge.proposalHash !== record.proposalHash
      || challenge.reviewer !== 'challenger' || challenge.verdict !== 'support'
      || !plain(record.validation) || record.validation.ok !== true
      || record.validation.proposalHash && record.validation.proposalHash !== record.proposalHash
      || !Number.isFinite(accepted) || accepted > now + 5 * 60 * 1000
      || !Number.isFinite(expires) || expires <= accepted || expires - accepted > MAX_LIFETIME_MS) {
      invalid++;
      continue;
    }
    const p = record.proposal;
    candidates.push({ acceptedAt: accepted, hint: { id: record.id, title: p.title, language: p.language, scope: p.scope,
      guidance: p.guidance, limitations: p.limitations, expiresAt: record.expiresAt } });
  }
  const current = candidates.sort((a, b) => b.acceptedAt - a.acceptedAt || a.hint.id.localeCompare(b.hint.id)).map((entry) => entry.hint);
  const result = normalizeHints(current, { now });
  if (invalid) result.warnings.push(`${invalid} accepted research records lacked current bound validation and were ignored.`);
  if (records.length > 1000) result.warnings.push('Research hint selection was limited to 1000 records.');
  return result;
}

module.exports = { selectHints, normalizeHints, MAX_HINTS, MAX_HINT_CHARS };
