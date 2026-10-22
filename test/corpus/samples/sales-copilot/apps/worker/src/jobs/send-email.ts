import type { Job } from 'bullmq';
import { Resend } from 'resend';
import { config } from '../clients';
import { getScheduledEmail, markEmailSent } from '../storage';

const resend = new Resend(config.RESEND_API_KEY);

/** Enqueued by the API's outbound sequence, delayed until the chosen send time. */
export interface SendEmailJob {
  draftId: string;
}

/**
 * Sends a scheduled sequence email, unless it was cancelled or already sent in the meantime.
 * @param job the BullMQ job
 */
export async function processSendEmail(job: Job<SendEmailJob>): Promise<void> {
  const email = await getScheduledEmail(job.data.draftId);
  if (email.status !== 'scheduled') {
    return;
  }
  const { data, error } = await resend.emails.send({
    from: `${email.senderName} <${email.senderLocalPart}@${config.EMAIL_FROM_DOMAIN}>`,
    to: email.to,
    subject: email.subject,
    text: email.body,
    headers: { 'List-Unsubscribe': `<${email.unsubscribeUrl}>` },
  });
  if (error || !data) {
    throw new Error(`The email provider refused draft ${email.id}: ${error?.message ?? 'no response'}`);
  }
  await markEmailSent(email.id, data.id);
}
