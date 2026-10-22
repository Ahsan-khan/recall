// Case: nested_templates
// Tests: template literals inside ${}: a nested template, a string literal holding braces, a
// ternary of templates, a map/join with an arrow returning a template; a "$" right before ${}, a
// "{" and "}" right around ${}, and two ${} with no text between them.
// Expected: SPEC 5: every ${expr} is a placeholder whose expr is the source text between "${" and
// its matching "}", nested backticks and braces included. "$" before "${" and the braces around a
// ${} are plain text. No function is called in the file.
import OpenAI from 'openai';

const client = new OpenAI();
const TONE = 'friendly';

export async function nestedTemplateChat(name: string, items: string[], vip: boolean) {
  return client.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: `Tone: ${`very ${TONE}`}. Prices like $${'{price}'} stay as written.` },
      { role: 'user', content: `{${name}}${vip ? `VIP ${name}` : ''}$` },
      { role: 'assistant', content: `Items:\n${items.map((i) => `- ${i}`).join('\n')}\nEnd` },
    ],
  });
}
