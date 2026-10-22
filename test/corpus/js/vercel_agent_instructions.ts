// Case: vercel_agent_instructions
// Tests: the Vercel AI SDK agent class imported under an alias (Experimental_Agent as Agent) with
// an "instructions" property.
// Expected: the alias is resolved through the import from 'ai', so this Agent is the Vercel one
// (not Mastra or OpenAI Agents); its instructions literal is one part.
import { anthropic } from '@ai-sdk/anthropic';
import { Experimental_Agent as Agent } from 'ai';

export const researchAgent = new Agent({
  model: anthropic('claude-sonnet-4-5'),
  instructions: 'You research topics and cite sources.',
});
