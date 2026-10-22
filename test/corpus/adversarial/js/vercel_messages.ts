// Case: vercel_messages
// Tests: the Vercel AI SDK with messages arrays: generateText with system + messages (a text part
// and an image part, roles written "as const"), streamText with a constant history spread into the
// messages, and generateObject with type arguments and prompt given as a messages array.
// Expected: SPEC 3 (Vercel: system, prompt, messages): one part per message in order; the spread
// constant's items come first (slots by final position); the image part is a placeholder whose expr
// is its source text; "as const" and the type arguments change nothing. No function is called.
import { generateText, streamText, generateObject } from 'ai';
import { openai } from '@ai-sdk/openai';
import { z } from 'zod';

const HISTORY = [
  { role: 'system' as const, content: 'You are a travel planner.' },
  { role: 'assistant' as const, content: 'Where would you like to go?' },
];

export async function describePhotoVercel(imageUrl: string) {
  return generateText({
    model: openai('gpt-4o'),
    system: 'Describe photos for blind users.',
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'text', text: 'Describe this photo:' },
          { type: 'image', image: imageUrl },
        ],
      },
    ],
  });
}

export function planTripVercel(city: string) {
  return streamText({ model: openai('gpt-4o'), messages: [...HISTORY, { role: 'user', content: `I want to visit ${city}.` }] });
}

export async function extractCityVercel(text: string) {
  return generateObject<{ city: string }>({
    model: openai('gpt-4o'),
    schema: z.object({ city: z.string() }),
    prompt: [
      { role: 'system', content: 'Extract the city.' },
      { role: 'user', content: text },
    ],
  });
}
