// Case: unresolved_prompt
// Tests: a recognised AI call whose prompt cannot be read at all.
// Expected: the call is still listed (SPEC 0). The system part is dynamic, and the messages value
// is not an array literal, so it is one dynamic part (corpus convention: role "*", slot
// "messages"). No readable text at all: unresolved.
import Anthropic from '@anthropic-ai/sdk';
import { getSystemPrompt, loadHistory } from './store-not-in-corpus';

const client = new Anthropic();

export async function continueSavedChat(userId: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 1000,
    system: getSystemPrompt(),
    messages: loadHistory(userId),
  });
}
