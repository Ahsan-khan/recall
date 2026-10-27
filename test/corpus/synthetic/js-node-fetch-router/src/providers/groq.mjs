import { CLASSIFIER_SYSTEM } from '../prompts.mjs';

const LABELS = new Set(['billing', 'bug', 'how-to', 'account', 'feedback', 'spam']);

/**
 * Labels a support message for routing.
 * @param {string} text the customer's message
 * @returns {Promise<string>} one of LABELS, or "how-to" when the model answers something else
 */
export async function classifyMessage(text) {
  const payload = {
    model: 'llama-3.3-70b-versatile',
    temperature: 0,
    max_tokens: 5,
    messages: [
      { role: 'system', content: CLASSIFIER_SYSTEM },
      { role: 'user', content: text },
    ],
  };
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Groq returned ${res.status}`);
  const data = await res.json();
  const label = data.choices[0].message.content.trim().toLowerCase();
  return LABELS.has(label) ? label : 'how-to';
}
