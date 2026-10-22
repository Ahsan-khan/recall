import { anthropic } from '@ai-sdk/anthropic';
import { openai } from '@ai-sdk/openai';
import { generateText, type LanguageModel } from 'ai';

/**
 * The model each job uses. Change models here, not at the call sites.
 * OpenAI's structured outputs handle extraction and photos; Claude writes and plans.
 */
export const models = {
  extraction: openai('gpt-4.1-mini'),
  vision: openai('gpt-4.1-mini'),
  writing: anthropic('claude-sonnet-4-5'),
  planning: anthropic('claude-sonnet-4-5'),
  utility: anthropic('claude-haiku-4-5'),
} satisfies Record<string, LanguageModel>;

/** The features that write text through generateCopy. Each one shows up by name in the usage logs. */
export type CopyFeature = 'convert-units' | 'card-intro' | 'shopping-list';

/** One request for a piece of text. */
export interface CopyRequest {
  feature: CopyFeature;
  system: string;
  prompt: string;
  model?: LanguageModel;
  maxOutputTokens?: number;
}

/**
 * Writes one piece of text for a product feature: a system prompt and a user prompt in, the
 * answer out. Adds our defaults (model, retries, timeout) and logs tokens and time per feature,
 * which is what the cost dashboard reads.
 * @param request the feature, its two prompts, and optional overrides
 * @returns the model's answer, trimmed
 */
export async function generateCopy({
  feature,
  system,
  prompt,
  model = models.writing,
  maxOutputTokens = 600,
}: CopyRequest): Promise<string> {
  const startedAt = performance.now();
  const result = await generateText({
    model,
    system,
    prompt,
    maxOutputTokens,
    temperature: 0.3,
    maxRetries: 2,
    abortSignal: AbortSignal.timeout(45_000),
  });
  console.info(
    JSON.stringify({
      event: 'ai.copy',
      feature,
      model: result.response.modelId,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      ms: Math.round(performance.now() - startedAt),
    }),
  );
  return result.text.trim();
}
