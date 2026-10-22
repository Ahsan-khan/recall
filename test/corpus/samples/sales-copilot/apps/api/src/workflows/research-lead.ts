import { readFileSync } from 'node:fs';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { anthropic, MODELS } from '../ai/client';

const RESEARCH_ROLE =
  'You are the account researcher for Pipewright, a sales assistant used by B2B revenue teams. ' +
  'You research one lead at a time with web search, then save a short, sourced account brief. ' +
  'The email writer relies on that brief alone, so accuracy matters more than length.';

const RESEARCH_PLAYBOOK = readFileSync(path.join(import.meta.dirname, '..', '..', 'prompts', 'research-playbook.md'), 'utf8');

/** Role and playbook are the same for every lead, so they are cached together with the tools. */
const RESEARCH_SYSTEM = [RESEARCH_ROLE, RESEARCH_PLAYBOOK].join('\n\n');

const RESEARCH_TOOLS: Anthropic.ToolUnion[] = [
  { type: 'web_search_20250305', name: 'web_search', max_uses: 5 },
  {
    name: 'save_account_brief',
    description: 'Save the account brief for this lead. Call it exactly once, when the research is done.',
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'What the company does and what is changing for them.' },
        triggers: {
          type: 'array',
          maxItems: 3,
          items: {
            type: 'object',
            properties: {
              event: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM or YYYY-MM-DD' },
              source_url: { type: 'string' },
            },
            required: ['event', 'date', 'source_url'],
          },
        },
        angles: { type: 'array', maxItems: 3, items: { type: 'string' } },
        fit_notes: { type: 'string' },
      },
      required: ['summary', 'triggers', 'angles', 'fit_notes'],
    },
  },
];

/** What save_account_brief receives. */
export interface AccountBrief {
  summary: string;
  triggers: Array<{ event: string; date: string; source_url: string }>;
  angles: string[];
  fit_notes: string;
}

/** The model finished without saving a brief (for example, it ran out of searches). */
export class ResearchIncompleteError extends Error {
  override name = 'ResearchIncompleteError';

  constructor(readonly stopReason: string | null) {
    super(`Research ended without an account brief (stop reason: ${stopReason}).`);
  }
}

/**
 * Step 1 of the outbound sequence: researches the lead's company on the web and saves an account
 * brief through the save_account_brief tool.
 * @param leadBrief who the lead is, as formatLeadBrief writes it
 * @returns the account brief, as text for the next steps
 */
export async function researchLead(leadBrief: string): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  const response = await anthropic.messages.create({
    model: MODELS.research,
    max_tokens: 4096,
    system: [
      { type: 'text', text: RESEARCH_SYSTEM, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `Today is ${today}.` },
    ],
    tools: RESEARCH_TOOLS,
    messages: [
      {
        role: 'user',
        content: `Research this lead, then save the account brief.\n\n<lead_brief>\n${leadBrief}\n</lead_brief>`,
      },
    ],
  });

  const saved = response.content.find(
    (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use' && block.name === 'save_account_brief',
  );
  if (!saved) {
    throw new ResearchIncompleteError(response.stop_reason);
  }
  return formatAccountBrief(saved.input as AccountBrief);
}

function formatAccountBrief(brief: AccountBrief): string {
  const lines = [`Summary: ${brief.summary}`];
  for (const trigger of brief.triggers) {
    lines.push(`Trigger: ${trigger.event} (${trigger.date}) ${trigger.source_url}`);
  }
  for (const angle of brief.angles) {
    lines.push(`Angle: ${angle}`);
  }
  if (brief.fit_notes) {
    lines.push(`Fit notes: ${brief.fit_notes}`);
  }
  return lines.join('\n');
}
