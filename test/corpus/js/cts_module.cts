// Case: cts_module
// Tests: a .cts (CommonJS TypeScript) file using "import x = require(...)" and "export =".
// Expected: .cts files are parsed as TypeScript; the import-equals form still names the openai
// package. The call is read from literals.
import OpenAI = require('openai');

const client = new OpenAI();

async function haikuAboutTea() {
  return client.responses.create({
    model: 'gpt-5',
    instructions: 'You write haiku.',
    input: 'One haiku about green tea.',
  });
}

export = { haikuAboutTea };
