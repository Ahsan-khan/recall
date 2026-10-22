'use strict';

const twilio = require('twilio');
const config = require('../config');

let client = null;

function rest() {
  client ??= twilio(config.twilio.accountSid, config.twilio.authToken);
  return client;
}

/**
 * Starts a two-channel recording of a live call. Twilio posts to /voice/recording when it is ready.
 * @param {string} callSid
 */
async function startRecording(callSid) {
  await rest().calls(callSid).recordings.create({
    recordingChannels: 'dual',
    recordingStatusCallback: `https://${config.publicHost}/voice/recording`,
    recordingStatusCallbackEvent: ['completed'],
  });
}

/**
 * Moves a live call to the front desk. If nobody answers, /voice/transfer-status takes a message.
 * @param {string} callSid
 * @param {string} frontDeskNumber  E.164
 */
async function transferCall(callSid, frontDeskNumber) {
  const twiml = new twilio.twiml.VoiceResponse();
  twiml.dial({ timeout: 25, action: `https://${config.publicHost}/voice/transfer-status` }, frontDeskNumber);
  await rest().calls(callSid).update({ twiml: twiml.toString() });
}

/**
 * Ends a live call.
 * @param {string} callSid
 */
async function hangUp(callSid) {
  await rest().calls(callSid).update({ status: 'completed' });
}

/**
 * Downloads a finished recording as WAV.
 * @param {string} recordingUrl  the RecordingUrl Twilio posted
 * @returns {Promise<Buffer>}
 */
async function downloadRecording(recordingUrl) {
  const auth = Buffer.from(`${config.twilio.accountSid}:${config.twilio.authToken}`).toString('base64');
  const response = await fetch(`${recordingUrl}.wav`, { headers: { Authorization: `Basic ${auth}` } });
  if (!response.ok) throw new Error(`Recording download failed with HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Sends a text message from the hotel line.
 * @param {string} to  E.164
 * @param {string} body
 */
async function sendSms(to, body) {
  await rest().messages.create({ to, from: config.twilio.smsFrom, body });
}

module.exports = { startRecording, transferCall, hangUp, downloadRecording, sendSms };
