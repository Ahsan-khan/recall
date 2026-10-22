import pg from 'pg';
import { config } from './clients';
import type { NextStep } from './text';

const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 5 });

export interface Utterance {
  speaker: string;
  startMs: number;
  text: string;
}

export interface Attendee {
  name: string;
  title: string | null;
  side: 'seller' | 'prospect';
}

export interface CallRecord {
  id: string;
  leadId: string;
  ownerId: string;
  title: string;
  accountName: string;
  startedAt: string;
  durationSeconds: number;
  attendees: Attendee[];
  utterances: Utterance[];
}

export interface InboundReply {
  id: string;
  leadId: string;
  fromAddress: string;
  bodyText: string;
  receivedAt: string;
}

export interface ScheduledEmail {
  id: string;
  status: 'scheduled' | 'sent' | 'cancelled';
  to: string;
  subject: string;
  body: string;
  senderName: string;
  senderLocalPart: string;
  unsubscribeUrl: string;
}

export interface ReplyTriage {
  label: string;
  follow_up_on: string | null;
  summary: string;
}

async function one<T extends pg.QueryResultRow>(sql: string, params: unknown[], what: string): Promise<T> {
  const { rows } = await pool.query<T>(sql, params);
  const row = rows[0];
  if (!row) {
    throw new Error(`${what} was not found.`);
  }
  return row;
}

/**
 * Loads a recorded call with its attendees and transcript.
 * @param callId the call
 * @returns the call
 */
export async function getCall(callId: string): Promise<CallRecord> {
  return one<CallRecord>(
    `select c.id, c.lead_id as "leadId", c.owner_id as "ownerId", c.title, a.name as "accountName",
            c.started_at as "startedAt", c.duration_seconds as "durationSeconds", c.attendees,
            t.utterances
       from calls c
       join accounts a on a.id = c.account_id
       join transcripts t on t.call_id = c.id
      where c.id = $1`,
    [callId],
    `Call ${callId}`,
  );
}

/**
 * The first name a rep signs their emails with.
 * @param userId the rep
 * @returns their first name
 */
export async function getRepFirstName(userId: string): Promise<string> {
  const row = await one<{ firstName: string }>('select first_name as "firstName" from users where id = $1', [userId], `User ${userId}`);
  return row.firstName;
}

/**
 * Stores a follow-up draft for the rep to review in the app. Nothing is sent from here.
 * @param draft the call, the summary, the next steps and the drafted email
 */
export async function saveFollowUpDraft(draft: {
  callId: string;
  leadId: string;
  summary: string;
  nextSteps: NextStep[];
  subject: string;
  body: string;
  unsure: string[];
}): Promise<void> {
  await pool.query(
    `insert into follow_up_drafts (call_id, lead_id, summary, next_steps, subject, body, unsure)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (call_id) do update
       set summary = excluded.summary, next_steps = excluded.next_steps, subject = excluded.subject,
           body = excluded.body, unsure = excluded.unsure, updated_at = now()`,
    [draft.callId, draft.leadId, draft.summary, JSON.stringify(draft.nextSteps), draft.subject, draft.body, JSON.stringify(draft.unsure)],
  );
}

/**
 * Loads a reply that arrived on the inbound webhook.
 * @param replyId the reply
 * @returns the reply
 */
export async function getInboundReply(replyId: string): Promise<InboundReply> {
  return one<InboundReply>(
    `select id, lead_id as "leadId", from_address as "fromAddress", body_text as "bodyText", received_at as "receivedAt"
       from inbound_replies where id = $1`,
    [replyId],
    `Reply ${replyId}`,
  );
}

/**
 * Stores how a reply was triaged, for the rep's inbox.
 * @param replyId the reply
 * @param triage the label, when to follow up, and a one-line summary
 */
export async function saveReplyTriage(replyId: string, triage: ReplyTriage): Promise<void> {
  await pool.query('update inbound_replies set label = $2, follow_up_on = $3, summary = $4 where id = $1', [
    replyId,
    triage.label,
    triage.follow_up_on,
    triage.summary,
  ]);
}

/**
 * Stops every future email to a lead and cancels anything already scheduled.
 * @param leadId the lead
 * @param reason why, for the audit log
 */
export async function markDoNotContact(leadId: string, reason: string): Promise<void> {
  await pool.query('update leads set do_not_contact = true, do_not_contact_reason = $2 where id = $1', [leadId, reason]);
  await pool.query(`update sequence_drafts set status = 'cancelled' where lead_id = $1 and status = 'scheduled'`, [leadId]);
}

/**
 * Loads a scheduled email with everything needed to send it.
 * @param draftId the sequence draft
 * @returns the email
 */
export async function getScheduledEmail(draftId: string): Promise<ScheduledEmail> {
  return one<ScheduledEmail>(
    `select d.id, d.status, l.email as "to", d.subject, d.body, u.full_name as "senderName",
            u.email_local_part as "senderLocalPart", l.unsubscribe_url as "unsubscribeUrl"
       from sequence_drafts d
       join leads l on l.id = d.lead_id
       join users u on u.id = d.requested_by
      where d.id = $1`,
    [draftId],
    `Draft ${draftId}`,
  );
}

/**
 * Marks a scheduled email as sent.
 * @param draftId the sequence draft
 * @param providerId the email provider's message id
 */
export async function markEmailSent(draftId: string, providerId: string): Promise<void> {
  await pool.query(`update sequence_drafts set status = 'sent', sent_at = now(), provider_id = $2 where id = $1`, [
    draftId,
    providerId,
  ]);
}
