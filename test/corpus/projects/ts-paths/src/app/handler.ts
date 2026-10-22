// Project: ts-paths (src/app/handler.ts)
// Tests: imports resolved through tsconfig.json: a wildcard path alias (@prompts/*), an exact alias
// (@shared, pointing at an index.ts), and a baseUrl-relative import ('src/lib/config').
// Expected: all three names resolve to their literals (SPEC 5: tsconfig paths/baseUrl). The em dash
// in SIGNATURE is a multi-byte character. "ticket" is a placeholder; handle() is never called.
import Anthropic from '@anthropic-ai/sdk';
import { SUPPORT_SYSTEM } from '@prompts/support';
import { SIGNATURE } from '@shared';
import { MODEL_NOTE } from 'src/lib/config';

const anthropic = new Anthropic();

export async function handle(ticket: string) {
  return anthropic.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 500,
    system: SUPPORT_SYSTEM + '\n' + MODEL_NOTE,
    messages: [{ role: 'user', content: ticket + '\n\n' + SIGNATURE }],
  });
}
