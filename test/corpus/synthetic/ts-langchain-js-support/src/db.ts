import Database from 'better-sqlite3';

export const db = new Database(process.env.BRIGHTDESK_DB ?? 'brightdesk.db');

export interface Ticket {
  id: number;
  tenantName: string;
  unit: string;
  subject: string;
  body: string;
  createdAt: string;
}

export interface Article {
  slug: string;
  title: string;
  body: string;
}

export function loadTicket(id: number): Ticket | undefined {
  return db.prepare('SELECT id, tenant_name AS tenantName, unit, subject, body, created_at AS createdAt FROM tickets WHERE id = ?').get(id) as
    | Ticket
    | undefined;
}

export function searchArticles(query: string, limit = 3): Article[] {
  return db
    .prepare('SELECT slug, title, body FROM articles WHERE articles MATCH ? ORDER BY rank LIMIT ?')
    .all(query, limit) as Article[];
}

export function recentTicketSubjects(days: number): string[] {
  const rows = db.prepare("SELECT subject FROM tickets WHERE created_at > datetime('now', ?)").all(`-${days} days`) as Array<{ subject: string }>;
  return rows.map((row) => row.subject);
}

export function leaseForUnit(unit: string): { unit: string; tenant: string; endsOn: string; petsAllowed: boolean } | undefined {
  return db.prepare('SELECT unit, tenant, ends_on AS endsOn, pets_allowed AS petsAllowed FROM leases WHERE unit = ?').get(unit) as
    | { unit: string; tenant: string; endsOn: string; petsAllowed: boolean }
    | undefined;
}

// Work orders for the maintenance team. Not an AI call.
export const workOrders = {
  create(unit: string, description: string, urgent: boolean): number {
    const result = db.prepare('INSERT INTO work_orders (unit, description, urgent) VALUES (?, ?, ?)').run(unit, description, urgent ? 1 : 0);
    return Number(result.lastInsertRowid);
  },
};
