// Case: duplicate_declarations
// Tests: CommonJS (sloppy script rules) allows a function to be declared twice: the last
// declaration is the one that runs. Also an object stored inside an array literal and changed
// through that array (holder[0].text = ...).
// Expected: pickPersona() runs the second body, so its text is "You are the second persona." (or
// dynamic), never the first body's text. sys.text is changed through the array, so it is dynamic.
const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic();

function pickPersona() {
  return 'You are the first persona.';
}

function pickPersona() {
  return 'You are the second persona.';
}

const sys = { text: 'Use plain words.' };
const holder = [sys];
holder[0].text = 'Use legal words.';

async function duplicateDeclarations(question) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: pickPersona() + ' ' + sys.text,
    messages: [{ role: 'user', content: question }],
  });
}

module.exports = { duplicateDeclarations };
