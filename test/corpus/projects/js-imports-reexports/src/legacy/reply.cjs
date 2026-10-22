// Project: js-imports-reexports (src/legacy/reply.cjs)
// Tests: CommonJS imports: a destructured require of a module.exports object, and member access on
// a required module that uses exports.X.
// Expected: TONE, SIGN_OFF and legal.DISCLAIMER resolve to their literals (SPEC 5: module.exports =
// {...}, exports.X = ...). "text" is a placeholder; reply() is exported but never called.
const Anthropic = require('@anthropic-ai/sdk');
const { TONE, SIGN_OFF } = require('./tone.cjs');
const legal = require('./legal.cjs');

const client = new Anthropic();

async function reply(text) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 400,
    system: TONE + ' ' + legal.DISCLAIMER,
    messages: [{ role: 'user', content: text + '\n' + SIGN_OFF }],
  });
}

module.exports = { reply };
