// Project: objects_exported (src/bot.ts)
// Tests: members of objects exported from another module: a computed key held in a local constant
// (PROMPTS[TRIAGE_KEY]) and in another imported object (PROMPTS[KEYS.triage]), a nested member
// through a namespace import (P.PROMPTS.reply.system), an object wrapped in Object.freeze, members
// that come from a spread, and a member another module (src/setup.ts) reassigns.
// Expected: SPEC 5 (object members, imports): Object.freeze returns the same object, so its
// members are the literals; both computed keys are the literal 'triage'. TONES.warm is changed in
// src/setup.ts, so it is dynamic; TONES.formal is not changed and stays text. "ticket" is a
// placeholder; nothing calls triageTicket.
import Anthropic from '@anthropic-ai/sdk';
import { PROMPTS, KEYS, TONES, EXTENDED } from './prompts';
import * as P from './prompts';

const client = new Anthropic();
const TRIAGE_KEY = 'triage';

export async function triageTicket(ticket: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: PROMPTS[TRIAGE_KEY] + ' ' + P.PROMPTS.reply.system + ' ' + PROMPTS[KEYS.triage],
    messages: [{ role: 'user', content: EXTENDED.header + ' ' + ticket + ' ' + EXTENDED.footer + ' ' + TONES.warm + ' ' + TONES.formal }],
  });
}
