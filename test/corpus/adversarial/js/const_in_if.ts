// Case: const_in_if
// Tests: names declared or assigned inside if-blocks: a var declared under an if and used after it
// (var is function-scoped, so it is undefined when the branch did not run); a let changed inside
// an if-block from a block-scoped const; a const declared in an if-block and used by a call in the
// same block, which shadows a module constant that the call after the block reads.
// Expected: SPEC 5: the var and the let depend on the condition, so they are dynamic. The block
// const is fixed whenever its call runs, so it is text; after the block the name is the module
// constant again. "question" is a placeholder; nothing is called.
import OpenAI from 'openai';

const client = new OpenAI();
const SYSTEM = 'You are a general assistant.';

export async function varInIf(question: string, french: boolean) {
  if (french) {
    var greeting = 'Bonjour !';
  }
  return client.responses.create({ model: 'gpt-5', instructions: greeting, input: question });
}

export async function letChangedInIf(question: string, strict: boolean) {
  let instructions = 'Answer the question.';
  if (strict) {
    const extra = ' Cite a source.';
    instructions = instructions + extra;
  }
  return client.responses.create({ model: 'gpt-5', instructions, input: question });
}

export async function constInIf(question: string, legal: boolean) {
  if (legal) {
    const SYSTEM = 'You are a careful legal assistant.';
    return client.responses.create({ model: 'gpt-5', instructions: SYSTEM, input: question });
  }
  return client.responses.create({ model: 'gpt-5', instructions: SYSTEM, input: question });
}
