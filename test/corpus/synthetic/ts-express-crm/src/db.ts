import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export interface Contact {
  id: string;
  fullName: string;
  title: string;
  company: string;
  email: string;
}

export interface Activity {
  occurredAt: Date;
  kind: 'call' | 'email' | 'meeting' | 'note' | 'email_draft';
  summary: string;
}

export interface Lead {
  id: string;
  company: string;
  contactName: string;
  role: string;
  employees: number | null;
  budget: string | null;
  source: 'website' | 'referral' | 'event' | 'outbound';
  message: string;
}

export interface CallRecording {
  id: string;
  contactId: string;
  contactName: string;
  date: string;
  transcript: string;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export async function getContact(id: string): Promise<Contact> {
  const { rows } = await pool.query('SELECT id, full_name AS "fullName", title, company, email FROM contacts WHERE id = $1', [id]);
  if (!rows[0]) throw new Error(`No contact ${id}`);
  return rows[0];
}

export async function listRecentActivities(contactId: string, limit: number): Promise<Activity[]> {
  const { rows } = await pool.query(
    'SELECT occurred_at AS "occurredAt", kind, summary FROM activities WHERE contact_id = $1 ORDER BY occurred_at DESC LIMIT $2',
    [contactId, limit],
  );
  return rows;
}

export async function createLead(input: Omit<Lead, 'id'>): Promise<Lead> {
  const { rows } = await pool.query(
    'INSERT INTO leads (company, contact_name, role, employees, budget, source, message) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
    [input.company, input.contactName, input.role, input.employees, input.budget, input.source, input.message],
  );
  return rows[0];
}

export async function getCallRecording(id: string): Promise<CallRecording> {
  const { rows } = await pool.query('SELECT * FROM call_recordings WHERE id = $1', [id]);
  if (!rows[0]) throw new Error(`No call recording ${id}`);
  return rows[0];
}

export async function saveNote(contactId: string, body: string): Promise<void> {
  await pool.query('INSERT INTO notes (contact_id, body) VALUES ($1, $2)', [contactId, body]);
}

export async function loadAssistantThread(userId: string): Promise<ChatTurn[]> {
  const { rows } = await pool.query('SELECT role, content FROM assistant_turns WHERE user_id = $1 ORDER BY created_at LIMIT 20', [userId]);
  return rows;
}

export async function pipelineSnapshot(userId: string): Promise<string> {
  const { rows } = await pool.query('SELECT name, stage, amount, close_date FROM deals WHERE owner_id = $1', [userId]);
  return rows.map((d) => `${d.name} | ${d.stage} | ${d.amount} | ${d.close_date}`).join('\n');
}

export async function listOpenDeals(): Promise<Array<{ name: string; stage: string; amount: number; lastActivity: string }>> {
  const { rows } = await pool.query('SELECT name, stage, amount, last_activity AS "lastActivity" FROM deals WHERE closed = false');
  return rows;
}

// Activity log. Not an AI call: it records what happened on a contact.
export const activity = {
  async create(entry: { contactId: string; kind: Activity['kind']; body: string }): Promise<void> {
    await pool.query('INSERT INTO activities (contact_id, kind, summary) VALUES ($1, $2, $3)', [entry.contactId, entry.kind, entry.body]);
  },
};
