import type Anthropic from '@anthropic-ai/sdk';
import { json } from '../http';
import type { Env } from '../index';
import { TIP_SYSTEM } from '../prompts';

// One tip per day, shared by every clinic. Cached in KV under the date.
export async function handleTip(env: Env, anthropic: Anthropic): Promise<Response> {
  const today = new Date().toISOString().slice(0, 10);
  const cached = await env.ANSWER_CACHE.get(`tip:${today}`);
  if (cached) {
    return json({ tip: cached });
  }

  const message = await anthropic.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 120,
    system: TIP_SYSTEM,
    messages: [{ role: 'user', content: `Write the tip for ${new Date().toUTCString().slice(0, 16)}.` }],
  });
  const tip = message.content[0]?.type === 'text' ? message.content[0].text.trim() : '';
  await env.ANSWER_CACHE.put(`tip:${today}`, tip, { expirationTtl: 60 * 60 * 36 });
  return json({ tip });
}
