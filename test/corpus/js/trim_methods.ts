// Case: trim_methods
// Tests: String.prototype.trim(), trimStart() and trimEnd() on literals: a multi-line template
// literal trimmed on both ends (a common way to write a long prompt), and two quoted strings.
// Expected: these methods are built into JavaScript, so the value is known exactly. trim() removes
// the leading newline and the trailing newline + indent; trimStart / trimEnd remove the whitespace on
// one side only. The inner indentation and line breaks stay. (SPEC 5 lists Python's .strip(),
// .lstrip() and .rstrip(); these are the JS equivalents. Corpus convention 17.)
import OpenAI from 'openai';

const client = new OpenAI();

const SYSTEM = `
You are a careful copy editor.
  Fix grammar first.
Keep the author's voice.
  `.trim();

export async function editCopy(text: string) {
  return client.responses.create({
    model: 'gpt-5',
    instructions: SYSTEM,
    input: '   Edit this:   '.trimStart() + text + '\n\nThanks.   '.trimEnd(),
  });
}
