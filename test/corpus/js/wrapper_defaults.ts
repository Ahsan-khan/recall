// Case: wrapper_defaults
// Tests: a wrapper whose parameters have default values, called with arguments left out, with an
// explicit undefined (which also takes the default), and with every argument; the prompt
// parameter flows through a local const used as a shorthand property.
// Expected: SPEC 5 (wrappers): every call is visible and readable, so each becomes its own call
// site and the wrapper's own call site is dropped. A missing or undefined argument takes the
// parameter's default (DEFAULT_SYSTEM or 'neutral'), which is what JavaScript passes at runtime.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const DEFAULT_SYSTEM = 'You are a helpful assistant.';

async function askWithDefaults(prompt: string, system = DEFAULT_SYSTEM, tone = 'neutral') {
  const content = 'Question: ' + prompt;
  return client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 200,
    system: system + ' Tone: ' + tone + '.',
    messages: [{ role: 'user', content }],
  });
}

export async function astronomyQuiz() {
  await askWithDefaults('Name a planet.');
  await askWithDefaults('Name a moon.', undefined, 'playful');
  await askWithDefaults('Name a star.', 'You are an astronomer.', 'calm');
}
