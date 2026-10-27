import axios from 'axios';
import { ORDER_EXTRACT_SYSTEM } from '../prompts.mjs';

const mistral = axios.create({
  baseURL: 'https://api.mistral.ai/v1',
  headers: { Authorization: `Bearer ${process.env.MISTRAL_API_KEY}` },
  timeout: 20_000,
});

/**
 * Pulls the order numbers out of a customer message.
 * @param {string} text
 * @returns {Promise<string[]>}
 */
export async function extractOrderNumbers(text) {
  const { data } = await mistral.post('/chat/completions', {
    model: 'mistral-small-latest',
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: ORDER_EXTRACT_SYSTEM },
      { role: 'user', content: text },
    ],
  });
  const parsed = JSON.parse(data.choices[0].message.content);
  return Array.isArray(parsed.orders) ? parsed.orders : [];
}
