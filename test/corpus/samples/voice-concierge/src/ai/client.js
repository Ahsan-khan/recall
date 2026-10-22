'use strict';

const OpenAI = require('openai');
const config = require('../config');

let client = null;

/**
 * The shared OpenAI client, created on first use so that scripts and tests that never call the
 * API do not need a key.
 * @returns {OpenAI}
 */
function getOpenAI() {
  if (!client) {
    client = new OpenAI({ apiKey: config.openai.apiKey, maxRetries: 3, timeout: 60_000 });
  }
  return client;
}

/**
 * Replaces the shared client. Tests pass a fake here; production code never calls this.
 * @param {object|null} fake
 */
function setOpenAIForTests(fake) {
  client = fake;
}

module.exports = { getOpenAI, setOpenAIForTests };
