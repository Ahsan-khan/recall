'use strict';

const calls = require('../storage/calls');
const logger = require('../logger');
const pms = require('../services/pms');
const telephony = require('../services/telephony');
const { t } = require('../i18n');
const { alertDutyManager } = require('../features/duty-manager-alert');

/**
 * The tools the concierge can call, sent with session.update. The descriptions are written for
 * the model: when to use each tool, and what to confirm with the caller first.
 */
const TOOL_DEFINITIONS = [
  {
    type: 'function',
    name: 'lookup_reservation',
    description: 'Find the caller\'s reservation. Use only after the caller has given the last name on the booking and the arrival date.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['last_name', 'arrival_date'],
      properties: {
        last_name: { type: 'string', description: 'Last name on the booking, as the caller spelled it.' },
        arrival_date: { type: 'string', description: 'Arrival date as YYYY-MM-DD.' },
      },
    },
  },
  {
    type: 'function',
    name: 'request_housekeeping',
    description: 'Send a request to housekeeping for an occupied room: towels, pillows, blankets, a crib, a rollaway bed, toiletries or a cleaning. Confirm the room number and the items with the caller first.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['room_number', 'items'],
      properties: {
        room_number: { type: 'string' },
        items: { type: 'array', items: { type: 'string' }, description: 'What to bring, with quantities, for example "2 bath towels".' },
        notes: { type: 'string', description: 'Anything housekeeping should know, for example "baby asleep, knock softly".' },
      },
    },
  },
  {
    type: 'function',
    name: 'book_restaurant_table',
    description: 'Book a table at the hotel\'s own restaurant, within its opening hours only. Read the date, time, party size and name back to the caller before booking.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['date', 'time', 'party_size', 'name'],
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: '24-hour time, HH:MM' },
        party_size: { type: 'integer', minimum: 1, maximum: 12 },
        name: { type: 'string', description: 'Name for the booking.' },
        notes: { type: 'string', description: 'Allergies, a high chair, an occasion.' },
      },
    },
  },
  {
    type: 'function',
    name: 'transfer_to_front_desk',
    description: 'Transfer the call to a person at the front desk. Use when the caller asks for a person, is upset, reports an emergency, or needs payment, a refund or a room change.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['reason', 'note'],
      properties: {
        reason: { type: 'string', enum: ['caller_request', 'complaint', 'emergency', 'billing', 'room_change', 'other'] },
        note: { type: 'string', description: 'One sentence for the person who picks up: who is calling and what they need.' },
      },
    },
  },
  {
    type: 'function',
    name: 'end_call',
    description: 'Hang up. Use only after the caller has said goodbye, or after two unanswered attempts to re-engage a silent line.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
  },
];

const HANDLERS = {
  lookup_reservation: lookupReservation,
  request_housekeeping: requestHousekeeping,
  book_restaurant_table: bookRestaurantTable,
  transfer_to_front_desk: transferToFrontDesk,
  end_call: async () => ({ ok: true }),
};

/**
 * Runs one tool call from the model. Never throws: a failure comes back as a result the model
 * can explain to the caller.
 * @param {string} name
 * @param {object} args  the model's arguments, already parsed
 * @param {{ callSid: string, hotel: object, caller: object|null, language: string }} context
 * @returns {Promise<object>}
 */
async function runTool(name, args, context) {
  const handler = HANDLERS[name];
  if (!handler) return { ok: false, error: `Unknown tool "${name}".` };
  try {
    return await handler(args, context);
  } catch (error) {
    logger.error({ err: error, tool: name, callSid: context.callSid }, 'tool failed');
    return { ok: false, error: 'The hotel system did not answer. Apologize, and offer a callback from the front desk.' };
  }
}

async function lookupReservation({ last_name: lastName, arrival_date: arrivalDate }, { hotel }) {
  const reservation = await pms.findReservation(hotel.pmsPropertyId, { lastName, arrivalDate });
  if (!reservation) return { ok: true, found: false };
  return {
    ok: true,
    found: true,
    guest_name: `${reservation.firstName} ${reservation.lastName}`,
    room_number: reservation.roomNumber ?? 'not assigned yet',
    arrival_date: reservation.arrivalDate,
    departure_date: reservation.departureDate,
    room_type: reservation.roomType,
    status: reservation.status,
  };
}

async function requestHousekeeping({ room_number: roomNumber, items, notes = '' }, { callSid, hotel, caller, language }) {
  const ticket = await pms.createHousekeepingRequest(hotel.pmsPropertyId, { roomNumber, items, notes, source: 'concierge-call', callSid });
  await calls.addAction(callSid, { kind: 'housekeeping', roomNumber, items, ticketId: ticket.id });
  if (caller?.phone) {
    await telephony.sendSms(caller.phone, t(language, 'sms.housekeepingConfirmed', { hotel: hotel.name, room: roomNumber }));
  }
  return { ok: true, ticket_id: ticket.id, expected_minutes: ticket.etaMinutes };
}

async function bookRestaurantTable({ date, time, party_size: partySize, name, notes = '' }, { callSid, hotel, caller, language }) {
  const booking = await pms.bookTable(hotel.pmsPropertyId, { date, time, partySize, name, notes, phone: caller?.phone ?? null });
  if (!booking.confirmed) return { ok: true, booked: false, alternatives: booking.alternatives };
  await calls.addAction(callSid, { kind: 'restaurant', date, time, partySize, bookingId: booking.id });
  if (caller?.phone) {
    await telephony.sendSms(caller.phone, t(language, 'sms.tableBooked', { hotel: hotel.name, partySize, restaurant: hotel.restaurantName, time }));
  }
  return { ok: true, booked: true, booking_id: booking.id };
}

async function transferToFrontDesk({ reason, note }, { callSid, hotel }) {
  await calls.update(callSid, { escalation: { reason, note }, transferred: true });
  if (reason === 'complaint' || reason === 'emergency') {
    alertDutyManager(callSid).catch((error) => logger.error({ err: error, callSid }, 'duty manager alert failed'));
  }
  // Give the concierge a moment to say it is transferring before the line switches over.
  setTimeout(() => {
    telephony.transferCall(callSid, hotel.frontDeskNumber)
      .catch((error) => logger.error({ err: error, callSid }, 'transfer failed'));
  }, 2500);
  return { ok: true, transferring: true };
}

module.exports = { TOOL_DEFINITIONS, runTool };
