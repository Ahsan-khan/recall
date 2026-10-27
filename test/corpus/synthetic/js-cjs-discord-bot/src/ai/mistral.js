'use strict';

const { Mistral } = require('@mistralai/mistralai');
const { MODERATION_RULES } = require('../prompts');

const mistral = new Mistral({ apiKey: process.env.MISTRAL_API_KEY });

const VERDICTS = ['ALLOW', 'REVIEW', 'REMOVE'];

/**
 * Asks the moderation model about one message. Anything unexpected counts as REVIEW.
 * @param {string} text
 * @returns {Promise<'ALLOW'|'REVIEW'|'REMOVE'>}
 */
async function checkMessage(text) {
  const result = await mistral.chat.complete({
    model: 'mistral-small-latest',
    temperature: 0,
    maxTokens: 3,
    messages: [
      { role: 'system', content: MODERATION_RULES },
      { role: 'user', content: text },
    ],
  });
  const verdict = String(result.choices[0].message.content).trim().toUpperCase();
  return VERDICTS.includes(verdict) ? verdict : 'REVIEW';
}

module.exports = { checkMessage };
