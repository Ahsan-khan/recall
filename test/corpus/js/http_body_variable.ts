// Case: http_body_variable
// Tests: raw fetch where both the URL and the payload object are held in consts (one hop each).
// Expected: the URL const resolves to an api.anthropic.com literal; JSON.stringify(payload)
// resolves to the object literal, so system and messages are read as if written inline.
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

export async function terseAnswer(question: string) {
  const payload = {
    model: 'claude-sonnet-4-5',
    max_tokens: 256,
    system: 'You are terse.',
    messages: [{ role: 'user', content: question }],
  };
  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(payload),
  });
  return res.json();
}
