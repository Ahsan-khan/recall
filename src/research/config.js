'use strict';

const fs = require('node:fs');
const net = require('node:net');

const DEFAULT_CONFIG = Object.freeze({
  maxAttempts: 3, auditIntervalMs: 7 * 24 * 60 * 60 * 1000, sweepIntervalMs: 6 * 60 * 60 * 1000,
  hardware: Object.freeze({ gpu: 'RTX 5080', systemRamGb: 64, maxParallelModelRequests: 1 }),
  model: Object.freeze({
    endpoint: 'http://127.0.0.1:11434', model: 'qwen3.5:9b', contextTokens: 16384,
    predictTokens: 4096, maxPayloadChars: 24000, timeoutMs: 180000, maxResponseBytes: 1024 * 1024,
    keepAlive: '10m',
  }),
  sources: Object.freeze({
    allowedHosts: Object.freeze([
      'github.com', 'api.github.com', 'raw.githubusercontent.com', 'modelcontextprotocol.io',
      'docs.langchain.com', 'js.langchain.com', 'python.langchain.com', 'docs.llamaindex.ai',
      'docs.crewai.com', 'ai.pydantic.dev', 'ai-sdk.dev', 'mastra.ai', 'platform.openai.com',
      'developers.openai.com', 'docs.anthropic.com', 'platform.claude.com', 'ai.google.dev',
      'docs.ollama.com', 'ollama.com',
    ]),
    seedUrls: Object.freeze([
      'https://modelcontextprotocol.io/specification/latest/server/prompts',
      'https://api.github.com/repos/modelcontextprotocol/typescript-sdk/releases/latest',
      'https://api.github.com/repos/langchain-ai/langchain/releases/latest',
      'https://api.github.com/repos/vercel/ai/releases/latest',
      'https://api.github.com/repos/openai/openai-agents-python/releases/latest',
      'https://api.github.com/repos/anthropics/anthropic-sdk-python/releases/latest',
      'https://api.github.com/repos/ollama/ollama/releases/latest',
    ]),
    braveToken: '', githubToken: '', githubSearch: 'repositories', timeoutMs: 30000,
    maxBytes: 256 * 1024, searchLimit: 5,
  }),
});

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object.`);
}

function integer(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}.`);
}

function localEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('The local model endpoint must be a loopback HTTP URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) {
    throw new Error('The local model endpoint must use localhost, 127.0.0.1 or ::1 without credentials or a path.');
  }
  return url.origin;
}

function publicHost(value) {
  if (typeof value !== 'string' || value !== value.toLowerCase() || value.length > 253 || net.isIP(value)
    || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)
    || /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(value)) {
    throw new Error('Source hosts must be exact public DNS names, without wildcards, paths or IP addresses.');
  }
  return value;
}

function sourceUrl(value, allowedHosts) {
  let url;
  try { url = new URL(value); } catch { throw new Error('A research source URL is invalid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443'
    || !allowedHosts.includes(url.hostname) || net.isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    throw new Error('Research sources must use HTTPS on an explicitly allowed public host.');
  }
  publicHost(url.hostname);
  url.hash = '';
  return url.href;
}

function resolveConfig(input = {}) {
  object(input, 'Research configuration');
  for (const key of ['model', 'sources', 'hardware']) if (input[key] !== undefined) object(input[key], key);
  const config = {
    maxAttempts: DEFAULT_CONFIG.maxAttempts, auditIntervalMs: DEFAULT_CONFIG.auditIntervalMs, sweepIntervalMs: DEFAULT_CONFIG.sweepIntervalMs,
    ...input,
    hardware: { ...DEFAULT_CONFIG.hardware, ...input.hardware },
    model: { ...DEFAULT_CONFIG.model, ...input.model },
    sources: { ...DEFAULT_CONFIG.sources, ...input.sources },
  };
  const { model, sources, hardware } = config;
  integer(config.maxAttempts, 'maxAttempts', 1, 10);
  integer(config.auditIntervalMs, 'auditIntervalMs', 60 * 60 * 1000, 30 * 24 * 60 * 60 * 1000);
  integer(config.sweepIntervalMs, 'sweepIntervalMs', 5 * 60 * 1000, 7 * 24 * 60 * 60 * 1000);
  model.endpoint = localEndpoint(model.endpoint);
  if (typeof model.model !== 'string' || !/^qwen[\w.:-]{0,120}$/i.test(model.model) || /(?:^|[-:])cloud(?:$|[-:])/i.test(model.model)) {
    throw new Error('Choose a locally installed Qwen model tag; cloud model tags are not allowed.');
  }
  integer(model.contextTokens, 'Model contextTokens', 4096, 131072);
  integer(model.predictTokens, 'Model predictTokens', 512, 16384);
  integer(model.maxPayloadChars, 'Model maxPayloadChars', 1000, 200000);
  if (model.predictTokens >= model.contextTokens || model.maxPayloadChars + 16000 > (model.contextTokens - model.predictTokens) * 4) {
    throw new Error('The payload and output budgets must fit inside the model context.');
  }
  integer(model.timeoutMs, 'Model timeoutMs', 1000, 600000);
  integer(model.maxResponseBytes, 'Model maxResponseBytes', 1024, 4 * 1024 * 1024);
  if (typeof model.keepAlive !== 'string' || !/^\d{1,3}[smh]$/.test(model.keepAlive)) throw new Error('Model keepAlive must be a bounded duration.');
  if (hardware.maxParallelModelRequests !== 1) throw new Error('This single GPU profile requires one model request at a time.');
  if (typeof hardware.gpu !== 'string' || hardware.gpu.length > 100) throw new Error('The GPU profile is invalid.');
  integer(hardware.systemRamGb, 'System memory', 8, 1024);
  if (!Array.isArray(sources.allowedHosts) || sources.allowedHosts.length < 1 || sources.allowedHosts.length > 100) throw new Error('Set a bounded source host allowlist.');
  sources.allowedHosts = [...new Set(sources.allowedHosts.map(publicHost))];
  if (!Array.isArray(sources.seedUrls) || sources.seedUrls.length > 100) throw new Error('Set at most 100 seed source URLs.');
  sources.seedUrls = [...new Set(sources.seedUrls.map((value) => sourceUrl(value, sources.allowedHosts)))];
  if (!['repositories', 'code'].includes(sources.githubSearch)) throw new Error('GitHub search must be repositories or code.');
  for (const key of ['braveToken', 'githubToken']) {
    if (typeof sources[key] !== 'string' || sources[key].length > 4096 || /[\r\n]/.test(sources[key])) throw new Error('A research API token is invalid.');
  }
  integer(sources.timeoutMs, 'Source timeoutMs', 1000, 120000);
  integer(sources.maxBytes, 'Source maxBytes', 1024, 512 * 1024);
  integer(sources.searchLimit, 'Source searchLimit', 1, 20);
  return config;
}

function loadConfig(file) {
  if (!file) return resolveConfig();
  const bytes = fs.readFileSync(file);
  if (bytes.length > 128 * 1024) throw new Error('Research configuration is too large.');
  let input;
  try { input = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Research configuration must contain valid JSON.'); }
  return resolveConfig(input);
}

module.exports = { DEFAULT_CONFIG, loadConfig, resolveConfig, localEndpoint, publicHost, sourceUrl };
