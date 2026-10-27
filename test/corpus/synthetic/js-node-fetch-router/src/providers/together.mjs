import { TITLE_PROMPT } from '../prompts.mjs';

export async function titleFor(transcript) {
  const res = await fetch('https://api.together.xyz/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.TOGETHER_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      max_tokens: 20,
      messages: [{ role: 'user', content: TITLE_PROMPT + '\n\n' + transcript }],
    }),
  });
  if (!res.ok) throw new Error(`Together returned ${res.status}`);
  const data = await res.json();
  return data.choices[0].message.content.replace(/^"|"$/g, '').trim();
}
