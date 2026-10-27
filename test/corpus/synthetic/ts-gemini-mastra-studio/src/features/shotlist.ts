import { ai } from '../lib/genai';
import { describeConditions } from '../lib/media';
import { config } from '../config';
import { SHOTLIST_SYSTEM, SHOT_REVIEW_SYSTEM, CALL_SHEET_TIP_SYSTEM } from '../prompts';
import type { Shot } from '../db';

export interface Brief {
  title: string;
  lengthSeconds: number;
  audience: string;
  body: string;
}

/** Turns a brief into a shot list. The model answers in JSON; anything else is an error. */
export async function generateShotList(brief: Brief): Promise<Shot[]> {
  const response = await ai.models.generateContent({
    model: config.textModel,
    contents: `Project: ${brief.title}
Length: ${brief.lengthSeconds} seconds
Audience: ${brief.audience}

Brief:
${brief.body}`,
    config: {
      systemInstruction: SHOTLIST_SYSTEM,
      responseMimeType: 'application/json',
      temperature: 0.4,
    },
  });
  const shots = JSON.parse(response.text ?? '[]') as Shot[];
  return shots.slice(0, config.maxShots);
}

/** A second opinion on a finished list, written for the director. */
export async function reviewShotList(listText: string): Promise<string> {
  const response = await ai.models.generateContent({
    model: config.reviewModel,
    contents: [
      {
        role: 'user',
        parts: [
          { text: 'Here is the shot list for tomorrow. Review it before we lock it, and keep the review under two hundred words.' },
          { text: listText },
        ],
      },
    ],
    config: { systemInstruction: SHOT_REVIEW_SYSTEM },
  });
  return response.text ?? '';
}

/** The daily safety line for the call sheet, streamed so the page can show it as it arrives. */
export async function* callSheetTip(): AsyncGenerator<string> {
  const conditions = await describeConditions();
  const stream = await ai.models.generateContentStream({
    model: config.textModel,
    contents: 'Write today\'s reminder for a crew filming outdoors. Conditions on set: ' + conditions,
    config: { systemInstruction: CALL_SHEET_TIP_SYSTEM, maxOutputTokens: 60 },
  });
  for await (const chunk of stream) {
    if (chunk.text) yield chunk.text;
  }
}
