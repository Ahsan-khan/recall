// Project: js-text-files (src/review.ts)
// Tests: a prompt file read with fs.readFileSync(path.join(__dirname, '..', 'prompts', 'reviewer.md'),
// 'utf8'), concatenated with a shared constant.
// Expected: SPEC 5: the path resolves (through '..') to prompts/reviewer.md, an existing project
// file, so it is one text segment holding the whole file, final newline included.
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { HOUSE_STYLE } from './constants';

const REVIEWER = fs.readFileSync(path.join(__dirname, '..', 'prompts', 'reviewer.md'), 'utf8');

const client = new Anthropic();

export async function reviewDiff(diff: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 2000,
    system: REVIEWER + HOUSE_STYLE,
    messages: [{ role: 'user', content: diff }],
  });
}
