'use strict';

const dedent = require('dedent');
const config = require('../config');
const calls = require('../storage/calls');
const { getOpenAI } = require('../ai/client');
const { languageName } = require('../i18n');
const { withPrivacyRules, SUMMARY_EXAMPLE } = require('../prompts');

const SUMMARY_SYSTEM = dedent`
  You write the internal summary of a call to a hotel's concierge line. The morning front-desk team reads it before their shift, so write for a busy colleague, not for the guest.

  Layout:
  - First line: the caller's name (or "Unknown caller"), the room number if one was given, and the reasons for the call in a few words.
  - Then one bullet per request: what the caller asked for, what the concierge did, and whether it is done or still open.
  - Last line: "Follow-up:" and the one thing the staff most needs to do next, or "Follow-up: none".

  Rules:
  - Stay under 120 words.
  - Quote the caller's own words for complaints.
  - Report what happened. No apologies, no opinions, no advice to the staff.
  - If part of the recording is cut off or unclear, say which part instead of guessing.
`;

/**
 * Writes the staff summary of a transcribed call and saves it on the call record.
 * @param {string} callSid
 * @returns {Promise<string>} the summary
 */
async function summarizeCall(callSid) {
  const call = await calls.get(callSid);
  if (!call.transcript) throw new Error(`Call ${callSid} has no transcript yet`);

  const messages = [{ role: 'system', content: withPrivacyRules(SUMMARY_SYSTEM) }];
  messages.push({ role: 'user', content: SUMMARY_EXAMPLE.transcript });
  messages.push({ role: 'assistant', content: SUMMARY_EXAMPLE.summary });
  messages.push({
    role: 'user',
    content: `Summarize this call (${call.durationSeconds} seconds, in ${languageName(call.language)}).\n\nTranscript:\n${call.transcript}`,
  });

  const completion = await getOpenAI().chat.completions.create({
    model: config.models.text,
    temperature: 0.2,
    messages,
  });
  const summary = completion.choices[0].message.content.trim();
  await calls.update(callSid, { summary });
  return summary;
}

module.exports = { summarizeCall };
