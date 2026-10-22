// Case: conditional_dynamic
// Tests: a let assigned in both branches of an if (used through a shorthand property "system,"),
// a module-level let that is reassigned, and a ternary used directly as a message content.
// Expected: SPEC 5: conditional or reassigned values are dynamic, never guessed. The expr is the
// name for the two names and the whole ternary for the assistant content. The literal pieces
// around them stay text: partial.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

let mode = 'strict';
mode = 'relaxed';

export async function conciergeAnswer(question: string, premium: boolean) {
  let system: string;
  if (premium) {
    system = 'You are a premium concierge.';
  } else {
    system = 'You are a helpful assistant.';
  }
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 500,
    system,
    messages: [
      { role: 'user', content: 'Mode: ' + mode + '. ' + question },
      { role: 'assistant', content: premium ? 'Certainly.' : 'OK.' },
    ],
  });
}
