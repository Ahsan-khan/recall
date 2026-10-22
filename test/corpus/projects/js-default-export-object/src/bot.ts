// Project: js-default-export-object (src/bot.ts)
// Tests: a default import of an object literal (export default { ... }) read with dot access and
// with a quoted key.
// Expected: SPEC 5 (imports: export default; object members with literal keys): prompts.system and
// prompts['sign-off'] resolve to their literals in src/prompts/support.ts. "question" is a
// placeholder; answer() is never called.
import OpenAI from 'openai';
import prompts from './prompts/support';

const client = new OpenAI();

export async function answer(question: string) {
  return client.responses.create({
    model: 'gpt-5',
    instructions: prompts.system,
    input: question + '\n\n' + prompts['sign-off'],
  });
}
