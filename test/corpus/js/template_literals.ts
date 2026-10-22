// Case: template_literals
// Tests: a multi-line template literal holding escaped backticks (\`), an escaped \${...} and an
// escaped \$, and a template literal with three ${...} placeholders, one a method call.
// Expected: SPEC 5: \` cooks to a backtick, \${price} to the text "${price}" (not a placeholder)
// and \$5 to "$5"; the real newlines are part of the value. Each ${expr} is a placeholder whose
// expr is the text between ${ and }, exactly as written.
import OpenAI from 'openai';

const client = new OpenAI();

export async function describeProduct(product: { name: string; price: number }, audience: string) {
  return client.responses.create({
    model: 'gpt-5',
    instructions: `You write product blurbs.
Use \`backticks\` only for code, and write \${price} literally when asked. Prices start at \$5.
Never use the word "cheap".`,
    input: `Product: ${product.name} costs ${product.price.toFixed(2)} USD. Audience: ${audience}.`,
  });
}
