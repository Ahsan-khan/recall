import { useState } from 'react';
import { getClient } from './lib/openai';
import { useDraft } from './draft-context';

const TITLE_RULES = [
  'Suggest five titles for the article the user sends.',
  'Each title is under 60 characters and tells the reader what they will learn.',
  'No colons, no questions, and no words like "ultimate" or "definitive".',
  'Return one title per line, with no numbering and no quotes.',
].join('\n');

export function TitleIdeas() {
  const { draft } = useDraft();
  const [titles, setTitles] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  async function suggest() {
    setLoading(true);
    try {
      const response = await getClient().responses.create({
        model: 'gpt-4.1-mini',
        instructions: TITLE_RULES,
        input: `Article:\n\n${draft}`,
      });
      setTitles(
        response.output_text
          .split('\n')
          .map((title) => title.trim())
          .filter(Boolean),
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <aside className="titles">
      <button onClick={suggest} disabled={loading || draft.length < 200}>
        {loading ? 'Thinking...' : 'Suggest titles'}
      </button>
      <ol>
        {titles.map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ol>
    </aside>
  );
}
