// Case: helper_function
// Tests: a simple arrow helper (one returned expression, no branches) called with a literal, and a
// function helper with an if statement.
// Expected: SPEC 5: the simple helper is evaluated with its argument substituted, giving plain
// text. The helper with a branch is not simple, so its call is dynamic with the call text as expr.
import OpenAI from 'openai';

const client = new OpenAI();

const buildHaikuPrompt = (topic: string) => 'Write a haiku about ' + topic + '. Use a seasonal word.';

function buildMoodPrompt(mood: string) {
  if (mood === 'happy') {
    return 'Write something cheerful.';
  }
  return 'Write something calm.';
}

export async function twoPoems() {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'user', content: buildHaikuPrompt('autumn rain') },
      { role: 'user', content: buildMoodPrompt('happy') },
    ],
  });
}
