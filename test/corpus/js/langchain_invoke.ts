// Case: langchain_invoke
// Tests: a chat model's .invoke() with a string and with [role, text] pairs, where the receivers are
// built with new ChatOpenAI / new ChatAnthropic in the same file; plus .invoke() on a plain object.
// Expected: SPEC 3 matches .invoke only on receivers built from the chat model classes in the same
// file, so pipeline.invoke(...) is not a call. A string is one user part (slot arg0).
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatOpenAI } from '@langchain/openai';

const model = new ChatOpenAI({ model: 'gpt-4o-mini', temperature: 0 });
const claude = new ChatAnthropic({ model: 'claude-sonnet-4-5' });
const pipeline = { invoke: (input: string) => input };

export async function boilingPoint() {
  return model.invoke('What is the boiling point of water at sea level?');
}

export async function pirateAnswer() {
  return claude.invoke([
    ['system', 'You are a pirate. Answer like one.'],
    ['human', 'Where is the treasure?'],
  ]);
}

export function notAModel() {
  return pipeline.invoke('Summarise the quarterly report.');
}
