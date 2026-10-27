import { SUMMARY_SYSTEM } from '../prompts.mjs';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

/**
 * Summarizes a whole support conversation.
 * @param {string} transcript the conversation, one "Customer:" or "Agent:" line per message
 */
export async function summarizeConversation(transcript) {
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://switchyard.example.com',
      'X-Title': 'Switchyard',
    },
    body: JSON.stringify({
      model: 'anthropic/claude-sonnet-4.5',
      temperature: 0.2,
      messages: [
        { role: 'system', content: SUMMARY_SYSTEM },
        { role: 'user', content: transcript },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenRouter returned ${res.status}`);
  const data = await res.json();
  return data.choices[0].message.content;
}
