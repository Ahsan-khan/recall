'use strict';

const dedent = require('dedent');
const config = require('../config');
const calls = require('../storage/calls');
const crm = require('../services/crm');
const { getOpenAI } = require('../ai/client');
const { withPrivacyRules } = require('../prompts');

const CRM_INSTRUCTIONS = dedent`
  You turn a call to a hotel's concierge line into a structured note for the guest's CRM profile. Staff read these notes on the guest's later stays, so record what will still matter then.

  How to fill the fields:
  - preferences: lasting likes and needs worth remembering next time, such as a feather-free pillow, a high floor or a food allergy. Not one-off requests.
  - requests: every request made on this call, each with its outcome as the staff summary states it.
  - sentiment: the caller's mood at the end of the call, not at the start.
  - follow_up_needed: true only when someone on the staff still has to act.

  Record only what the caller said or clearly confirmed. Leave a text field empty, and a list empty, when the call does not say. Write values as short phrases in English, whatever language the call was in.
`;

/** The note's JSON schema. The CRM rejects notes that do not match it. */
const CRM_NOTE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['guest_name', 'room_number', 'preferences', 'requests', 'sentiment', 'follow_up_needed'],
  properties: {
    guest_name: { type: 'string', description: 'Full name as the caller gave it, or empty.' },
    room_number: { type: 'string', description: 'Room number, or empty.' },
    preferences: { type: 'array', items: { type: 'string' } },
    requests: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['request', 'outcome'],
        properties: {
          request: { type: 'string' },
          outcome: { type: 'string', enum: ['done', 'in_progress', 'declined', 'passed_to_staff'] },
        },
      },
    },
    sentiment: { type: 'string', enum: ['happy', 'neutral', 'frustrated', 'angry'] },
    follow_up_needed: { type: 'boolean' },
  },
};

/**
 * Extracts the structured CRM note for a summarized call, saves it, and adds it to the guest's
 * CRM profile when the caller is a known guest.
 * @param {string} callSid
 * @returns {Promise<object>} the note
 */
async function extractCrmNote(callSid) {
  const call = await calls.get(callSid);
  const response = await getOpenAI().responses.create({
    model: config.models.extraction,
    instructions: withPrivacyRules(CRM_INSTRUCTIONS),
    input: [
      { role: 'user', content: `Staff summary of the call:\n${call.summary}` },
      { role: 'user', content: `Full transcript:\n${call.transcript}` },
    ],
    text: {
      format: { type: 'json_schema', name: 'crm_call_note', schema: CRM_NOTE_SCHEMA, strict: true },
    },
  });

  const note = JSON.parse(response.output_text);
  await calls.update(callSid, { crmNote: note });
  if (call.guestId) await crm.upsertCallNote(call.guestId, { callSid, ...note });
  return note;
}

module.exports = { extractCrmNote, CRM_NOTE_SCHEMA };
