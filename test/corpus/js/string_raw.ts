// Case: string_raw
// Tests: String.raw tagged templates, with Windows paths and regex escapes, and with a ${...}
// placeholder followed by a backslash.
// Expected: SPEC 5: String.raw uses the raw value, so every backslash is kept ("\U", "\n", "\t",
// "\d", "\*" stay as written). ${folder} is a placeholder.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

const WINDOWS_HINT = String.raw`Paths look like C:\Users\me\new\table.txt and regexes like \d+\.\w*`;

export async function listLogs(folder: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    system: WINDOWS_HINT,
    messages: [{ role: 'user', content: String.raw`List files in ${folder}\*.log` }],
  });
}
