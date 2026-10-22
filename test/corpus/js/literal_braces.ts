// Case: literal_braces
// Tests: text that looks like formatting but isn't: ${name}, {name} and %s in plain quoted strings
// (only template literals interpolate), and a template literal joined with + to a plain string that
// holds ${braces}.
// Expected: SPEC 5: a quoted string literal is one text segment with its runtime value, so "${name}",
// "{name}" and "%s" are text, not placeholders. Only the template literal's ${user} is a
// placeholder; the '${braces}' that follows it is text.
import OpenAI from 'openai';

const client = new OpenAI();

const TEMPLATE_HELP = 'Write ${name} or {name} where the name goes.';

export async function explainFormats(user: string) {
  return client.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: TEMPLATE_HELP },
      { role: 'user', content: "Explain what %s means in printf." },
      { role: 'user', content: `Hi ${user}. ` + 'Keep ${braces} as typed.' },
    ],
  });
}
