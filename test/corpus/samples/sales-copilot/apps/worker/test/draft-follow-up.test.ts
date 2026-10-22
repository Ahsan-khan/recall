import { beforeEach, describe, expect, it, vi } from 'vitest';
import { draftFollowUp } from '../src/ai/draft-follow-up';

const create = vi.hoisted(() => vi.fn());

vi.mock('../src/clients', () => ({
  openai: { responses: { create } },
  MODELS: { followUp: 'gpt-test' },
}));

const SUMMARY = `## Context
Discovery call with Dana Whitfield (VP of Revenue Operations) at Larkfield Freight.

## What they told us
- Reps spend about 5 hours a week researching accounts by hand.`;

const NEXT_STEPS = [
  '- Send the outbound playbook to Dana (owner: Priya, due: Friday)',
  '- Book a demo with the sales managers (owner: Dana, due: [confirm])',
].join('\n');

describe('draftFollowUp', () => {
  beforeEach(() => {
    create.mockReset();
  });

  it('sends the shared instructions with the call notes and parses the draft', async () => {
    create.mockResolvedValue({
      output_text: JSON.stringify({
        subject: 'larkfield next steps',
        body: 'Hi Dana, thanks for walking me through how your reps research accounts today.',
        unsure: ['The demo date was not set.'],
      }),
    });

    const draft = await draftFollowUp(SUMMARY, NEXT_STEPS, 'Priya');

    expect(draft.unsure).toEqual(['The demo date was not set.']);
    const [params] = create.mock.calls[0]!;
    expect(params.instructions).toContain('Compliance rules:');
    expect(params.input).toContain('Sign the email as Priya.');
  });

  it('rejects a reply that does not match the schema', async () => {
    create.mockResolvedValue({ output_text: '{"subject": "hi"}' });

    await expect(draftFollowUp(SUMMARY, NEXT_STEPS, 'Priya')).rejects.toThrow();
  });
});
