import type Anthropic from '@anthropic-ai/sdk';

/**
 * The text of a Claude reply: its text blocks, joined.
 * @param message a response from messages.create
 * @returns the reply text, or '' when the reply has no text block
 */
export function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('');
}
