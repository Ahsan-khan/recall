// Project: js-dedent-imports (src/tutor.ts)
// Tests: a call whose system and user texts come from the dedent-tag constants of ./prompts.
// Expected: the system part is TUTOR_SYSTEM, a blank line, TUTOR_STYLE, a newline and TUTOR_RULES;
// the user part is TUTOR_TASK, a space and the "problem" placeholder (tutor() is never called).
import Anthropic from '@anthropic-ai/sdk';
import { TUTOR_RULES, TUTOR_STYLE, TUTOR_SYSTEM, TUTOR_TASK } from './prompts';

const client = new Anthropic();

export async function tutor(problem: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 800,
    system: TUTOR_SYSTEM + '\n\n' + TUTOR_STYLE + '\n' + TUTOR_RULES,
    messages: [{ role: 'user', content: TUTOR_TASK + ' ' + problem }],
  });
}
