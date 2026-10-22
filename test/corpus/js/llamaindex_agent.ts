// Case: llamaindex_agent
// Tests: LlamaIndex.TS agent({ llm, tools, systemPrompt }) from @llamaindex/workflow.
// Expected: SPEC 3 (LlamaIndex): the systemPrompt property on an agent is one system part.
import { openai } from '@llamaindex/openai';
import { agent } from '@llamaindex/workflow';

export const mathAgent = agent({
  llm: openai({ model: 'gpt-4o-mini' }),
  tools: [],
  systemPrompt: 'You are a math agent. Show each step.',
});
