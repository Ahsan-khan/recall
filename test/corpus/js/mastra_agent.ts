// Case: mastra_agent
// Tests: Mastra new Agent({ name, instructions, model }).
// Expected: SPEC 3 (Mastra): the instructions literal is one part; name and model are not prompts.
import { openai } from '@ai-sdk/openai';
import { Agent } from '@mastra/core/agent';

export const triageAgent = new Agent({
  name: 'triage',
  instructions: 'You route support tickets to the right team.',
  model: openai('gpt-4o-mini'),
});
