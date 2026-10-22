'use strict';

const config = require('../config');

// A thin client for the hotels' property management system (reservations, housekeeping and the
// restaurant book). Every hotel is one property in the PMS.

async function pmsRequest(method, pathname, body) {
  const response = await fetch(`${config.pms.baseUrl}${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${config.pms.apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`PMS ${method} ${pathname} failed with HTTP ${response.status}`);
  return response.json();
}

/**
 * The reservation matching a last name and arrival date, or null.
 * @param {string} propertyId
 * @param {{ lastName: string, arrivalDate: string }} search
 * @returns {Promise<object|null>}
 */
async function findReservation(propertyId, { lastName, arrivalDate }) {
  const query = new URLSearchParams({ last_name: lastName, arrival_date: arrivalDate, status: 'reserved,in_house' });
  const result = await pmsRequest('GET', `/properties/${propertyId}/reservations?${query}`);
  return result?.reservations?.[0] ?? null;
}

/**
 * Opens a housekeeping ticket for a room.
 * @param {string} propertyId
 * @param {{ roomNumber: string, items: string[], notes: string, source: string, callSid: string }} request
 * @returns {Promise<{ id: string, etaMinutes: number }>}
 */
async function createHousekeepingRequest(propertyId, request) {
  return pmsRequest('POST', `/properties/${propertyId}/housekeeping/requests`, request);
}

/**
 * Books a table at the hotel restaurant. When the slot is taken, the PMS offers alternatives.
 * @param {string} propertyId
 * @param {object} booking
 * @returns {Promise<{ confirmed: boolean, id?: string, alternatives?: string[] }>}
 */
async function bookTable(propertyId, booking) {
  return pmsRequest('POST', `/properties/${propertyId}/restaurant/bookings`, booking);
}

module.exports = { findReservation, createHousekeepingRequest, bookTable };
