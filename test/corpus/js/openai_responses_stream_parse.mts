// Case: openai_responses_stream_parse
// Tests: responses.stream and responses.parse, in a .mts module file.
// Expected: SPEC 3 lists .stream and .parse as the same responses API (instructions, input), and
// .mts files are parsed like TypeScript. Both calls are read from literals.
import OpenAI from 'openai';

const client = new OpenAI();

export function bedtimeStory() {
  return client.responses.stream({
    model: 'gpt-5',
    instructions: 'You tell bedtime stories.',
    input: 'A story about a sleepy owl.',
  });
}

export async function checkSpam() {
  return client.responses.parse({
    model: 'gpt-5',
    instructions: 'Decide whether the message is spam.',
    input: 'WIN A FREE CRUISE NOW!!!',
  });
}
