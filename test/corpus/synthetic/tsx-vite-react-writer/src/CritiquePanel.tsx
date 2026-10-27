import { useMemo, useState } from 'react';
import { getClient } from './lib/openai';
import { useDraft } from './draft-context';

type Audience = 'general' | 'experts' | 'students';

const AUDIENCES: Record<Audience, string> = {
  general: 'curious readers with no special background',
  experts: 'practitioners who already know the field',
  students: 'students meeting the topic for the first time',
};

const STRICTNESS = [
  'Mention only problems that would confuse a reader.',
  'Point out unclear sentences and weak structure.',
  'Be exacting: flag every vague word, every unsupported claim and every sentence that could be cut.',
];

export function CritiquePanel() {
  const { draft } = useDraft();
  const [audience, setAudience] = useState<Audience>('general');
  const [strictness, setStrictness] = useState(1);
  const [critique, setCritique] = useState('');

  const systemPrompt = useMemo(
    () =>
      [
        `You are an editor reviewing a draft written for ${AUDIENCES[audience]}.`,
        STRICTNESS[strictness],
        'Quote the words you are commenting on, then say what to change. Never rewrite the whole draft.',
      ].join('\n'),
    [audience, strictness],
  );

  async function runCritique() {
    const completion = await getClient().chat.completions.create({
      model: 'gpt-4.1',
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: 'Critique this draft. Start with the single biggest problem, then list at most four smaller ones.\n\n' + draft,
        },
      ],
    });
    setCritique(completion.choices[0]?.message.content ?? '');
  }

  return (
    <aside className="critique">
      <label>
        Audience
        <select value={audience} onChange={(event) => setAudience(event.target.value as Audience)}>
          <option value="general">General readers</option>
          <option value="experts">Experts</option>
          <option value="students">Students</option>
        </select>
      </label>
      <label>
        Strictness
        <input type="range" min={0} max={2} value={strictness} onChange={(event) => setStrictness(Number(event.target.value))} />
      </label>
      <button onClick={runCritique}>Critique</button>
      <pre>{critique}</pre>
    </aside>
  );
}
