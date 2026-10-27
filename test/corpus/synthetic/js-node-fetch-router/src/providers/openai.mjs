import axios from 'axios';
import { REPLY_SYSTEM } from '../prompts.mjs';

/**
 * Drafts a reply for an agent to edit.
 * @param {string} ticketText the customer's latest message
 * @param {'warm'|'brief'} tone how the reply should sound
 */
export async function draftReply(ticketText, tone) {
  const { data } = await axios.post(
    'https://api.openai.com/v1/chat/completions',
    {
      model: 'gpt-5-mini',
      messages: [
        { role: 'system', content: REPLY_SYSTEM },
        { role: 'user', content: `Tone: ${tone}\n\nCustomer message:\n${ticketText}` },
      ],
    },
    { headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, timeout: 30_000 },
  );
  return data.choices[0].message.content;
}
