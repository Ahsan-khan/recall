import Database from 'better-sqlite3';
import { config } from './config.js';

export const db = new Database(config.databasePath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS bookings (
    reference TEXT PRIMARY KEY,
    traveler TEXT NOT NULL,
    trip_id TEXT NOT NULL,
    depart_on TEXT NOT NULL,
    return_on TEXT NOT NULL,
    seat TEXT,
    room TEXT,
    fare_rules TEXT NOT NULL,
    fees INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY,
    city TEXT NOT NULL,
    country TEXT NOT NULL,
    nights INTEGER NOT NULL,
    travelers INTEGER NOT NULL,
    interests TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS refunds (
    reference TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_log (
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

export interface BookingRow {
  reference: string;
  traveler: string;
  trip_id: string;
  depart_on: string;
  return_on: string;
  seat: string | null;
  room: string | null;
  fare_rules: string;
  fees: number;
}

export interface TripRow {
  id: string;
  city: string;
  country: string;
  nights: number;
  travelers: number;
  interests: string;
}

/** Runs a SELECT and returns every row. */
export function query<T>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
