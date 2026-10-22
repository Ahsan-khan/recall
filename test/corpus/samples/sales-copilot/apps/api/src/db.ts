import { createHash } from 'node:crypto';
import pg from 'pg';
import { config } from './config';

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });

/** A row the request needs does not exist (or belongs to another workspace). */
export class NotFoundError extends Error {
  override name = 'NotFoundError';
}

export interface EngagementEvent {
  type: 'opened' | 'clicked';
  at: string;
}

export interface Lead {
  id: string;
  workspaceId: string;
  fullName: string;
  title: string | null;
  company: string;
  companyDomain: string | null;
  linkedinUrl: string | null;
  source: string | null;
  notes: string | null;
  timezone: string;
  doNotContact: boolean;
  engagement: EngagementEvent[];
}

export interface Rep {
  id: string;
  firstName: string;
  workingHours: string;
}

export interface Session {
  userId: string;
  workspaceId: string;
}

export interface NewSequenceDraft {
  leadId: string;
  requestedBy: string;
  subject: string;
  body: string;
  status: 'scheduled' | 'needs_review';
  sendAt?: string;
  issues?: unknown[];
}

/**
 * Looks up a signed-in session by its bearer token. Only the token's hash is stored.
 * @param token the bearer token from the Authorization header
 * @returns the session, or null when it is unknown or expired
 */
export async function findSession(token: string): Promise<Session | null> {
  const { rows } = await pool.query<Session>(
    `select s.user_id as "userId", u.workspace_id as "workspaceId"
       from sessions s
       join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [createHash('sha256').update(token).digest('hex')],
  );
  return rows[0] ?? null;
}

/**
 * Loads a lead with its email engagement history.
 * @param leadId the lead's id
 * @returns the lead
 */
export async function getLead(leadId: string): Promise<Lead> {
  const { rows } = await pool.query<Lead>(
    `select l.id, l.workspace_id as "workspaceId", l.full_name as "fullName", l.title, l.company,
            l.company_domain as "companyDomain", l.linkedin_url as "linkedinUrl", l.source, l.notes,
            l.timezone, l.do_not_contact as "doNotContact",
            coalesce(
              (select json_agg(json_build_object('type', e.kind, 'at', e.occurred_at) order by e.occurred_at)
                 from email_events e where e.lead_id = l.id),
              '[]'::json
            ) as engagement
       from leads l
      where l.id = $1`,
    [leadId],
  );
  const lead = rows[0];
  if (!lead) {
    throw new NotFoundError(`Lead ${leadId} was not found.`);
  }
  return lead;
}

/**
 * Loads the rep who sends the sequence.
 * @param userId the rep's user id
 * @returns their first name and working hours, for example "09:00-17:30 Europe/London"
 */
export async function getRep(userId: string): Promise<Rep> {
  const { rows } = await pool.query<Rep>(
    'select id, first_name as "firstName", working_hours as "workingHours" from users where id = $1',
    [userId],
  );
  const rep = rows[0];
  if (!rep) {
    throw new NotFoundError(`User ${userId} was not found.`);
  }
  return rep;
}

/**
 * The rep's personal writing notes from Settings, Writing style. Reps type these themselves.
 * @param userId the rep's user id
 * @returns their notes, or a neutral default when they have none
 */
export async function getVoiceNotes(userId: string): Promise<string> {
  const { rows } = await pool.query<{ voiceNotes: string | null }>(
    'select voice_notes as "voiceNotes" from user_settings where user_id = $1',
    [userId],
  );
  return rows[0]?.voiceNotes?.trim() || 'None. Match the tone of the rest of the email.';
}

/**
 * Picks the workspace's arm of an experiment. The split is stable: the same workspace always
 * gets the same variant while the experiment runs.
 * @param experimentKey the experiment, for example "subject-line-style"
 * @param workspaceId the workspace being bucketed
 * @returns the variant name, or "control" when the experiment is off
 */
export async function getExperimentVariant(experimentKey: string, workspaceId: string): Promise<string> {
  const { rows } = await pool.query<{ variants: string[]; active: boolean }>(
    'select variants, active from experiments where key = $1',
    [experimentKey],
  );
  const experiment = rows[0];
  if (!experiment?.active || experiment.variants.length === 0) {
    return 'control';
  }
  const bucket = createHash('sha256').update(`${experimentKey}:${workspaceId}`).digest().readUInt32BE(0);
  return experiment.variants[bucket % experiment.variants.length] ?? 'control';
}

/**
 * The inputs a step was last run with for a lead, so the step can be run again.
 * @param leadId the lead
 * @param step the step name
 * @returns the inputs, or null when the step never ran for this lead
 */
export async function getLastStepInputs(leadId: string, step: string): Promise<Record<string, string> | null> {
  const { rows } = await pool.query<{ inputs: Record<string, string> }>(
    `select inputs from step_runs
      where lead_id = $1 and step = $2
      order by created_at desc
      limit 1`,
    [leadId, step],
  );
  return rows[0]?.inputs ?? null;
}

/**
 * Records one step run, so it can be audited and run again later.
 * @param leadId the lead
 * @param step the step name
 * @param inputs what the step was given
 * @param output what the model returned
 */
export async function saveStepRun(leadId: string, step: string, inputs: Record<string, string>, output: string): Promise<void> {
  await pool.query('insert into step_runs (lead_id, step, inputs, output) values ($1, $2, $3, $4)', [
    leadId,
    step,
    JSON.stringify(inputs),
    output,
  ]);
}

/**
 * Saves the opener the sequence produced.
 * @param draft the email and where it stands
 * @returns the new draft's id
 */
export async function saveSequenceDraft(draft: NewSequenceDraft): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into sequence_drafts (lead_id, requested_by, subject, body, status, send_at, issues)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning id`,
    [
      draft.leadId,
      draft.requestedBy,
      draft.subject,
      draft.body,
      draft.status,
      draft.sendAt ?? null,
      JSON.stringify(draft.issues ?? []),
    ],
  );
  return rows[0]!.id;
}
