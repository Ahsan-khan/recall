// Case: wrapper_single_file
// Tests: a one-level wrapper (askGptOnce) called twice in the same file with literals, and a
// wrapper that is never called (unusedTriviaWrapper).
// Expected: SPEC 5 (wrappers): each call of askGptOnce becomes its own call site at the wrapper
// call's line, with the literal in place of the parameter; its own call site is dropped because
// every call is visible. unusedTriviaWrapper is never called, so it is kept with a placeholder.
import OpenAI from 'openai';

const client = new OpenAI();

async function askGptOnce(prompt: string) {
  const res = await client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }] });
  return res.choices[0].message.content;
}

export async function unusedTriviaWrapper(question: string) {
  return client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'You answer trivia.' },
      { role: 'user', content: question },
    ],
  });
}

export async function geographyQuiz() {
  const capital = await askGptOnce('What is the capital of Japan?');
  const river = await askGptOnce('Name the longest river in Africa.');
  return [capital, river];
}
