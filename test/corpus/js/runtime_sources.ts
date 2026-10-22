// Case: runtime_sources
// Tests: values the scanner cannot read: process.env, an awaited call to a function from a module
// that is not in the project (followed through a const), and a join over a non-literal array.
// Expected: SPEC 5: environment values, unknown calls and non-literal arrays are dynamic. When a
// const is followed to its single initializer, the expr is that initializer's text. The '\n'
// literals stay text, and "question" is a placeholder: partial.
import OpenAI from 'openai';
import { loadPrompt } from './prompt-store-not-in-corpus';

const client = new OpenAI();
const RULES = ['Be kind.', 'Be brief.'];

export async function supportReplyJs(question: string) {
  const footer = await loadPrompt('footer');
  return client.responses.create({
    model: 'gpt-5',
    instructions: process.env.SUPPORT_PROMPT + '\n' + footer,
    input: RULES.map((r) => `- ${r}`).join('\n') + '\n' + question,
  });
}
