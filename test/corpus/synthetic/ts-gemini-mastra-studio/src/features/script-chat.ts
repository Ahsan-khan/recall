import { GoogleGenAI } from '@google/genai';
import { config } from '../config';
import { notifier } from '../lib/media';

const genai = new GoogleGenAI({ apiKey: config.geminiApiKey });

const SCRIPT_DOCTOR = `You are a script doctor for short branded videos, from fifteen seconds to three minutes long.
You read a draft script and help the writer make it shorter, clearer and easier to film.

Work scene by scene. A scene earns its place only if it shows the viewer something new.
Prefer cutting to rewriting. When you do rewrite a line, keep the writer's voice and keep it speakable in one breath.
Never invent product claims. If a line makes a claim the brief does not support, say so.`;

export interface Critique {
  questions: string;
  notes: string;
}

/** Runs a two-turn critique of a draft script: the questions first, then the scene-by-scene notes. */
export async function critiqueDraft(draft: string): Promise<Critique> {
  const chat = genai.chats.create({
    model: config.reviewModel,
    config: { systemInstruction: SCRIPT_DOCTOR, temperature: 0.7 },
  });

  const questions = await chat.sendMessage({
    message: 'Before you read the draft, list the three questions you will ask of every scene. One line each.',
  });
  const notes = await chat.sendMessage({
    message: `Here is the draft. Mark each scene KEEP, CUT or FIX, then give one sentence on why.

${draft}`,
  });

  await notifier.sendMessage({ message: 'Script notes are ready for review.' });
  return { questions: questions.text ?? '', notes: notes.text ?? '' };
}
