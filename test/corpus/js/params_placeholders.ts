// Case: params_placeholders
// Tests: function parameters reaching prompt slots: destructured parameters of a function
// declaration, and the parameter of an arrow function assigned to a const.
// Expected: SPEC 5: each parameter is a placeholder named as written (persona, question, topic).
// Neither function is called in the project, so both call sites are kept.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

export async function askWithPersona({ question, persona }: { question: string; persona: string }) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: 'Persona: ' + persona,
    messages: [{ role: 'user', content: question }],
  });
}

export const askAboutTopic = async (topic: string) =>
  client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: 'Topic: ' + topic }],
  });
