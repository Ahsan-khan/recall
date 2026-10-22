// Case: gemini_legacy
// Tests: the legacy @google/generative-ai package: genAI.getGenerativeModel({ systemInstruction })
// and model.generateContent('...').
// Expected: SPEC 3 lists the legacy Gemini SDK (both languages). getGenerativeModel holds the system
// part; generateContent holds the user text (positional argument 0, role "user").
import { GoogleGenerativeAI } from '@google/generative-ai';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? '');
const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash', systemInstruction: 'You are a cat. Your name is Neko.' });

export async function greetTheCat() {
  const result = await model.generateContent('Good morning! How are you?');
  return result.response.text();
}
