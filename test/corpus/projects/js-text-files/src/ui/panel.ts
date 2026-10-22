// Project: js-text-files (src/ui/panel.ts)
// Tests: a Vite raw import (import intro from '../../prompts/intro.txt?raw') used as prompt text,
// and the shared constant as the system part of a generateText call.
// Expected: SPEC 5: the ?raw import resolves to prompts/intro.txt, so it is one text segment of the
// whole file. "prompt" is a user part (corpus convention); "diff" is a placeholder.
import { openai } from '@ai-sdk/openai';
import { generateText } from 'ai';
import intro from '../../prompts/intro.txt?raw';
import { HOUSE_STYLE } from '../constants';

export async function explainDiff(diff: string) {
  const { text } = await generateText({
    model: openai('gpt-4o'),
    system: HOUSE_STYLE,
    prompt: intro + diff,
  });
  return text;
}
