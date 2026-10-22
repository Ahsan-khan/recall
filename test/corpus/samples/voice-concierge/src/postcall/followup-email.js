'use strict';

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const calls = require('../storage/calls');
const hotels = require('../storage/hotels');
const { complete } = require('../ai/llm');
const { languageName } = require('../i18n');

const FOLLOW_UP_GUIDE = fs.readFileSync(path.join(__dirname, '..', '..', 'prompts', 'followup-email.md'), 'utf8');

/**
 * Drafts the follow-up email for a processed call. Staff review and send every draft from the
 * dashboard; nothing here emails a guest.
 * @param {string} callSid
 * @returns {Promise<string|null>} the draft, or null when the guest has no email address on file
 */
async function draftFollowUpEmail(callSid) {
  const call = await calls.get(callSid);
  if (!call.guestEmail) return null;
  const hotel = await hotels.findById(call.hotelId);

  const draft = await complete({
    system: FOLLOW_UP_GUIDE + '\n' + config.promptFragments.brandVoice,
    prompt: [
      `Hotel: ${hotel.name}, ${hotel.city}`,
      `Sign the email from: ${hotel.guestServicesName}, Guest Services`,
      `Guest: ${call.guestName}`,
      `Language of the call: ${languageName(call.language)}`,
      `Staff summary of the call:\n${call.summary}`,
      `Open items from the CRM note:\n${formatOpenItems(call.crmNote)}`,
    ].join('\n\n'),
    temperature: 0.6,
  });

  await calls.update(callSid, { followUpDraft: draft });
  return draft;
}

function formatOpenItems(note) {
  const open = (note?.requests ?? []).filter((item) => item.outcome !== 'done');
  if (open.length === 0) return 'None.';
  return open.map((item) => `- ${item.request} (${item.outcome.replace(/_/g, ' ')})`).join('\n');
}

module.exports = { draftFollowUpEmail };
