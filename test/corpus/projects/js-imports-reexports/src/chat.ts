// Project: js-imports-reexports (src/chat.ts)
// Tests: imports through a barrel ('./prompts' resolves to ./prompts/index.ts): a name that comes
// from "export *", a default re-exported as LANGUAGE_RULE, a renamed re-export (GREETING as HELLO),
// and a direct default import from './prompts/system'.
// Expected: every name resolves to its defining literal (SPEC 5, imports). "question" is a
// placeholder; chat() is never called in the project.
import OpenAI from 'openai';
import { HELLO, LANGUAGE_RULE, SYSTEM_PROMPT } from './prompts';
import languageRuleAgain from './prompts/system';

const client = new OpenAI();

export async function chat(question: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT + ' ' + LANGUAGE_RULE },
      { role: 'user', content: HELLO + ' ' + question },
      { role: 'assistant', content: languageRuleAgain },
    ],
  });
}
