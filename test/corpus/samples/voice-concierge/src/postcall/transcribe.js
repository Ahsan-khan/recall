'use strict';

const { toFile } = require('openai');
const config = require('../config');
const calls = require('../storage/calls');
const hotels = require('../storage/hotels');
const telephony = require('../services/telephony');
const { getOpenAI } = require('../ai/client');

// The transcription model reads the prompt as the text that came just before the audio, so this
// is written like the start of a transcript and uses the spellings we want back.
const TRANSCRIPTION_CONTEXT = 'A phone call to a hotel concierge line. The guest and the concierge talk about reservations, late checkout, early check-in, the folio, incidentals, turndown service, rollaway beds, cribs, valet parking, and room numbers such as 214 or 1102.';

/**
 * Transcribes a finished call's recording and saves the transcript on the call record.
 * @param {string} callSid
 * @returns {Promise<string>} the transcript
 */
async function transcribeCall(callSid) {
  const call = await calls.get(callSid);
  const hotel = await hotels.findById(call.hotelId);
  const audio = await telephony.downloadRecording(call.recordingUrl);

  const prompt = TRANSCRIPTION_CONTEXT + ` Names that may come up: ${namesOnCall(hotel, call)}.`;
  const transcription = await getOpenAI().audio.transcriptions.create({
    file: await toFile(audio, `${callSid}.wav`, { type: 'audio/wav' }),
    model: config.models.transcription,
    language: call.language,
    prompt,
  });

  await calls.update(callSid, { transcript: transcription.text });
  return transcription.text;
}

function namesOnCall(hotel, call) {
  return [hotel.name, hotel.restaurantName, call.guestName].filter(Boolean).join(', ');
}

module.exports = { transcribeCall };
