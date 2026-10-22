// Case: dedent_tags
// Tests: three dedent tag libraries on multi-line templates: dedent (default import), ts-dedent
// (named import with an alias) and outdent (default import).
// Expected (computed with each library's algorithm): all three remove the common indentation and
// the first and last line breaks: dedent trims the whole result, ts-dedent removes the leading
// newline and the trailing newline + indent, outdent removes the first line's indent from every
// line plus the leading and trailing newline. The blank line inside SYSTEM stays.
import Anthropic from '@anthropic-ai/sdk';
import dedent from 'dedent';
import outdent from 'outdent';
import { dedent as tsDedent } from 'ts-dedent';

const client = new Anthropic();

const SYSTEM = dedent`
  You are a code tutor.

  Explain one concept at a time.
`;

const STYLE = tsDedent`
    Use short sentences.
    Give one example.
`;

const CLOSING = outdent`
  End with a question.
`;

export async function codeTutor(topic: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 800,
    system: SYSTEM + '\n' + STYLE,
    messages: [{ role: 'user', content: 'Topic: ' + topic + '. ' + CLOSING }],
  });
}
