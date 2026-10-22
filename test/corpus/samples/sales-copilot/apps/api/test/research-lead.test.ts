import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResearchIncompleteError, researchLead } from '../src/workflows/research-lead';

const create = vi.hoisted(() => vi.fn());

vi.mock('../src/ai/client', () => ({
  anthropic: { messages: { create } },
  MODELS: { research: 'claude-test', steps: 'claude-test', fast: 'claude-test' },
}));

const LEAD_BRIEF = [
  'Name: Dana Whitfield',
  'Title: VP of Revenue Operations',
  'Company: Larkfield Freight (larkfield-freight.example)',
  'Rep notes: Downloaded our pipeline hygiene guide last week.',
].join('\n');

const SAVED_BRIEF = {
  summary: 'Larkfield Freight runs regional LTL freight in the Midwest and is moving its sales team to a new CRM.',
  triggers: [
    {
      event: 'Hired a VP of Sales from a national carrier',
      date: '2026-08',
      source_url: 'https://larkfield-freight.example/news/new-vp-sales',
    },
  ],
  angles: ['A new sales leader usually rebuilds the outbound process in their first quarter.'],
  fit_notes: '',
};

describe('researchLead', () => {
  beforeEach(() => {
    create.mockReset();
  });

  it('caches the playbook block and returns the saved brief as text', async () => {
    create.mockResolvedValue({
      stop_reason: 'tool_use',
      content: [
        { type: 'server_tool_use', id: 'srvtoolu_01', name: 'web_search', input: { query: 'Larkfield Freight news' } },
        { type: 'tool_use', id: 'toolu_01', name: 'save_account_brief', input: SAVED_BRIEF },
      ],
    });

    const brief = await researchLead(LEAD_BRIEF);

    expect(brief).toContain('Trigger: Hired a VP of Sales from a national carrier (2026-08)');
    const [params] = create.mock.calls[0]!;
    expect(params.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(params.system[0].text).toContain('# Account research playbook');
    expect(params.messages[0].content).toContain('Name: Dana Whitfield');
  });

  it('fails when the model never saves a brief', async () => {
    create.mockResolvedValue({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'I could not find anything about this company.' }],
    });

    await expect(researchLead(LEAD_BRIEF)).rejects.toBeInstanceOf(ResearchIncompleteError);
  });
});
