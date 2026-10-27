import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { google } from '@ai-sdk/google';
import { z } from 'zod';
import { ThumbnailRenderer } from '../lib/media';
import { BRAND_RULES } from '../prompts';

const renderer = new ThumbnailRenderer({ width: 1280, height: 720 });

export const thumbnailTool = createTool({
  id: 'render-thumbnail',
  description: 'Renders a three-frame thumbnail for a clip and returns the file path.',
  inputSchema: z.object({ clipId: z.string(), frames: z.array(z.number()).length(3) }),
  execute: async ({ context }) => {
    const file = await renderer.generate(context.clipId, context.frames);
    return { file };
  },
});

export const locationScout = new Agent({
  name: 'location-scout',
  description: 'Suggests filming locations for a scene and what each one needs.',
  instructions: `You are a location scout for a small video production company.
Given a scene and a city, suggest places where the crew could film it this month.

For each place give the name, why it fits the scene, the best time of day for light, and whether it usually needs a permit.
Prefer public places and businesses that are used to small crews. Never suggest private homes.
If the scene needs something rare, such as snow or an empty stadium, say plainly that it may not be possible.`,
  model: google('gemini-2.5-flash'),
});

const CAPTION_RULES = [
  'You write the caption that goes under a short video clip on social media.',
  'One or two sentences, under 180 characters, that make someone want to watch with the sound on.',
  'Use only what the transcript and the title give you.',
].join('\n');

export const captionWriter = new Agent({
  name: 'caption-writer',
  instructions: CAPTION_RULES + '\n\n' + BRAND_RULES,
  model: google('gemini-2.5-flash'),
  tools: { thumbnailTool },
});

/** Drafts a caption for a clip. An editor always reviews it before it is posted. */
export async function draftCaption(clipTitle: string, transcript: string): Promise<string> {
  const result = await captionWriter.generate(`Clip title: ${clipTitle}

Transcript:
${transcript}

Write the caption now. Reply with the caption only.`);
  return result.text.trim();
}
