import { tool } from '@openai/agents';
import { z } from 'zod';
import { db, query, type BookingRow } from '../db.js';

const COLUMN = { date: 'depart_on', seat: 'seat', room: 'room', name: 'traveler' } as const;
const CHANGE_FEE_EUR = { date: 45, seat: 15, room: 25, name: 0 } as const;

export const lookupBooking = tool({
  name: 'lookup_booking',
  description: 'Looks up a booking by its six-character reference and returns the trip, dates, travelers and fare rules.',
  parameters: z.object({ reference: z.string().length(6) }),
  execute: async ({ reference }) => {
    const rows = query<BookingRow>('SELECT * FROM bookings WHERE reference = ?', reference.toUpperCase());
    return rows[0] ?? 'No booking found with that reference.';
  },
});

export const changeBooking = tool({
  name: 'change_booking',
  description: 'Changes one field of a booking after the traveler has confirmed. Returns the fee charged.',
  parameters: z.object({
    reference: z.string().length(6),
    field: z.enum(['date', 'seat', 'room', 'name']),
    value: z.string(),
  }),
  execute: async ({ reference, field, value }) => {
    const fee = CHANGE_FEE_EUR[field];
    db.prepare(`UPDATE bookings SET ${COLUMN[field]} = ?, fees = fees + ? WHERE reference = ?`).run(value, fee, reference);
    return { fee, currency: 'EUR' };
  },
});

export const startRefund = tool({
  name: 'start_refund',
  description: 'Starts a refund for a cancelled booking. Call it only after the traveler agrees.',
  parameters: z.object({ reference: z.string().length(6), reason: z.string() }),
  execute: async ({ reference, reason }) => {
    db.prepare('INSERT INTO refunds (reference, reason, created_at) VALUES (?, ?, ?)').run(reference, reason, Date.now());
    return 'Refund started. The traveler will get an email within the hour.';
  },
});
