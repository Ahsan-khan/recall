// Case: dedent_lookalikes
// Tests: tags that are named like dedent libraries but are not them: a local function called
// dedent (it upper-cases the text), and stripIndent imported from a project file that is not in
// the corpus (not from common-tags).
// Expected: SPEC 5: an unknown tag function is dynamic. The name alone must not make the scanner
// apply the dedent or common-tags algorithm: at runtime the local dedent sends
// "\n      YOU ARE TERSE.\n    ", not "You are terse.". The plain user text stays text.
import Anthropic from '@anthropic-ai/sdk';
import { stripIndent } from './text-utils-not-in-corpus';

const client = new Anthropic();

function dedent(strings: TemplateStringsArray, ...values: unknown[]) {
  return strings.join('').toUpperCase() + values.length;
}

export async function lookalikeTags() {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 200,
    system: dedent`
      You are terse.
    `,
    messages: [
      { role: 'user', content: stripIndent`
        Say hi.
      ` },
      { role: 'assistant', content: 'Hi.' },
    ],
  });
}
