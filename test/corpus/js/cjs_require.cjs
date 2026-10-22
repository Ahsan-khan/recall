// Case: cjs_require
// Tests: a CommonJS file: the SDK loaded with require(), a module-level const, and
// module.exports at the end.
// Expected: require('openai') counts as the package import; SYSTEM resolves to its literal; the
// "recipe" parameter is a placeholder (the function is exported but never called here).
const OpenAI = require('openai');

const client = new OpenAI();
const SYSTEM = 'You convert recipes to metric units.';

async function convertRecipe(recipe) {
  return client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: 'Recipe:\n' + recipe },
    ],
  });
}

module.exports = { convertRecipe };
