// One request to a few providers with fixed sample text, to check keys and models after a deploy.
import { classifyMessage } from '../src/providers/groq.mjs';
import { translateLocally } from '../src/providers/ollama.mjs';

const checks = [
  ['groq', () => classifyMessage('I was charged twice for my March invoice and the second charge is still pending.')],
  ['ollama', () => translateLocally('Your replacement thermostat ships tomorrow. An agent will email the tracking number.', 'German')],
];

let failed = 0;
for (const [name, run] of checks) {
  try {
    const out = await run();
    console.log(`ok   ${name}: ${String(out).slice(0, 60)}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${error.message}`);
  }
}
process.exit(failed ? 1 : 0);
