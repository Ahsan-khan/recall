// Case: env_fallback
// Tests: a prompt taken from the environment with a fallback (process.env.X ?? DEFAULTS.system),
// and a ?? whose left side is a known string (the right side never runs).
// Expected: the environment value is only known at runtime, so the whole ?? is dynamic (never the
// fallback text alone). DEFAULTS.system ?? '...' is the left text. "question" is a placeholder.
import OpenAI from 'openai';

const client = new OpenAI();
const DEFAULTS = { system: 'You are a helpful assistant.' };

export async function envFallback(question: string) {
  return client.chat.completions.create({
    model: process.env.MODEL ?? 'gpt-4o-mini',
    messages: [
      { role: 'system', content: process.env.SYSTEM_PROMPT ?? DEFAULTS.system },
      { role: 'user', content: question },
      { role: 'assistant', content: DEFAULTS.system ?? 'never used' },
    ],
  });
}
