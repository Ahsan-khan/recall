// Case: gemini_genai
// Tests: @google/genai models.generateContent and generateContentStream with config.systemInstruction,
// and chats.create.
// Expected: config.systemInstruction is the system part and comes first; a string "contents" is
// one user part (corpus convention). chats.create has only the system part.
import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({});

export async function rainbow() {
  return ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: 'Explain how a rainbow forms.',
    config: { systemInstruction: 'You are a science teacher for ten-year-olds.', temperature: 0.3 },
  });
}

export async function limerick() {
  const stream = await ai.models.generateContentStream({
    model: 'gemini-2.5-flash',
    contents: 'Write a limerick about a cat.',
    config: { systemInstruction: 'Keep it clean.' },
  });
  return stream;
}

export const travelChat = ai.chats.create({
  model: 'gemini-2.5-flash',
  config: { systemInstruction: 'You are a travel agent.' },
});
