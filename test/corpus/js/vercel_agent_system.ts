// Case: vercel_agent_system
// Tests: the Vercel AI SDK agent class Experimental_Agent with a "system" property.
// Expected: SPEC 3 reads system / instructions on Agent / Experimental_Agent; here the system part
// is a literal. The empty tools object is not prompt text.
import { openai } from '@ai-sdk/openai';
import { Experimental_Agent } from 'ai';

export const supportAgent = new Experimental_Agent({
  model: openai('gpt-5'),
  system: 'You are a support agent. Use the tools when needed.',
  tools: {},
});
