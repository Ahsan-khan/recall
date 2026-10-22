// Case: concat_numbers
// Tests: + with numbers and other non-strings, as JS evaluates it left to right: a number constant,
// '...' + 1 + 2 (concatenation, "12"), 1 + 2 + '...' (addition first, "3"), (1 + 2), null,
// undefined, true, 0.1 + 0.2 in both orders, 1e21, -0, 2 ** 3, a hex literal and a numeric
// separator.
// Expected: the exact runtime text: "List 3 facts. Max 12 lines. 12 3", "3 facts about ...",
// "null", "undefined", "true", "v0.10.2 0.30000000000000004 1e+21 0 8 16 1000" (checked in Node).
// "topic" is a placeholder; nothing is called.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const MAX = 3;

export async function concatCoercion(topic: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 200,
    system: 'List ' + MAX + ' facts.' + ' Max ' + 1 + 2 + ' lines. ' + 1 + 2 + ' ' + (1 + 2),
    messages: [
      { role: 'user', content: 1 + 2 + ' facts about ' + topic + ', ' + null + ', ' + undefined + ', ' + true + '.' },
      { role: 'assistant', content: 'v' + 0.1 + 0.2 + ' ' + (0.1 + 0.2) + ' ' + 1e21 + ' ' + -0 + ' ' + 2 ** 3 + ' ' + 0x10 + ' ' + 1_000 },
    ],
  });
}
