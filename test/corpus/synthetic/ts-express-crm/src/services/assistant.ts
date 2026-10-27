import { config } from '../config.js';
import { listOpenDeals, loadAssistantThread, pipelineSnapshot } from '../db.js';
import { client } from '../lib/openai.js';
import { ASSISTANT_SYSTEM, PIPELINE_DIGEST_SYSTEM } from '../prompts.js';

/**
 * Streams Fernway Assist's answer to a question, piece by piece.
 * @param userId the signed-in user, whose thread and deals are loaded
 * @param question the new question
 */
export async function* streamAssistantReply(userId: string, question: string): AsyncGenerator<string> {
  const thread = await loadAssistantThread(userId);
  const snapshot = await pipelineSnapshot(userId);

  const stream = await client.chat.completions.create({
    model: config.models.drafting,
    stream: true,
    messages: [
      { role: 'system', content: ASSISTANT_SYSTEM },
      { role: 'system', content: `Pipeline records (name | stage | amount | close date):\n${snapshot}` },
      ...thread,
      { role: 'user', content: question },
    ],
  });

  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    if (delta) yield delta;
  }
}

/** The Monday digest. Runs from a timer in server.ts. */
export async function weeklyPipelineDigest(): Promise<string> {
  const deals = await listOpenDeals();
  const completion = await client.chat.completions.create({
    model: config.models.notes,
    messages: [
      { role: 'system', content: PIPELINE_DIGEST_SYSTEM },
      { role: 'user', content: deals.map((d) => `${d.name} | ${d.stage} | ${d.amount} | last activity ${d.lastActivity}`).join('\n') },
    ],
  });
  return completion.choices[0]?.message.content ?? '';
}
