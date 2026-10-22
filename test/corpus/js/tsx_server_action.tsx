// Case: tsx_server_action
// Tests: a .tsx file with JSX next to a generateText call; the prompt comes from a const whose
// initializer is a call (String(formData.get('text'))).
// Expected: the JSX text "System prompt" is not a prompt slot. The const is followed to its single
// initializer, a call, so the prompt part is dynamic with that initializer's text as expr.
import { openai } from '@ai-sdk/openai';
import { generateText } from 'ai';

export async function summarizeAction(formData: FormData) {
  const text = String(formData.get('text'));
  const { text: summary } = await generateText({
    model: openai('gpt-4o-mini'),
    system: 'Summarise the text in one sentence.',
    prompt: text,
  });
  return summary;
}

export function SummaryCard({ summary }: { summary: string }) {
  return (
    <section className="card">
      <h2>System prompt</h2>
      <p>{summary}</p>
    </section>
  );
}
