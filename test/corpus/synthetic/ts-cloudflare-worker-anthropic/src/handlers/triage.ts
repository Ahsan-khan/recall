import { TRIAGE_SYSTEM } from '../prompts';

export interface InboundEmail {
  from: string;
  subject: string;
  body: string;
}

export interface Triage {
  queue: 'billing' | 'technical' | 'onboarding' | 'feedback';
  priority: 1 | 2 | 3;
  summary: string;
}

// Called by the email router for every message to support@. Uses the HTTP API directly so the
// triage path keeps working even if the SDK bundle fails to load.
export async function triageEmail(email: InboundEmail, apiKey: string): Promise<Triage> {
  const payload = {
    model: 'claude-haiku-4-5',
    max_tokens: 300,
    system: TRIAGE_SYSTEM,
    messages: [{ role: 'user', content: `Subject: ${email.subject}\nFrom: ${email.from}\n\n${email.body}` }],
  };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Triage request failed with ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as { content: Array<{ type: string; text?: string }> };
  const text = data.content.find((block) => block.type === 'text')?.text ?? '{}';
  return JSON.parse(text) as Triage;
}
