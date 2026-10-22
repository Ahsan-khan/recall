// Case: vercel_generate_object
// Tests: generateObject({ schema, system, prompt }) with a "+" concatenation, and streamObject.
// Expected: system first, then the prompt (a user part). streamObject is the stream variant of
// generateObject (same API id, corpus convention). The zod schema is not prompt text.
import { anthropic } from '@ai-sdk/anthropic';
import { generateObject, streamObject } from 'ai';
import { z } from 'zod';

const Recipe = z.object({ name: z.string(), steps: z.array(z.string()) });

export async function makeRecipe(dish: string) {
  const { object } = await generateObject({
    model: anthropic('claude-sonnet-4-5'),
    schema: Recipe,
    system: 'You are a chef.',
    prompt: 'Give me a recipe for ' + dish + '.',
  });
  return object;
}

export function streamPancakeRecipe() {
  return streamObject({
    model: anthropic('claude-sonnet-4-5'),
    schema: Recipe,
    prompt: 'Give me a recipe for pancakes.',
  });
}
