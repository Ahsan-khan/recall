import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { runStep } from '../ai/run-step';
import { config } from '../config';
import { getLead, getRep, saveSequenceDraft, saveStepRun, type Lead } from '../db';
import { researchLead } from './research-lead';

/** Sends are delayed jobs on the worker's email-send queue (apps/worker/src/jobs/send-email.ts). */
const emailQueue = new Queue('email-send', {
  connection: new Redis(config.REDIS_URL, { maxRetriesPerRequest: null }),
  defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 1000 },
});

const Opener = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
  personalization_source: z.string(),
});

const ComplianceIssue = z.object({ rule: z.string(), quote: z.string(), fix: z.string() });
const ComplianceReview = z.object({
  verdict: z.enum(['pass', 'fix', 'block']),
  issues: z.array(ComplianceIssue),
});

const SendWindow = z.object({ send_at: z.iso.datetime(), reason: z.string() });

export type ComplianceIssue = z.infer<typeof ComplianceIssue>;

export type OutboundResult =
  | { status: 'scheduled'; draftId: string; sendAt: string; reason: string }
  | { status: 'needs_review'; draftId: string; issues: ComplianceIssue[] }
  | { status: 'skipped'; reason: string };

/**
 * Describes a lead for the prompts: who they are and what the rep already knows. Fields we do not
 * have are left out rather than sent as "unknown".
 * @param lead the lead
 * @returns one "Label: value" line per known field
 */
export function formatLeadBrief(lead: Lead): string {
  const lines = [`Name: ${lead.fullName}`];
  if (lead.title) {
    lines.push(`Title: ${lead.title}`);
  }
  lines.push(lead.companyDomain ? `Company: ${lead.company} (${lead.companyDomain})` : `Company: ${lead.company}`);
  if (lead.linkedinUrl) {
    lines.push(`LinkedIn: ${lead.linkedinUrl}`);
  }
  if (lead.source) {
    lines.push(`Lead source: ${lead.source}`);
  }
  if (lead.notes) {
    lines.push(`Rep notes: ${lead.notes.trim()}`);
  }
  return lines.join('\n');
}

/**
 * Lists the lead's recent opens and clicks, for the send-window step.
 * @param lead the lead
 * @returns one event per line, or a sentence saying there were none
 */
export function describeEngagement(lead: Lead): string {
  if (lead.engagement.length === 0) {
    return 'No earlier emails were opened or clicked.';
  }
  return lead.engagement
    .slice(-10)
    .map((event) => `${event.type} at ${event.at}`)
    .join('\n');
}

/**
 * The outbound sequence: research the lead, write a personalized first email, check it against
 * the compliance rules, and schedule it for a good time in the prospect's day.
 * @param leadId the lead to contact
 * @param requestedBy the rep who started the sequence; the email goes out under their name
 * @returns what happened: scheduled, held for the rep to review, or skipped
 */
export async function runOutboundSequence(leadId: string, requestedBy: string): Promise<OutboundResult> {
  const lead = await getLead(leadId);
  if (lead.doNotContact) {
    return { status: 'skipped', reason: 'The lead asked not to be contacted.' };
  }
  const rep = await getRep(requestedBy);
  const leadBrief = formatLeadBrief(lead);

  // 1. Research the lead.
  const accountBrief = await researchLead(leadBrief);

  // 2. Personalize the first email.
  const openerVars = { lead_brief: leadBrief, account_brief: accountBrief, sender_name: rep.firstName };
  const openerReply = await runStep('personalize-opener', openerVars);
  await saveStepRun(leadId, 'personalize-opener', openerVars, openerReply);
  const opener = parseReply(Opener, openerReply);

  // 3. Check the email against the compliance rules.
  const reviewVars = { account_brief: accountBrief, email_draft: `Subject: ${opener.subject}\n\n${opener.body}` };
  const reviewReply = await runStep('compliance-check', reviewVars);
  await saveStepRun(leadId, 'compliance-check', reviewVars, reviewReply);
  const review = parseReply(ComplianceReview, reviewReply);
  if (review.verdict !== 'pass') {
    const draftId = await saveSequenceDraft({
      leadId,
      requestedBy,
      subject: opener.subject,
      body: opener.body,
      status: 'needs_review',
      issues: review.issues,
    });
    return { status: 'needs_review', draftId, issues: review.issues };
  }

  // 4. Schedule it.
  const windowVars = {
    lead_timezone: lead.timezone,
    engagement: describeEngagement(lead),
    rep_hours: rep.workingHours,
    now: new Date().toISOString(),
  };
  const windowReply = await runStep('pick-send-window', windowVars);
  await saveStepRun(leadId, 'pick-send-window', windowVars, windowReply);
  const sendWindow = parseReply(SendWindow, windowReply);

  const draftId = await saveSequenceDraft({
    leadId,
    requestedBy,
    subject: opener.subject,
    body: opener.body,
    status: 'scheduled',
    sendAt: sendWindow.send_at,
  });
  await emailQueue.add(
    'send-opener',
    { draftId },
    { delay: Math.max(0, Date.parse(sendWindow.send_at) - Date.now()), jobId: `opener-${draftId}` },
  );
  return { status: 'scheduled', draftId, sendAt: sendWindow.send_at, reason: sendWindow.reason };
}

/** Parses the JSON object in a step reply. Models sometimes wrap the JSON in a code fence. */
function parseReply<T>(schema: z.ZodType<T>, reply: string): T {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start === -1 || end < start) {
    throw new Error(`Expected a JSON object in the step reply, got: ${reply.slice(0, 200)}`);
  }
  return schema.parse(JSON.parse(reply.slice(start, end + 1)));
}
