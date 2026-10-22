// Case: vercel_generate_text
// Tests: Vercel AI SDK generateText({ system, prompt }) and streamText({ messages }) with a user
// message whose content is an array of text parts.
// Expected: system first, then prompt. Corpus conventions: "prompt" is a user part (the SDK sends
// it as a user message), and streamText is the stream variant of generateText (same API id). The
// two text parts are segments of one part; "question" is a placeholder.
import { openai } from '@ai-sdk/openai';
import { generateText, streamText } from 'ai';

export async function seaHaiku() {
  const { text } = await generateText({
    model: openai('gpt-4o'),
    system: 'You are a poet.',
    prompt: 'Write a haiku about the sea.',
  });
  return text;
}

export function librarianChat(question: string) {
  return streamText({
    model: openai('gpt-4o'),
    messages: [
      { role: 'system', content: 'You are a librarian.' },
      { role: 'user', content: [{ type: 'text', text: 'Recommend a book about ' }, { type: 'text', text: question }] },
    ],
  });
}
