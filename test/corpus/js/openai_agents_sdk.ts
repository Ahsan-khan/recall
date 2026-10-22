// Case: openai_agents_sdk
// Tests: the OpenAI Agents SDK for JS: new Agent({ instructions }) with a literal, and with an
// arrow function as instructions.
// Expected: the literal is text. A function as instructions builds the prompt at runtime, so that
// part is dynamic (expr: the arrow function's source text) and that call is unresolved. (No
// run(agent, input) here: running an agent also sends text, outside SPEC 3's required list.)
import { Agent } from '@openai/agents';

export const writer = new Agent({
  name: 'Writer',
  instructions: 'Write a friendly reply to the customer.',
});

export const personal = new Agent({
  name: 'Personal',
  instructions: (runContext) => `Help ${runContext.context.userName}.`,
});
