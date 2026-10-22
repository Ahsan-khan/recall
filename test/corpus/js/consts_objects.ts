// Case: consts_objects
// Tests: names resolved through an object literal (dot access, a quoted key, a nested object),
// a never-reassigned let and var, "as const", "satisfies", and parentheses.
// Expected: SPEC 5 resolves object-literal members with literal keys and never-reassigned
// let/var. "as const", "satisfies" and parentheses do not change the runtime value, so they are
// looked through. "message" is a placeholder.
import OpenAI from 'openai';

const client = new OpenAI();

const PROMPTS = {
  classify: 'Classify the message as question, complaint or praise.',
  'reply-style': 'Reply in a warm, professional tone.',
  nested: { footer: 'Sign as "The Team".' },
} as const;

let greeting = 'Hello!';
var signature = 'Best regards';

const LIMITS = { words: 'Use at most 80 words.' } satisfies Record<string, string>;

export async function respondToMessage(message: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: PROMPTS.classify + ' ' + PROMPTS['reply-style'] + ' ' + LIMITS.words },
      { role: 'user', content: greeting + ' ' + message },
      { role: 'assistant', content: (PROMPTS.nested.footer) + ' ' + signature },
    ],
  });
}
