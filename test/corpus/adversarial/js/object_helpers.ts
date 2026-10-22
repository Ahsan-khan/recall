// Case: object_helpers
// Tests: prompt-building functions kept in an object: an arrow function property and a method
// shorthand, each returning one expression; and a static class method, for comparison.
// Expected: SPEC 5 (simple helper functions: a project-local function whose body returns one
// resolvable expression, with no branches) applies to all three alike: "Classify as spam.",
// "Summarise: {{doc}}" and "Greet Ana.". "doc" is a placeholder; nothing calls objectHelpers.
import OpenAI from 'openai';

const client = new OpenAI();

const PROMPT_BUILDERS = {
  summarize: (text: string) => `Summarise: ${text}`,
  classify(label: string) {
    return 'Classify as ' + label + '.';
  },
};

class Greetings {
  static greet(name: string) {
    return `Greet ${name}.`;
  }
}

export async function objectHelpers(doc: string) {
  return client.responses.create({
    model: 'gpt-5',
    instructions: PROMPT_BUILDERS.classify('spam'),
    input: PROMPT_BUILDERS.summarize(doc) + ' ' + Greetings.greet('Ana'),
  });
}
