import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export interface Equipment {
  kind: string;
  model: string;
  ageYears: number;
}

export interface Job {
  id: string;
  town: string;
  customerReport: string;
  addressNotes: string | null;
  equipment: Equipment[];
  history: string[];
}

export interface SmsDraft {
  id: string;
  customerPhone: string;
  text: string;
}

export async function getJob(id: string): Promise<Job | null> {
  const { rows } = await pool.query('SELECT * FROM jobs_with_history WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function listOverdueJobs(): Promise<Array<{ id: string; town: string; minutesLate: number }>> {
  const { rows } = await pool.query(
    "SELECT id, town, EXTRACT(EPOCH FROM now() - window_end) / 60 AS \"minutesLate\" FROM jobs WHERE status = 'scheduled' AND window_end < now()",
  );
  return rows;
}

export async function etaForPhone(phone: string): Promise<string | null> {
  const { rows } = await pool.query('SELECT eta FROM next_visit_by_phone WHERE phone = $1', [phone]);
  return rows[0]?.eta ?? null;
}

export async function saveSmsDraft(phone: string, text: string): Promise<string> {
  const { rows } = await pool.query('INSERT INTO sms_drafts (customer_phone, text) VALUES ($1, $2) RETURNING id', [phone, text]);
  return rows[0].id;
}

export async function getSmsDraft(id: string): Promise<SmsDraft> {
  const { rows } = await pool.query('SELECT id, customer_phone AS "customerPhone", text FROM sms_drafts WHERE id = $1', [id]);
  return rows[0];
}

export async function saveDigest(text: string): Promise<void> {
  await pool.query('INSERT INTO dispatcher_digests (body) VALUES ($1)', [text]);
}
