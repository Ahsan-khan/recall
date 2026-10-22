// Case: string_raw_tricks
// Tests: String.raw edge cases: an escaped backtick (\`), an escape that would be invalid in a
// plain template (\unicode), an escaped "\${" (not a substitution), a double backslash before a
// real ${}, and String.raw used through an alias (const raw = String.raw).
// Expected: SPEC 5: String.raw uses the raw value, so every backslash stays as written: \` gives a
// backslash and a backtick, "\${dir}" is the text "\${dir}", and "C:\\${dir}" is "C:\\" then the
// placeholder. The alias is the same function, so it is read the same way. No function is called.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();
const raw = String.raw;

export async function rawStringTricks(dir: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: String.raw`Use \`code\` and \unicode-free paths like C:\${dir} and \\server`,
    messages: [
      { role: 'user', content: String.raw`List C:\\${dir}\logs` },
      { role: 'assistant', content: raw`Aliased \n stays` },
    ],
  });
}
