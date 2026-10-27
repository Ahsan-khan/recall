// One end-to-end turn against the real agents, run by hand before a release.
import { run } from '@openai/agents';
import { triageAgent } from '../src/agents/index.js';

const result = await run(
  triageAgent,
  'My flight to Lisbon on Friday was cancelled by the airline. Can you move me to the Sunday flight in the same seat class?',
  { context: { sessionId: 'smoke-test' } },
);

console.log(result.finalOutput);
if (!result.finalOutput) process.exitCode = 1;
