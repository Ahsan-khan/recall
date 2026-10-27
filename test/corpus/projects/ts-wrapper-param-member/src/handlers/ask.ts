// Project: ts-wrapper-param-member
// Tests: a wrapper whose prompt reads a property of a parameter (env.PRODUCT), called from a
// function in another file that passes its own parameter of the same name. The callee file is
// longer than the caller, so positions from one file must never be read in the other.
// Expected: one wrapper call site at the caller, with {{env.PRODUCT}} as the placeholder and the
// literal question as the user message. The callee's own site is dropped (its only caller is read).
import Anthropic from '@anthropic-ai/sdk';

export async function handleAsk(env: { PRODUCT: string }, question: string) {
  const client = new Anthropic();
  return client.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 400,
    system: `You answer questions about ${env.PRODUCT}. Keep answers under three sentences.`,
    messages: [{ role: 'user', content: question }],
  });
}
