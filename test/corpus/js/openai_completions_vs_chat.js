// Case: openai_completions_vs_chat
// Tests: the legacy completions.create({ prompt }) next to chat.completions.create, in a plain
// .js ES module.
// Expected: "completions.create" is a suffix of "chat.completions.create"; each call must be
// reported once, as its most specific API.
import OpenAI from 'openai';

const client = new OpenAI();

export async function taglines() {
  const legacy = await client.completions.create({
    model: 'gpt-3.5-turbo-instruct',
    prompt: 'Write a tagline for an ice cream shop.',
    max_tokens: 20,
  });
  const chat = await client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'Write a tagline for a bakery.' }],
  });
  return [legacy, chat];
}
