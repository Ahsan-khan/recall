// Case: destructuring
// Tests: prompt names bound by destructuring at the top level: renamed object keys, a default
// value for a key that is missing (used) and for one that exists (not used), array holes and an
// array default for a missing index, and a nested pattern.
// Expected: JS destructuring rules: a default applies only when the value is undefined, so
// "missing" is "Use metric units." and "withDefault" is the existing system text; FIRST_RULE is
// the first item and THIRD_RULE its default. "diet" is a placeholder; nothing is called.
import OpenAI from 'openai';

const client = new OpenAI();
const PROMPTS = { system: 'You are a recipe assistant.', user: 'Suggest a dinner.' };
const { system: SYSTEM_TEXT, user } = PROMPTS;
const { missing = 'Use metric units.', system: withDefault = 'Unused default.' } = PROMPTS as { missing?: string; system: string };
const [FIRST_RULE, , THIRD_RULE = 'Third default.'] = ['Be brief.', 'Skipped.'];
const { nested: { tone } } = { nested: { tone: 'Be cheerful.' } };

export async function destructuredPrompts(diet: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: [SYSTEM_TEXT, FIRST_RULE, THIRD_RULE, missing, withDefault, tone].join(' ') },
      { role: 'user', content: user + ' Diet: ' + diet },
    ],
  });
}
