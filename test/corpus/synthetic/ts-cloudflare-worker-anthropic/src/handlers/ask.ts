import type Anthropic from '@anthropic-ai/sdk';
import { cacheKey, chatLog, findRelevantDocs } from '../docs';
import { badRequest, json } from '../http';
import type { Env } from '../index';

export async function handleAsk(request: Request, env: Env, anthropic: Anthropic, ctx: ExecutionContext): Promise<Response> {
  const { question, locale } = (await request.json()) as { question?: string; locale?: string };
  if (!question || question.length > 2000) {
    return badRequest('Send a question of up to 2,000 characters.');
  }

  const key = await cacheKey(question);
  const cached = await env.ANSWER_CACHE.get(key);
  if (cached) {
    ctx.waitUntil(chatLog.create(env.ANSWER_CACHE, { question, answer: cached, cached: true }));
    return json({ answer: cached, cached: true });
  }

  const docs = await findRelevantDocs(env.DOCS, question);
  const system = `You are the help-center assistant for ${env.PRODUCT_NAME}, a scheduling app for dental and physiotherapy clinics.
Answer the staff member's question using only the help articles inside <docs>. End with the title of the article you used, in the form "Source: <title>".
If the articles do not cover the question, say that you could not find it and suggest writing to ${env.SUPPORT_EMAIL}.
Never give medical, legal or billing advice about a specific patient.
Answer in the language of this locale: ${locale ?? 'en-US'}.

<docs>
${docs}
</docs>`;

  const message = await anthropic.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 800,
    system,
    messages: [{ role: 'user', content: question }],
  });

  const answer = message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');
  ctx.waitUntil(env.ANSWER_CACHE.put(key, answer, { expirationTtl: 60 * 60 * 24 }));
  ctx.waitUntil(chatLog.create(env.ANSWER_CACHE, { question, answer, cached: false }));
  return json({ answer, cached: false });
}
