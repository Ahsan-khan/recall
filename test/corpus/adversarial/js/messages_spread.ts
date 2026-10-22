// Case: messages_spread
// Tests: a messages array that spreads a constant few-shot list, with roles written "as const" and
// one role held in a constant; and a constant messages list passed by name whose items use
// Anthropic text blocks.
// Expected: SPEC 5 message lists: one part per item in order, the spread items first (slots by
// final position); the role constant is "user". Text blocks of one message are segments of one
// part. "word" is a placeholder; nothing is called.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const ROLE_USER = 'user';
const FEW_SHOT = [
  { role: 'user' as const, content: 'Translate: cat' },
  { role: 'assistant' as const, content: 'chat' },
];
const GREETING_TURNS: Anthropic.MessageParam[] = [
  { role: 'user', content: [{ type: 'text', text: 'Bonjour' }, { type: 'text', text: ' !' }] },
];

export async function fewShotSpread(word: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 50,
    system: 'Translate English to French. Reply with one word.',
    messages: [...FEW_SHOT, { role: ROLE_USER, content: `Translate: ${word}` }],
  });
}

export async function greetingTurns() {
  return client.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 50, messages: GREETING_TURNS });
}
