import type { Job } from 'bullmq';
import { classifyReply, type ReplyTriage } from '../ai/classify-reply';
import { getInboundReply, markDoNotContact, saveReplyTriage } from '../storage';
import { stripQuotedHistory } from '../text';

/** Enqueued by the inbound email webhook for every reply to a sequence email. */
export interface InboundReplyJob {
  replyId: string;
}

/**
 * Triages a prospect's reply and acts on an unsubscribe right away.
 * @param job the BullMQ job
 * @returns the triage, stored on the reply too
 */
export async function processInboundReply(job: Job<InboundReplyJob>): Promise<ReplyTriage> {
  const reply = await getInboundReply(job.data.replyId);
  const replyText = stripQuotedHistory(reply.bodyText);
  const triage = await classifyReply(replyText);

  await saveReplyTriage(reply.id, triage);
  if (triage.label === 'unsubscribe') {
    await markDoNotContact(reply.leadId, 'Asked to unsubscribe in a reply.');
  }
  return triage;
}
