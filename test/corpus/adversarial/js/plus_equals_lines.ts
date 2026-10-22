// Case: plus_equals_lines
// Tests: prompts built with += across lines: literals, a name, and a template with a parameter in
// straight-line code; a module-level let built with += at the top level; a += after the call
// (it must not count); a += hidden in a closure that runs before the call; a += in a loop.
// Expected: SPEC 5: straight-line += in the same block before the call is followed; text added
// after the call was not sent. A name changed by a closure or in a loop is dynamic (the closure
// one would otherwise show "Explain {{topic}}" while the app sends "Explain kindly ...").
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

let HOUSE_RULES = 'Rules:';
HOUSE_RULES += ' be polite;';
HOUSE_RULES += ' be brief.';

export async function plusEqualsStraight(customer: string) {
  let system = 'You are a support agent.';
  system += ' ' + HOUSE_RULES;
  system += `
Customer: ${customer}`;
  const reply = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system,
    messages: [{ role: 'user', content: 'Hello' }],
  });
  system += ' (sent)';
  return { reply, system };
}

export async function plusEqualsClosure(topic: string) {
  let prompt = 'Explain ';
  const addTone = () => {
    prompt += 'kindly ';
  };
  addTone();
  prompt += topic;
  return client.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 300, messages: [{ role: 'user', content: prompt }] });
}

export async function plusEqualsLoop(points: string[]) {
  let prompt = 'Summarise:';
  for (const p of points) {
    prompt += '\n- ' + p;
  }
  return client.messages.create({ model: 'claude-sonnet-4-5', max_tokens: 300, messages: [{ role: 'user', content: prompt }] });
}
