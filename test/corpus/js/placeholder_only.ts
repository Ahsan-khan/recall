// Case: placeholder_only
// Tests: a call whose only prompt piece is a function parameter, in a function never called.
// Expected: the parameter is a placeholder and the call site is kept. Corpus convention for SPEC 2:
// "complete" means no dynamic segment, so a prompt made only of placeholders is complete.
import { openai } from '@ai-sdk/openai';
import { generateText } from 'ai';

export async function forwardQuestion(question: string) {
  return generateText({ model: openai('gpt-4o-mini'), prompt: question });
}
