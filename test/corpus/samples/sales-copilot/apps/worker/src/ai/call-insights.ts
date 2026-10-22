import { readFileSync } from 'node:fs';
import { Type } from '@google/genai';
import { z } from 'zod';
import { genai, MODELS } from '../clients';
import type { NextStep } from '../text';

const SUMMARY_ROLE = `
You summarize recorded sales calls for the account executive who ran the call and for their manager.
Work only from the transcript: never add facts, and quote the prospect when their own words capture a need better than a paraphrase.
If something was said ambiguously, mark it "(unclear)" instead of resolving it yourself.
`.trim();

const CALL_SUMMARY_FORMAT = readFileSync(new URL('../../prompts/call-summary.md', import.meta.url), 'utf8');

const CALL_SUMMARY_SYSTEM = SUMMARY_ROLE + '\n\n' + CALL_SUMMARY_FORMAT;

const NEXT_STEPS_SYSTEM = [
  'You extract the next steps that were agreed on a sales call.',
  'A next step is a concrete commitment by a named person or side, such as sending a document, booking a meeting or checking something internally.',
  'Ignore vague intentions ("we should catch up sometime") and anything that was suggested but not agreed.',
  'Copy owners and dates the way they were said. Use null when either is missing, and never infer a date.',
].join(' ');

const NEXT_STEPS_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      action: { type: Type.STRING },
      owner: { type: Type.STRING, nullable: true },
      due: { type: Type.STRING, nullable: true },
      quote: { type: Type.STRING, description: 'The words on the call where this was agreed.' },
    },
    required: ['action', 'owner', 'due', 'quote'],
  },
};

const NextStepList = z.array(
  z.object({ action: z.string(), owner: z.string().nullable(), due: z.string().nullable(), quote: z.string() }),
);

/**
 * Step 1 of the call follow-up: summarizes the call in the team's fixed Markdown format.
 * @param transcript the transcript, as formatTranscript writes it
 * @param callContext who was on the call and what it was, as describeCall writes it
 * @returns the summary, in Markdown
 */
export async function summarizeCall(transcript: string, callContext: string): Promise<string> {
  const response = await genai.models.generateContent({
    model: MODELS.callSummary,
    contents: `${callContext}\n\nTranscript:\n${transcript}`,
    config: {
      systemInstruction: CALL_SUMMARY_SYSTEM,
      temperature: 0.2,
    },
  });
  const summary = response.text?.trim();
  if (!summary) {
    throw new Error('Gemini returned an empty call summary.');
  }
  return summary;
}

/**
 * Step 2 of the call follow-up: lists the next steps both sides agreed on, as structured data.
 * @param transcript the transcript, as formatTranscript writes it
 * @returns the next steps, in the order they came up
 */
export async function extractNextSteps(transcript: string): Promise<NextStep[]> {
  const response = await genai.models.generateContent({
    model: MODELS.nextSteps,
    contents: [
      {
        role: 'user',
        parts: [{ text: `List the next steps agreed on this call.\n\n<transcript>\n${transcript}\n</transcript>` }],
      },
    ],
    config: {
      systemInstruction: NEXT_STEPS_SYSTEM,
      responseMimeType: 'application/json',
      responseSchema: NEXT_STEPS_SCHEMA,
      temperature: 0,
    },
  });
  return NextStepList.parse(JSON.parse(response.text ?? '[]'));
}
