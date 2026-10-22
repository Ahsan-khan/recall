'use strict';

const calls = require('../storage/calls');
const hotels = require('../storage/hotels');
const logger = require('../logger');
const telephony = require('../services/telephony');
const { complete } = require('../ai/llm');

const ALERT_SYSTEM = 'You write SMS alerts to a hotel duty manager about a call the AI concierge has escalated. Write one message under 300 characters: what happened, the room number if known, and what the caller needs now. Start with "URGENT:" only for emergencies. Plain text, with no greeting and no sign-off.';

/**
 * Texts the hotel's duty manager about an escalated call (a complaint or an emergency), so a
 * person can step in while the call is being transferred.
 * @param {string} callSid
 * @returns {Promise<void>}
 */
async function alertDutyManager(callSid) {
  const call = await calls.get(callSid);
  const hotel = await hotels.findById(call.hotelId);
  if (!hotel.dutyManagerPhone) {
    logger.warn({ callSid, hotelId: hotel.id }, 'no duty manager phone on file; alert skipped');
    return;
  }

  const message = await complete({
    system: ALERT_SYSTEM,
    prompt: `Escalation reason: ${call.escalation.reason}\nConcierge's note: ${call.escalation.note}\nRoom: ${call.roomNumber ?? 'not given'}\nWhat the caller said last:\n${recentGuestLines(call.turns)}`,
    maxTokens: 120,
    temperature: 0.2,
  });

  await telephony.sendSms(hotel.dutyManagerPhone, message);
}

function recentGuestLines(turns = []) {
  return turns
    .filter((turn) => turn.speaker === 'guest')
    .slice(-4)
    .map((turn) => `- ${turn.text}`)
    .join('\n');
}

module.exports = { alertDutyManager };
