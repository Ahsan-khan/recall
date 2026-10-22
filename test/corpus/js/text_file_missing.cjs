// Case: text_file_missing
// Tests: prompt text read with fs.readFileSync from a literal path that does not exist in the
// project, and from a path held in a parameter.
// Expected: SPEC 5: a path that does not resolve to an existing project file is dynamic ("read from
// a file Recall can't locate"), with the whole read expression as expr. No text remains:
// unresolved.
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic();

async function answerFromPromptFiles(promptPath, question) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: fs.readFileSync(path.join(__dirname, 'prompts', 'missing-corpus-prompt.md'), 'utf8'),
    messages: [{ role: 'user', content: fs.readFileSync(promptPath, 'utf8') + question }],
  });
}

module.exports = { answerFromPromptFiles };
