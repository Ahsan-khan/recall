'use strict';

const config = require('../config');
const logger = require('../logger');
const { getOpenAI } = require('./client');

/**
 * Sends one system prompt and one user message to the chat model and returns the reply text.
 * The small text features use this; steps that need structured output call the SDK directly.
 * @param {object} request
 * @param {string} request.system  the system prompt
 * @param {string} request.prompt  the user message
 * @param {string} [request.model]
 * @param {number} [request.temperature]
 * @param {number} [request.maxTokens]
 * @returns {Promise<string>}
 */
async function complete({ system, prompt, model = config.models.text, temperature = 0.4, maxTokens = 800 }) {
  const started = Date.now();
  const completion = await getOpenAI().chat.completions.create({
    model,
    temperature,
    max_completion_tokens: maxTokens,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
  });
  logger.debug({ model, ms: Date.now() - started, usage: completion.usage }, 'llm.complete');
  return completion.choices[0].message.content.trim();
}

module.exports = { complete };
