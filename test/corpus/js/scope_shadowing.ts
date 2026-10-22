// Case: scope_shadowing
// Tests: JS scoping: a parameter and a const inside a function that shadow a module const of the
// same name, and a module const declared after the function that uses it.
// Expected: SPEC 5 resolves a name to its binding. Inside answerWithSystem, SYSTEM is the parameter
// (a placeholder); inside answerLocally it is the inner const; inside answerLate, LATE_NOTE is the
// module const (the function runs after the module has loaded, so its place in the file does not
// matter). No function is called in the project.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const SYSTEM = 'You are the default assistant.';

export async function answerWithSystem(SYSTEM: string, question: string) {
  return client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 200,
    system: SYSTEM,
    messages: [{ role: 'user', content: question }],
  });
}

export async function answerLocally(question: string) {
  const SYSTEM = 'You are the local assistant.';
  return client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 200,
    system: SYSTEM,
    messages: [{ role: 'user', content: question }],
  });
}

export async function answerLate(question: string) {
  return client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 200,
    system: LATE_NOTE,
    messages: [{ role: 'user', content: question }],
  });
}

const LATE_NOTE = 'You are the late assistant.';
