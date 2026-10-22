// Project: tsconfig_paths (src/app/review.ts)
// Tests: tsconfig "paths" defined in an extended config with no baseUrl (relative to that config's
// folder), a wildcard alias with two targets (the first that exists wins, per module), and an exact
// alias.
// Expected: '@prompts/review' is src/prompts/review.ts (no src/generated/review.ts);
// '@prompts/summary' is src/generated/summary.ts (the first target exists); '~lib' is
// src/lib/index.ts. "diff" is a placeholder; reviewPullRequest is never called.
import Anthropic from '@anthropic-ai/sdk';
import { REVIEW_SYSTEM } from '@prompts/review';
import { SUMMARY_PROMPT } from '@prompts/summary';
import { STYLE } from '~lib';

const client = new Anthropic();

export async function reviewPullRequest(diff: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 800,
    system: REVIEW_SYSTEM + ' ' + STYLE,
    messages: [{ role: 'user', content: SUMMARY_PROMPT + '\n' + diff }],
  });
}
