'use strict';

const dedent = require('dedent');
const config = require('../config');

/**
 * Appends the shared privacy rules to a system prompt. Every prompt that reads a call transcript
 * goes through here, so the rules read the same everywhere.
 * @param {string} instructions
 * @returns {string}
 */
const withPrivacyRules = (instructions) => instructions + '\n\n' + config.promptFragments.privacy;

/**
 * A worked example for the call summary prompt: a short call and the summary we want for it.
 * Keep it realistic; the model copies its length and layout.
 */
const SUMMARY_EXAMPLE = {
  transcript: dedent`
    Concierge: Thank you for calling the Alder and Finch Hotel. This is the concierge line. How can I help you?
    Guest: Hi, it's Dana Whitfield in room 412. The heating isn't working and it's freezing in here.
    Concierge: I'm sorry, Ms. Whitfield. I've asked engineering to come up to room 412, and housekeeping is bringing two extra blankets while you wait.
    Guest: Thanks. Can I also get a late checkout tomorrow? My flight isn't until six.
    Concierge: I can't confirm that myself, but I've asked for a 2 p.m. checkout, and the front desk will call you by 9 tomorrow morning.
    Guest: Okay, that's fine.
  `,
  summary: dedent`
    Dana Whitfield, room 412: heating not working; late checkout request.
    - Heating: guest said "it's freezing in here". Engineering sent to room 412; two extra blankets on the way from housekeeping. Open until engineering confirms the fix.
    - Late checkout: asked for 2 p.m. (flight at 6 p.m.). Not confirmed yet; the front desk is to call the guest by 9 a.m.
    Follow-up: confirm the late checkout with the guest by 9 a.m.
  `,
};

module.exports = { withPrivacyRules, SUMMARY_EXAMPLE };
