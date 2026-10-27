import { TRANSLATE_SYSTEM, WARMUP_PROMPT } from '../prompts.mjs';

const OLLAMA_CHAT_URL = 'http://localhost:11434/api/chat';

/**
 * Loads the model into memory so the first real request is fast.
 * @param {string} [model]
 */
export async function warmUp(model = 'llama3.2') {
  const res = await fetch(OLLAMA_CHAT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, keep_alive: '30m', messages: [{ role: 'user', content: WARMUP_PROMPT }] }),
  });
  return res.ok;
}

export async function translateLocally(text, targetLanguage) {
  const body = {
    model: 'llama3.2',
    stream: false,
    messages: [
      { role: 'system', content: TRANSLATE_SYSTEM },
      { role: 'user', content: `Translate into ${targetLanguage}:\n\n${text}` },
    ],
  };
  const res = await fetch('http://localhost:11434/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
  const data = await res.json();
  return data.message.content;
}
