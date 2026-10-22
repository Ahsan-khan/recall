// Case: dedent_interpolation
// Tests: dedent-style tags with ${} values: dedent imported under another name (dd), ts-dedent's
// named export renamed (tsDedent), and outdent; values in the middle of a line and at the start of
// a deeper-indented line. No version is declared, so the newest releases apply (corpus convention
// 16).
// Expected: computed with the published packages (dedent 1.7.x, ts-dedent 2.2.0, outdent 0.8.0) on
// one-line values: the common indent comes from the template's own text, the first newline and the
// last newline with its indent are removed, and the deeper indent stays. Every ${} is a placeholder.
// No function is called in the file.
import dd from 'dedent';
import { dedent as tsDedent } from 'ts-dedent';
import { outdent } from 'outdent';
import OpenAI from 'openai';

const client = new OpenAI();

export async function explainTopicDedent(topic: string, level: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      {
        role: 'system',
        content: dd`
          You explain ${topic} to beginners.
            Use one example.
          Level: ${level}
        `,
      },
      {
        role: 'user',
        content: tsDedent`
          Question about ${topic}:
            ${level} level, please.
        `,
      },
      {
        role: 'assistant',
        content: outdent`
          Sure, ${topic} it is.
            Step one.
        `,
      },
    ],
  });
}
