// Case: http_axios_fetch
// Tests: raw HTTP to the AI hosts: fetch with a URL template built from a constant base,
// JSON.stringify with extra arguments, axios called with a config object (method, url, data),
// an axios instance from axios.create({ baseURL }) posting to a relative path, and
// globalThis.fetch.
// Expected: SPEC 3 raw HTTP: the host is known in all four (from the constant, the url, the
// instance's baseURL, the literal), so each is a call site reading the JSON body. Every ${} in a
// prompt is a placeholder. No function is called.
import axios from 'axios';

const ANTHROPIC_BASE = 'https://api.anthropic.com';
const openaiApi = axios.create({ baseURL: 'https://api.openai.com/v1', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } });

export async function haikuOverFetch() {
  const res = await fetch(`${ANTHROPIC_BASE}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-sonnet-4-5', max_tokens: 100, system: 'You write haiku.', messages: [{ role: 'user', content: 'Autumn.' }] }, null, 2),
  });
  return res.json();
}

export async function translateOverAxios(text: string) {
  return axios({
    method: 'post',
    url: 'https://api.openai.com/v1/responses',
    data: { model: 'gpt-5', instructions: 'Translate to German.', input: text },
  });
}

export async function classifyOverInstance(text: string) {
  return openaiApi.post('/chat/completions', {
    model: 'gpt-4o-mini',
    messages: [{ role: 'system', content: 'Classify the sentiment.' }, { role: 'user', content: text }],
  });
}

export async function geminiPingGlobal() {
  return globalThis.fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
    method: 'POST',
    body: JSON.stringify({ contents: [{ parts: [{ text: 'Say pong.' }] }] }),
  });
}
