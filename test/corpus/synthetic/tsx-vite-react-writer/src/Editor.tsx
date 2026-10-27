import { useState } from 'react';
import guide from './prompts/style-guide.md?raw';
import { CONTINUE_SYSTEM } from './prompts/continue';
import { getClient } from './lib/openai';
import { useDraft } from './draft-context';

const MODEL = 'gpt-4.1';

export function Editor() {
  const { draft, setDraft } = useDraft();
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleRewrite = async () => {
    if (!selection) return;
    setBusy(true);
    setError('');
    try {
      const client = getClient();
      const completion = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.4,
        messages: [
          { role: 'system', content: guide },
          {
            role: 'user',
            content: `Rewrite this paragraph so it follows the house style. Keep every fact and the order of the ideas. Reply with the paragraph only.\n\n${selection}`,
          },
        ],
      });
      const rewritten = completion.choices[0]?.message.content ?? selection;
      setDraft(draft.replace(selection, rewritten));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async () => {
    setBusy(true);
    setError('');
    try {
      const stream = await getClient().chat.completions.create({
        model: MODEL,
        stream: true,
        messages: [
          { role: 'system', content: CONTINUE_SYSTEM + '\n\n' + guide },
          { role: 'user', content: `Draft so far:\n\n${draft}` },
        ],
      });
      let added = '\n\n';
      for await (const chunk of stream) {
        added += chunk.choices[0]?.delta.content ?? '';
        setDraft(draft + added);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="editor">
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onSelect={(event) => {
          const target = event.currentTarget;
          setSelection(target.value.slice(target.selectionStart, target.selectionEnd));
        }}
        placeholder="Start writing..."
      />
      <div className="toolbar">
        <button onClick={handleRewrite} disabled={busy || !selection}>
          Rewrite selection
        </button>
        <button onClick={handleContinue} disabled={busy || !draft}>
          Continue
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
