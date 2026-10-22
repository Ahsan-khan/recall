// Case: common_tags
// Tests: common-tags stripIndent (keeps relative indentation) and oneLine (folds lines into one),
// written inline in a generateText call.
// Expected (computed with common-tags' algorithms): stripIndent removes the smallest indent (6
// spaces) from every line and trims the result, so the deeper line keeps 2 spaces. oneLine
// replaces each line break and its following whitespace with one space, then trims.
import { openai } from '@ai-sdk/openai';
import { generateText } from 'ai';
import { oneLine, stripIndent } from 'common-tags';

export async function weatherReport() {
  return generateText({
    model: openai('gpt-4o-mini'),
    system: stripIndent`
      You are a weather reporter.
        Mention the temperature first.
      Then the wind.
    `,
    prompt: oneLine`
      What is the weather
      like today?
    `,
  });
}
