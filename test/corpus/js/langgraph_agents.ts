// Case: langgraph_agents
// Tests: createReactAgent({ llm, tools, prompt }) from LangGraph and createAgent({ model, tools,
// systemPrompt }) from langchain.
// Expected: both strings become the agent's system message: role "system", slots prompt /
// systemPrompt. The ChatOpenAI model is never invoked here, so it adds no call.
import { ChatOpenAI } from '@langchain/openai';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { createAgent } from 'langchain';

const llm = new ChatOpenAI({ model: 'gpt-4o' });

export const weatherReactAgent = createReactAgent({
  llm,
  tools: [],
  prompt: 'You are a weather assistant. Use the tool before answering.',
});

export const weatherAgent = createAgent({
  model: 'openai:gpt-5',
  tools: [],
  systemPrompt: 'You are a helpful weather bot.',
});
