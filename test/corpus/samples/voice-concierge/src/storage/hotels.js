'use strict';

const db = require('./db');

function toHotel(row) {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    timezone: row.timezone,
    defaultLanguage: row.default_language,
    phoneNumber: row.phone_number,
    frontDeskNumber: row.front_desk_number,
    frontDeskHours: row.front_desk_hours,
    dutyManagerPhone: row.duty_manager_phone,
    checkInTime: row.check_in_time,
    checkOutTime: row.check_out_time,
    restaurantName: row.restaurant_name,
    restaurantHours: row.restaurant_hours,
    guestServicesName: row.guest_services_name,
    pmsPropertyId: row.pms_property_id,
    conciergeEnabled: row.concierge_enabled,
    fallbackGreetingPath: row.fallback_greeting_path,
  };
}

/**
 * A hotel by id. Throws when it does not exist.
 * @param {string} hotelId
 * @returns {Promise<object>}
 */
async function findById(hotelId) {
  const { rows } = await db.query('SELECT * FROM hotels WHERE id = $1', [hotelId]);
  if (rows.length === 0) throw new Error(`Unknown hotel ${hotelId}`);
  return toHotel(rows[0]);
}

/**
 * The hotel that owns a phone number (the number the guest dialled), or null.
 * @param {string} phoneNumber  E.164
 * @returns {Promise<object|null>}
 */
async function findByPhoneNumber(phoneNumber) {
  const { rows } = await db.query('SELECT * FROM hotels WHERE phone_number = $1', [normalizePhone(phoneNumber)]);
  return rows.length ? toHotel(rows[0]) : null;
}

/**
 * The guest calling from a phone number, with their current or next stay at this hotel, or null.
 * @param {string} hotelId
 * @param {string} phone
 * @returns {Promise<object|null>}
 */
async function findGuestByPhone(hotelId, phone) {
  const { rows } = await db.query(
    `SELECT g.id, g.first_name, g.last_name, g.phone, g.preferred_language,
            s.room_number, s.arrival_date, s.departure_date
       FROM guests g
       LEFT JOIN stays s ON s.guest_id = g.id AND s.hotel_id = $1 AND s.departure_date >= CURRENT_DATE
      WHERE g.phone = $2
      ORDER BY s.arrival_date
      LIMIT 1`,
    [hotelId, normalizePhone(phone)],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  const inHouse = row.arrival_date !== null && new Date(row.arrival_date) <= new Date();
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    preferredLanguage: row.preferred_language,
    currentStay: inHouse ? { roomNumber: row.room_number, departureDate: row.departure_date } : null,
    nextArrivalDate: inHouse ? null : row.arrival_date,
  };
}

/**
 * Tonight's free-text notes for the concierge, written by hotel staff in the dashboard. Empty
 * when there are none.
 * @param {string} hotelId
 * @returns {Promise<string>}
 */
async function getConciergeNotes(hotelId) {
  const { rows } = await db.query('SELECT concierge_notes FROM hotels WHERE id = $1', [hotelId]);
  return (rows[0]?.concierge_notes ?? '').trim();
}

/**
 * Replaces the concierge notes for a hotel.
 * @param {string} hotelId
 * @param {string} notes
 */
async function setConciergeNotes(hotelId, notes) {
  await db.query('UPDATE hotels SET concierge_notes = $2, updated_at = now() WHERE id = $1', [hotelId, notes]);
}

/**
 * Updates the fields the app itself manages.
 * @param {string} hotelId
 * @param {{ fallbackGreetingPath?: string }} fields
 */
async function update(hotelId, { fallbackGreetingPath }) {
  await db.query('UPDATE hotels SET fallback_greeting_path = $2, updated_at = now() WHERE id = $1', [hotelId, fallbackGreetingPath]);
}

function normalizePhone(phone) {
  const digits = String(phone ?? '').replace(/[^\d+]/g, '');
  return digits.startsWith('+') ? digits : `+1${digits}`;
}

module.exports = { findById, findByPhoneNumber, findGuestByPhone, getConciergeNotes, setConciergeNotes, update };
