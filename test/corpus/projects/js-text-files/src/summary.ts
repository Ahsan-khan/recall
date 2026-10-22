// Project: js-text-files (src/summary.ts)
// Tests: the shared constant used a third time, after a literal, in a streamText call.
// Expected: the system part is the literal followed by HOUSE_STYLE's literal; "notes" is a
// placeholder.
import { anthropic } from '@ai-sdk/anthropic';
import { streamText } from 'ai';
import { HOUSE_STYLE } from './constants';

export function summariseNotes(notes: string) {
  return streamText({
    model: anthropic('claude-haiku-4-5'),
    system: 'Summarise release notes. ' + HOUSE_STYLE,
    prompt: notes,
  });
}
