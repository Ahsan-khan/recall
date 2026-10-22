// Project: barrel_reexports (src/chat.ts)
// Tests: names through a barrel (src/prompts/index.ts): export * (with a local export of the same
// name in the barrel, which wins), export * as namespace, a default re-exported under a name, a
// renamed re-export that goes two barrels deeper and ends at a .ts file imported as './legal.js',
// and a namespace import of the barrel.
// Expected: SPEC 5 (imports, re-exports): OVERRIDE is the barrel's own 'Barrel wins.' (ES modules:
// a local export hides a star export of the same name), every other name is its defining literal.
// "question" is a placeholder; barrelChat is never called.
import OpenAI from 'openai';
import { SYSTEM, OVERRIDE, RULES, tones, LEGAL_TEXT } from './prompts';
import * as All from './prompts/index';

const client = new OpenAI();

export async function barrelChat(question: string) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: [SYSTEM, OVERRIDE, RULES, tones.FRIENDLY, All.tones.FORMAL, LEGAL_TEXT].join(' ') },
      { role: 'user', content: question },
    ],
  });
}
