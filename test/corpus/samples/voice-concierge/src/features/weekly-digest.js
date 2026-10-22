'use strict';

const dedent = require('dedent');
const { ChatPromptTemplate } = require('@langchain/core/prompts');
const { StringOutputParser } = require('@langchain/core/output_parsers');
const { ChatOpenAI } = require('@langchain/openai');
const config = require('../config');
const calls = require('../storage/calls');
const hotels = require('../storage/hotels');

const DIGEST_SYSTEM = dedent`
  You write the weekly concierge report for a hotel's general manager. You get one line per call, taken from the staff summaries of the week.

  Write three short sections with these headings:
  What guests asked for: the five most common requests, with counts.
  What went wrong: complaints and failed requests, most serious first, with room numbers.
  Worth a look: patterns the manager could act on, such as the same problem in one room twice, or requests the hotel keeps turning down.

  Use only what the call lines say. Stay under 250 words. No introduction and no closing remarks.
`;

const DIGEST_REQUEST = dedent`
  Hotel: {hotelName}
  Week starting: {weekStart}
  Calls answered by the concierge: {callCount}
  Calls transferred to the front desk: {transferCount}

  Call lines:
  {callLines}
`;

// The ops team edits this report's wording, so it stays a LangChain template with named variables.
const digestPrompt = ChatPromptTemplate.fromMessages([
  ['system', DIGEST_SYSTEM],
  ['human', DIGEST_REQUEST],
]);

let digestChain = null;

/**
 * Writes the weekly concierge report for one hotel.
 * @param {string} hotelId
 * @param {Date} weekStart  the Monday the week starts on
 * @returns {Promise<string>}
 */
async function buildWeeklyDigest(hotelId, weekStart) {
  const hotel = await hotels.findById(hotelId);
  const week = await calls.listForWeek(hotelId, weekStart);
  digestChain ??= digestPrompt
    .pipe(new ChatOpenAI({ model: config.models.text, temperature: 0.3 }))
    .pipe(new StringOutputParser());

  return digestChain.invoke({
    hotelName: hotel.name,
    weekStart: weekStart.toISOString().slice(0, 10),
    callCount: String(week.length),
    transferCount: String(week.filter((call) => call.transferred).length),
    callLines: week.map((call) => `- ${firstLine(call.summary)}`).join('\n') || '(no calls this week)',
  });
}

function firstLine(text) {
  return String(text ?? '').split('\n')[0];
}

module.exports = { buildWeeklyDigest };
