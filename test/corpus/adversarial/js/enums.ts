// Case: enums
// Tests: TypeScript enums as prompt text: a string enum read with dot and bracket access, a const
// enum, a member built from another member of its enum (Base, written without the enum name), a
// numeric member inside a template, and an enum declared in two parts (declaration merging: the
// second part adds Billing).
// Expected: an enum member with a constant initializer is fixed text: Format.Strict is "Use plain
// text. No Markdown." (TypeScript folds it). Persona['Billing'] comes from the second declaration.
// ${Level.High} and ${question} are placeholders. Nothing is called.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

enum Persona {
  Support = 'You are a support agent.',
  Sales = 'You are a sales agent.',
}

const enum Style {
  Short = 'Answer in one sentence.',
}

enum Format {
  Base = 'Use plain text.',
  Strict = Base + ' No Markdown.',
}

enum Level {
  Low = 1,
  High = 3,
}

enum Persona {
  Billing = 'You are a billing agent.',
}

export async function enumPrompts(question: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: Persona.Support + ' ' + Style.Short + ' ' + Format.Strict,
    messages: [
      { role: 'user', content: `Priority ${Level.High}: ${question}` },
      { role: 'assistant', content: Persona['Billing'] },
    ],
  });
}
