import type OpenAI from 'openai';
import { z } from 'zod';
import { MODELS, openai } from '../clients';

/** Every label a reply can get. The rep's inbox groups replies by these. */
export const REPLY_LABELS = [
  'interested',
  'not_now',
  'not_interested',
  'unsubscribe',
  'out_of_office',
  'wrong_person',
  'referral',
] as const;

const REPLY_TRIAGE_INSTRUCTIONS = `You triage replies to outbound sales emails so the rep knows what to do next.

Choose exactly one label: ${REPLY_LABELS.join(', ')}.
- interested: they want to talk, asked about the product, or asked for more information.
- not_now: open to it, but later. Put the time they gave in follow_up_on, in their words.
- not_interested: a clear no, without asking us to stop emailing.
- unsubscribe: any request to stop emailing, however polite. This label wins over every other label.
- out_of_office: an automatic reply. Put the return date in follow_up_on if there is one.
- wrong_person: not their area, and nobody else is named.
- referral: they named someone else to talk to. Put that person and their role in summary.

Write summary as one short sentence the rep can read at a glance.`;

/** Worked examples, sent before the real reply. Keep them short: they are sent with every call. */
const REPLY_EXAMPLES: OpenAI.Responses.ResponseInputItem[] = [
  { role: 'user', content: 'Reply:\nThanks for reaching out. Not a priority this quarter, but try me again in January.' },
  { role: 'assistant', content: '{"label": "not_now", "follow_up_on": "January", "summary": "Open to talking again in January."}' },
  { role: 'user', content: 'Reply:\nPlease take me off your list.' },
  { role: 'assistant', content: '{"label": "unsubscribe", "follow_up_on": null, "summary": "Asked to stop receiving emails."}' },
  { role: 'user', content: 'Reply:\nNot my area, but Marco Ruiz runs RevOps here. He is the one to talk to.' },
  { role: 'assistant', content: '{"label": "referral", "follow_up_on": null, "summary": "Referred us to Marco Ruiz, who runs RevOps."}' },
];

const REPLY_TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    label: { type: 'string', enum: [...REPLY_LABELS] },
    follow_up_on: { type: ['string', 'null'] },
    summary: { type: 'string' },
  },
  required: ['label', 'follow_up_on', 'summary'],
  additionalProperties: false,
};

const ReplyTriage = z.object({
  label: z.enum(REPLY_LABELS),
  follow_up_on: z.string().nullable(),
  summary: z.string(),
});

export type ReplyTriage = z.infer<typeof ReplyTriage>;

/**
 * Sorts a prospect's reply into one label, so the inbox shows the rep what to do next.
 * @param replyText the new text of the reply, without quoted history
 * @returns the label, when to follow up, and a one-line summary
 */
export async function classifyReply(replyText: string): Promise<ReplyTriage> {
  const input: OpenAI.Responses.ResponseInputItem[] = [...REPLY_EXAMPLES];
  input.push({ role: 'user', content: `Reply:\n${replyText}` });

  const response = await openai.responses.create({
    model: MODELS.replyTriage,
    instructions: REPLY_TRIAGE_INSTRUCTIONS,
    input,
    text: { format: { type: 'json_schema', name: 'reply_triage', strict: true, schema: REPLY_TRIAGE_SCHEMA } },
  });
  return ReplyTriage.parse(JSON.parse(response.output_text));
}
