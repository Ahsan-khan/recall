import { z } from 'zod';
import { config } from '../config.js';
import type { Lead } from '../db.js';
import { client, zodResponseFormat } from '../lib/openai.js';
import { LEAD_SCORING_SYSTEM } from '../prompts.js';

export const LeadScore = z.object({
  score: z.number().int().min(0).max(100),
  reasons: z.array(z.string()).min(2).max(4),
  nextAction: z.enum(['call_now', 'nurture', 'disqualify']),
});

export type LeadScore = z.infer<typeof LeadScore>;

export async function scoreLead(lead: Lead): Promise<LeadScore> {
  const completion = await client.chat.completions.parse({
    model: config.models.scoring,
    messages: [
      { role: 'system', content: LEAD_SCORING_SYSTEM },
      {
        role: 'user',
        content: `Score this lead. It came in through: ${lead.source}\n\nLead record:\n${JSON.stringify(lead, null, 2)}`,
      },
    ],
    response_format: zodResponseFormat(LeadScore, 'lead_score'),
  });

  const parsed = completion.choices[0]?.message.parsed;
  if (!parsed) {
    throw new Error(`Lead ${lead.id} could not be scored: ${completion.choices[0]?.message.refusal ?? 'no answer'}`);
  }
  return parsed;
}
