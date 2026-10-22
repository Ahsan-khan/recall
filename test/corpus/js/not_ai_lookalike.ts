// Case: not_ai_lookalike
// Tests: a file full of AI-looking words that makes no AI call: role/content objects, systemPrompt
// and instructions properties in a settings object, a local function named generateText (not
// imported from 'ai'), a .invoke() on a plain object, and API calls only inside a comment and a
// string.
// Expected: no catalog API is called, so there are no calls and no issues.
// Example, never run: openai.chat.completions.create({ model: 'gpt-4o', messages })
const settings = {
  systemPrompt: 'Shown in the help panel.',
  instructions: 'Click Save to keep your changes.',
};

const DOCS = 'Call client.messages.create({ system, messages }) to talk to the model.';

export function saveChat(text: string) {
  const record = { role: 'user', content: text };
  return { record, settings, DOCS };
}

function generateText(topic: string) {
  return `Dear customer, here is your text about ${topic}.`;
}

const pipeline = { invoke: (payload: string) => payload };

export const letter = generateText('billing');
export const echoed = pipeline.invoke('Summarise the quarterly report.');
