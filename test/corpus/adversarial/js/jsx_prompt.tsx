// Case: jsx_prompt
// Tests: JSX handed to an AI call: a JSX element as the prompt, and JSX rendered to a string by a
// package function. A component whose prop reaches the prompt is used only as a JSX element
// (<AskButton question="..." />) and is never called by the code itself.
// Expected: a JSX element is an object, not text, so it is dynamic; renderToStaticMarkup(...) is a
// call into a package, so it is dynamic too: that call is unresolved. React (not the code) calls
// AskButton, so its call site stays, with "question" as a placeholder.
import { generateText } from 'ai';
import { openai } from '@ai-sdk/openai';
import { renderToStaticMarkup } from 'react-dom/server';

const Rules = () => (
  <ul>
    <li>Be brief.</li>
  </ul>
);

export async function jsxAsPrompt(topic: string) {
  const { text } = await generateText({
    model: openai('gpt-4o'),
    system: renderToStaticMarkup(<Rules />),
    prompt: <p>Tell me about {topic}</p>,
  });
  return text;
}

export function AskButton({ question }: { question: string }) {
  const ask = () => generateText({ model: openai('gpt-4o'), system: 'Answer in one line.', prompt: question });
  return <button onClick={ask}>Ask</button>;
}

export function HelpPage() {
  return <AskButton question="What is the refund policy?" />;
}
