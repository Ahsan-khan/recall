// Case: optional_chaining
// Tests: AI calls written with optional chaining and TypeScript assertions:
// client?.chat?.completions.create, client!.messages.create, this.client?.responses?.create, a
// string-keyed element access (completions['create']), an optional call (create?.(...)), and a
// prompt read with ?. from a constant object.
// Expected: SPEC 3 method chains ignore ?. and !, so all five are call sites. PROMPTS?.triage?.system
// is the literal. Parameters are placeholders; nothing is called.
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';

const openaiClient: OpenAI | undefined = new OpenAI();
const anthropicClient: Anthropic | null = new Anthropic();
const PROMPTS = { triage: { system: 'Sort tickets by urgency.' } } as const;

export async function triageOptional(ticket: string) {
  return openaiClient?.chat?.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: PROMPTS?.triage?.system },
      { role: 'user', content: ticket },
    ],
  });
}

export async function summarizeNonNull(doc: string) {
  return anthropicClient!.messages.create({ model: 'claude-haiku-4-5', max_tokens: 200, system: 'Summarise in one line.', messages: [{ role: 'user', content: doc }] });
}

export class PlainRewriter {
  client?: OpenAI = new OpenAI();

  async rewritePlainly(text: string) {
    return this.client?.responses?.create({ model: 'gpt-5', instructions: 'Rewrite plainly.', input: text });
  }
}

export async function bracketCall(text: string) {
  return openaiClient!.chat.completions['create']({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Fix: ' + text }] });
}

export async function optionalCall(text: string) {
  return anthropicClient?.messages.create?.({ model: 'claude-haiku-4-5', max_tokens: 100, messages: [{ role: 'user', content: 'Shorten: ' + text }] });
}
