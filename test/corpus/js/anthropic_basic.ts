// Case: anthropic_basic
// Tests: the plainest Anthropic call in TypeScript: a literal system string and one user message
// inside the options object.
// Expected: the options object's properties are the slots (system, messages[0].content). System
// comes first (SPEC 2). Both are literals, so the status is complete.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

export async function resetPasswordHelp() {
  const message = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    system: 'You are a friendly support agent for Acme Cloud.',
    messages: [{ role: 'user', content: 'How do I reset my password?' }],
  });
  return message.content;
}
