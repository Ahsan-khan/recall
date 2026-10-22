import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config';

/** The API's one Anthropic client. The SDK retries rate limits and overloaded errors with backoff. */
export const anthropic = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, maxRetries: 3, timeout: 120_000 });

/** Which Claude model each kind of work uses: research needs depth, editor assists need speed. */
export const MODELS = {
  research: 'claude-sonnet-4-5',
  steps: 'claude-sonnet-4-5',
  fast: 'claude-haiku-4-5',
} as const;
