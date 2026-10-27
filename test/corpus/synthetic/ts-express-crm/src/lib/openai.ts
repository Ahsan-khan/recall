import OpenAI from 'openai';

// The one OpenAI client for the whole API. Services import it from here.
export { zodResponseFormat } from 'openai/helpers/zod';

export const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  organization: process.env.OPENAI_ORG_ID,
  maxRetries: 2,
  timeout: 30_000,
});
