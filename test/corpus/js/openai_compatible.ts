// Case: openai_compatible
// Tests: OpenAI-compatible clients: new OpenAI({ baseURL }) pointing at Groq, and AzureOpenAI.
// Expected: the method chains match on any receiver (SPEC 3), so both calls are found; the client
// class or baseURL does not change the API.
import OpenAI, { AzureOpenAI } from 'openai';

const groq = new OpenAI({ baseURL: 'https://api.groq.com/openai/v1', apiKey: process.env.GROQ_API_KEY });
const azure = new AzureOpenAI({ apiVersion: '2024-10-21' });

export async function helloFromGroq() {
  return groq.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages: [{ role: 'user', content: 'Say hi from Groq.' }],
  });
}

export async function helloFromAzure() {
  return azure.responses.create({ model: 'gpt-4o', input: 'Say hi from Azure.' });
}
