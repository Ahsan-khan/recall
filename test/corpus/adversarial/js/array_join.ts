// Case: array_join
// Tests: [...].join(sep) with JS's own rules: no argument (a comma), a hole, null and undefined
// items, a number, a nested array, a spread of a constant array, a separator held in a constant,
// and a local list built by straight-line pushes before the call.
// Expected: SPEC 5 join over an array literal, computed as JS does: join() uses ",", a hole, null
// and undefined join as empty text, a nested array joins with "," first ("x,y;z;3"). The spread
// constant's items take their places. "question" is a placeholder; nothing calls the function.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const BASE_RULES = ['Be kind.', 'Be brief.'];
const SEP = '\n- ';

export async function joinEdgeCases(question: string) {
  const steps = ['Read the question.'];
  steps.push('Answer it.');
  steps.push('Stop.');
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: ['Rules:', ...BASE_RULES, 'Be exact.'].join(SEP),
    messages: [
      { role: 'user', content: ['a', 'b', 'c'].join() + ' | ' + ['x', , 'y'].join('-') + ' | ' + ['p', null, undefined, 'q'].join('/') },
      { role: 'assistant', content: [['x', 'y'], 'z', 3].join(';') },
      { role: 'user', content: steps.join(' ') + '\n' + [question, 'Thanks.'].join('\n\n') },
    ],
  });
}
