// Case: anthropic_stream
// Tests: messages.stream in an ES module (.mjs), with an assistant prefill and the system
// property written after messages.
// Expected: .stream has the same slots as .create (SPEC 3). Parts follow the order the model
// receives them: system first, then the messages in order.
import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic();

export function narrateColours() {
  const stream = anthropic.messages.stream({
    model: 'claude-haiku-4-5',
    max_tokens: 50,
    messages: [
      { role: 'user', content: 'Name three primary colours.' },
      { role: 'assistant', content: 'Red, blue and' },
    ],
    system: "Answer in one short line.",
  });
  stream.on('text', (text) => process.stdout.write(text));
  return stream.finalMessage();
}
