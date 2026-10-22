// Case: augassign_reassign
// Tests: straight-line += of literals on a let (allowed), a let assigned twice (reassigned), and a
// += inside an if (conditional), in TypeScript.
// Expected: SPEC 5: straight-line += with literals in the same block is followed, so "system" is
// the three literals joined. "note" is assigned in two places and "extra" is changed under an if,
// so both are dynamic, with the name as expr. The diet parameter is a placeholder; planDinnerJs is
// never called, so its call site is kept.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

export async function planDinnerJs(diet: string, strict: boolean) {
  let system = 'You are a nutritionist.';
  system += ' Suggest one dinner.';
  system += ' List the ingredients.';

  let note = 'Use metric units.';
  note = 'Use imperial units.';

  let extra = 'Keep it cheap.';
  if (strict) {
    extra += ' No exceptions.';
  }

  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 700,
    system,
    messages: [{ role: 'user', content: 'Diet: ' + diet + '. ' + note + ' ' + extra }],
  });
}
