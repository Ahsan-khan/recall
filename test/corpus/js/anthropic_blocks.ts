// Case: anthropic_blocks
// Tests: the text-or-blocks shape in JS: system as an array of text blocks (one with
// cache_control) and user content holding an image block and a text block.
// Expected: corpus convention (as in the Python case): the blocks are segments of one part, text
// blocks are text, and the image block is a placeholder whose expr is the block's source text.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

export async function explainClauseJs(imageData: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1024,
    system: [
      { type: 'text', text: 'You are a contract reviewer.' },
      { type: 'text', text: ' Flag risky clauses.', cache_control: { type: 'ephemeral' } },
    ],
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageData } },
          { type: 'text', text: 'What does this clause mean?' },
        ],
      },
    ],
  });
}
