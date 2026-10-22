// Project: wrapper_aliases (src/llm.ts)
// Tests: one wrapper (askModelOnce), exported by name and as the default, called from three files:
// by its own name, through a renamed import (ask), and through the default import (askDefault).
// Expected: SPEC 5 (wrappers: "find every call of F in the project"): each of the three calls is
// its own call site with its literal question. All three are direct calls whose argument can be
// read, so askModelOnce's own call site is dropped. A scan that finds only the call spelled
// "askModelOnce" would show one question and hide the other two prompts.
import OpenAI from 'openai';

const client = new OpenAI();

export async function askModelOnce(question: string) {
  return client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Answer briefly.' },
      { role: 'user', content: question },
    ],
  });
}

export default askModelOnce;
