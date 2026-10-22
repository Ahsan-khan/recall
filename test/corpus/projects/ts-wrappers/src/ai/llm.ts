// Project: ts-wrappers (src/ai/llm.ts)
// Tests: the innermost wrapper: callLLM(system, prompt) sends both parameters to the Responses API.
// Expected: every call of callLLM is visible and readable, so this call site is not listed itself;
// each outermost caller gets its own call site (see expected.json).
import OpenAI from 'openai';

const openai = new OpenAI();

export async function callLLM(system: string, prompt: string) {
  const res = await openai.responses.create({ model: 'gpt-5', instructions: system, input: prompt });
  return res.output_text;
}
