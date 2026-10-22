// Case: concat_join
// Tests: "+" concatenation of consts, an array literal joined with '\n', and String.prototype.concat
// with a parameter in the middle.
// Expected: SPEC 5: segments concatenate in order; the join interleaves its separator; concat()
// appends its arguments in order. "position" is a placeholder.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const PERSONA = 'You are a chess coach.';
const RULES = ['Explain the idea behind each move.', 'Suggest one exercise.'].join('\n');

export async function chessCoach(position: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 900,
    system: PERSONA + '\n' + RULES,
    messages: [{ role: 'user', content: 'Position (FEN): '.concat(position, '. What should White play?') }],
  });
}
