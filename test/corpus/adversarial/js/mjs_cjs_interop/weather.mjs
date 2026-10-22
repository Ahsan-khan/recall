// Project: mjs_cjs_interop (weather.mjs)
// Tests: an ES module (.mjs) reading CommonJS files: a default import of a .cjs file (its
// module.exports object), a named import from it (Node finds exports.X names), and a require made
// with createRequire(import.meta.url).
// Expected: SPEC 5 (imports, exports.X, module.exports): SYSTEM, prompts.UNITS and extra.TONE are
// their literals. "city" is a placeholder; weatherReport is never called.
import OpenAI from 'openai';
import { createRequire } from 'node:module';
import prompts from './prompts.cjs';
import { SYSTEM } from './prompts.cjs';

const require = createRequire(import.meta.url);
const extra = require('./extra.cjs');

const client = new OpenAI();

export async function weatherReport(city) {
  return client.responses.create({
    model: 'gpt-5',
    instructions: SYSTEM + ' ' + prompts.UNITS + ' ' + extra.TONE,
    input: `Weather in ${city}?`,
  });
}
