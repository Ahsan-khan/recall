// Case: unknown_tag
// Tests: a template literal with a tag function that is not a known dedent library (imported from a
// package the scanner knows nothing about).
// Expected: SPEC 5: an unknown tag function can change the text in any way, so the tagged template
// is dynamic, with the whole tagged template as expr. The literal user message stays text: partial.
import Anthropic from '@anthropic-ai/sdk';
import { markdown } from 'tiny-markdown-tag';

const client = new Anthropic();

export async function cachingExplainer() {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: markdown`You **always** answer in Markdown.`,
    messages: [{ role: 'user', content: 'Explain HTTP caching.' }],
  });
}
