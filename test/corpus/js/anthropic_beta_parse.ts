// Case: anthropic_beta_parse
// Tests: the beta namespace (client.beta.messages.create with betas) and client.messages.parse.
// Expected: SPEC 3 lists beta.messages.* and .parse as the Anthropic messages API, so both calls
// are found with their literal texts.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

export async function summariseThread() {
  return client.beta.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    betas: ['context-management-2025-06-27'],
    system: 'You summarise long threads.',
    messages: [{ role: 'user', content: 'Summarise the thread above.' }],
  });
}

export async function extractContact() {
  return client.messages.parse({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    messages: [{ role: 'user', content: 'Extract the contact: Jane Doe, jane@example.com' }],
  });
}
