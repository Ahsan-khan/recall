// Case: cjs_exports
// Tests: CommonJS in one file: exports.X and module.exports.X set at the top level and read back
// in the same file, exports.MODE assigned twice, and a destructured require of the SDK class.
// Expected: SPEC 5 (exports.X = ...): TONE and SIGNOFF are their literals; MODE is assigned in
// two places, so it is dynamic. "question" is a placeholder; cjsReply is exported, never called.
'use strict';

const { OpenAI } = require('openai');

const client = new OpenAI();
exports.TONE = 'Be warm.';
module.exports.SIGNOFF = 'Thanks for asking!';
exports.MODE = 'formal';
exports.MODE = 'casual';

async function cjsReply(question) {
  return client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: exports.TONE + ' ' + module.exports.SIGNOFF },
      { role: 'user', content: question + ' (' + exports.MODE + ')' },
    ],
  });
}

exports.cjsReply = cjsReply;
