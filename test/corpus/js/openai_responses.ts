// Case: openai_responses
// Tests: responses.create with instructions and a string input, and with input as an array of
// messages.
// Expected: instructions come first (SPEC 2). A string input is one part with role "user" (corpus
// convention, as in Python); an array input gives one part per item (input[0].content, ...).
import OpenAI from 'openai';

const client = new OpenAI();

export async function recommendBook() {
  return client.responses.create({
    model: 'gpt-5',
    instructions: 'You are a terse librarian.',
    input: 'Recommend one book about rivers.',
  });
}

export async function capitalOfPeru() {
  return client.responses.create({
    model: 'gpt-5',
    input: [
      { role: 'developer', content: 'Answer in French.' },
      { role: 'user', content: 'What is the capital of Peru?' },
    ],
  });
}
