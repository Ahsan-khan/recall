// Case: openai_chat_basic
// Tests: OpenAI chat.completions.create in TypeScript with a developer and a user message.
// Expected: each array item is one part with its own role, in order (SPEC 3, shape "messages").
import OpenAI from 'openai';

const openai = new OpenAI();

export async function listFruits() {
  const completion = await openai.chat.completions.create({
    model: 'gpt-4.1',
    messages: [
      { role: 'developer', content: 'Reply only with valid JSON.' },
      { role: 'user', content: 'List two fruits.' },
    ],
  });
  return completion.choices[0].message.content;
}
