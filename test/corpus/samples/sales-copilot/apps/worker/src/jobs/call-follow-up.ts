import type { Job } from 'bullmq';
import { extractNextSteps, summarizeCall } from '../ai/call-insights';
import { draftFollowUp } from '../ai/draft-follow-up';
import { getCall, getRepFirstName, saveFollowUpDraft } from '../storage';
import { describeCall, formatNextSteps, formatTranscript } from '../text';

/** Enqueued by the call recorder webhook once a transcript is ready. */
export interface CallFollowUpJob {
  callId: string;
}

/**
 * The call follow-up workflow: summarize the call, extract the agreed next steps, and draft the
 * follow-up email. The draft waits in the app for the rep to review; nothing is sent from here.
 * @param job the BullMQ job
 */
export async function processCallFollowUp(job: Job<CallFollowUpJob>): Promise<void> {
  const call = await getCall(job.data.callId);
  const transcript = formatTranscript(call.utterances);
  const callContext = describeCall(call);

  const summary = await summarizeCall(transcript, callContext);
  await job.updateProgress(40);

  const nextSteps = await extractNextSteps(transcript);
  await job.updateProgress(70);

  const senderName = await getRepFirstName(call.ownerId);
  const draft = await draftFollowUp(summary, formatNextSteps(nextSteps), senderName);

  await saveFollowUpDraft({ callId: call.id, leadId: call.leadId, summary, nextSteps, ...draft });
  await job.updateProgress(100);
}
