import { FOLLOW_UP_INSTRUCTIONS, followUpBrief } from '@pipewright/prompts';
import { z } from 'zod';
import { MODELS, openai } from '../clients';

const FollowUpDraft = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
  unsure: z.array(z.string()),
});

export type FollowUpDraft = z.infer<typeof FollowUpDraft>;

const FOLLOW_UP_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string' },
    body: { type: 'string' },
    unsure: { type: 'array', items: { type: 'string' } },
  },
  required: ['subject', 'body', 'unsure'],
  additionalProperties: false,
};

/**
 * Step 3 of the call follow-up: drafts the follow-up email the rep reviews before sending.
 * @param summary the call summary from summarizeCall
 * @param nextSteps the agreed next steps, one per line
 * @param senderName the rep's first name
 * @returns the draft, plus anything the model was unsure about
 */
export async function draftFollowUp(summary: string, nextSteps: string, senderName: string): Promise<FollowUpDraft> {
  const response = await openai.responses.create({
    model: MODELS.followUp,
    instructions: FOLLOW_UP_INSTRUCTIONS,
    input: followUpBrief(summary, nextSteps, senderName),
    text: { format: { type: 'json_schema', name: 'follow_up_email', strict: true, schema: FOLLOW_UP_SCHEMA } },
  });
  return FollowUpDraft.parse(JSON.parse(response.output_text));
}
