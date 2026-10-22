// Case: http_fetch_anthropic
// Tests: raw fetch to api.anthropic.com with body: JSON.stringify({ system, messages }).
// Expected: SPEC 3 reads system and messages from the JSON body (slots body.system,
// body.messages[0].content). Headers are not prompt text; "text" is a placeholder.
export async function translateViaHttp(text: string) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY ?? '',
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-5',
      max_tokens: 256,
      system: 'You translate English to Spanish.',
      messages: [{ role: 'user', content: text }],
    }),
  });
  return res.json();
}
