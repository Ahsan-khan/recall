'use strict';

const crypto = require('node:crypto');

/**
 * Running experiments: variants and their weights (out of 100). A unit (usually a hotel) always
 * lands in the same variant, so a hotel never flips between variants mid-experiment.
 */
const EXPERIMENTS = {
  'fallback-greeting-delivery': { enabled: true, variants: { calm: 50, bright: 50 } },
};

/**
 * The variant of an experiment for one unit. Unknown or stopped experiments return 'control'.
 * @param {string} experiment
 * @param {string} unitId
 * @returns {Promise<string>}
 */
async function variantFor(experiment, unitId) {
  const definition = EXPERIMENTS[experiment];
  if (!definition?.enabled) return 'control';
  const bucket = crypto.createHash('sha256').update(`${experiment}:${unitId}`).digest().readUInt32BE(0) % 100;
  let threshold = 0;
  for (const [variant, weight] of Object.entries(definition.variants)) {
    threshold += weight;
    if (bucket < threshold) return variant;
  }
  return 'control';
}

module.exports = { variantFor, EXPERIMENTS };
