// Project: ts-wrappers (src/ai/unused.ts)
// Tests: a wrapper that nothing in the project calls.
// Expected: its own call site is kept, and "question" stays a placeholder.
import OpenAI from 'openai';

const client = new OpenAI();

export async function neverCalled(question: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: 'You answer billing questions.' },
      { role: 'user', content: question },
    ],
  });
}
