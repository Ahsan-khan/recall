// Case: openai_assistants
// Tests: beta.assistants.create({ instructions }) and beta.assistants.update(id, { instructions }),
// where the options object is the second argument.
// Expected: both calls have one "instructions" part (SPEC 3). For update, the slot is still the
// property name, even though the object is the second argument.
import OpenAI from 'openai';

const client = new OpenAI();

export async function setUpTutor() {
  const assistant = await client.beta.assistants.create({
    name: 'Math Tutor',
    instructions: 'You are a personal math tutor. Show your working.',
    model: 'gpt-4o',
  });
  await client.beta.assistants.update(assistant.id, {
    instructions: 'You are a personal math tutor. Keep answers under 100 words.',
  });
  return assistant;
}
