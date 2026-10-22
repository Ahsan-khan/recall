import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderVars, runStep } from '../src/ai/run-step';
import { isStepName, STEP_PROMPTS } from '../src/ai/step-prompts';

const create = vi.hoisted(() => vi.fn());

vi.mock('../src/ai/client', () => ({
  anthropic: { messages: { create } },
  MODELS: { research: 'claude-test', steps: 'claude-test', fast: 'claude-test' },
}));

describe('renderVars', () => {
  it('wraps each input in its own tag and trims the values', () => {
    expect(renderVars({ lead_brief: '  Name: Dana Whitfield\n', sender_name: 'Priya' })).toBe(
      '<lead_brief>\nName: Dana Whitfield\n</lead_brief>\n\n<sender_name>\nPriya\n</sender_name>',
    );
  });
});

describe('isStepName', () => {
  it('accepts the sequence steps only', () => {
    expect(isStepName('compliance-check')).toBe(true);
    expect(isStepName('send-now')).toBe(false);
  });
});

describe('runStep', () => {
  beforeEach(() => {
    create.mockReset();
  });

  it('sends the step prompt as the system prompt and the inputs as the user turn', async () => {
    create.mockResolvedValue({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{"verdict": "pass", "issues": []}' }],
    });

    const reply = await runStep('compliance-check', {
      account_brief: 'Summary: Larkfield Freight is moving its sales team to a new CRM.',
      email_draft: 'Subject: your crm move\n\nHi Dana, saw the new VP of Sales news. Is outbound part of the move?\n\nPriya',
    });

    expect(reply).toBe('{"verdict": "pass", "issues": []}');
    const [params] = create.mock.calls[0]!;
    expect(params.system).toBe(STEP_PROMPTS['compliance-check']);
    expect(params.messages[0].content).toContain('<email_draft>\nSubject: your crm move');
  });
});
