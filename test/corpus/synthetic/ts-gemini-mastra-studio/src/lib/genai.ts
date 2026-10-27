import { GoogleGenAI } from '@google/genai';
import { config } from '../config';

/** One shared Gemini client for the whole server. */
export const ai = new GoogleGenAI({ apiKey: config.geminiApiKey });
