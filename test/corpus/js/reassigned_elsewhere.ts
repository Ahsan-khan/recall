// Case: reassigned_elsewhere
// Tests: a module-level let that another function reassigns, and a member of a const object that is
// reassigned after the object literal.
// Expected: SPEC 5: a binding or member assigned in more than one place is dynamic, even when the
// other assignment is in another function, so the scanner never shows a text the program may have
// replaced. The expr is the name or member as written. The literal pieces stay text and "question"
// is a placeholder: partial.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

let persona = 'You are a cheerful assistant.';

const PROMPTS: Record<string, string> = { closing: 'End with a smile.' };
PROMPTS.closing = 'End politely.';

export function setPersona(text: string) {
  persona = text;
}

export async function chatWithPersona(question: string) {
  return client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 200,
    system: persona,
    messages: [{ role: 'user', content: 'Question: ' + question + ' ' + PROMPTS.closing }],
  });
}
