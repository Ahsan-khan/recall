// Case: wrapper_escapes
// Tests: a wrapper called once directly with a literal, and once through Function.prototype.apply
// with an argument list the scanner cannot see (a parameter).
// Expected: SPEC 5 (wrappers): the direct call is its own call site with its literal. The
// .apply(...) call passes values the scanner can't see, so askOnceEscapes's own call site must stay,
// with "question" as a placeholder. Dropping it would hide every prompt sent through forwardArgs.
import OpenAI from 'openai';

const client = new OpenAI();

async function askOnceEscapes(question: string) {
  return client.chat.completions.create({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: question }] });
}

export const directQuestion = () => askOnceEscapes('What is a mutex?');

export function forwardArgs(args: [string]) {
  return askOnceEscapes.apply(null, args);
}
