'use strict';

const calls = require('../storage/calls');
const hotels = require('../storage/hotels');
const logger = require('../logger');
const telephony = require('../services/telephony');
const { pickLanguage } = require('../i18n');
const { ConciergeSession } = require('./concierge-session');

/**
 * Handles one Twilio Media Stream connection (wss://<host>/media-stream) for the life of a call:
 * reads the stream's start parameters, starts the concierge session and relays audio both ways.
 * @param {import('ws').WebSocket} twilioSocket
 */
function handleMediaStream(twilioSocket) {
  let streamSid = null;
  let session = null;

  const sendToTwilio = (message) => {
    if (twilioSocket.readyState === twilioSocket.OPEN) twilioSocket.send(JSON.stringify(message));
  };
  const phone = {
    sendAudio: (payload) => sendToTwilio({ event: 'media', streamSid, media: { payload } }),
    clearAudio: () => sendToTwilio({ event: 'clear', streamSid }),
    mark: (name) => sendToTwilio({ event: 'mark', streamSid, mark: { name } }),
    hangUp: () => telephony.hangUp(session.callSid),
  };

  twilioSocket.on('message', async (raw) => {
    const message = JSON.parse(raw.toString());
    try {
      switch (message.event) {
        case 'start':
          streamSid = message.start.streamSid;
          session = await startConciergeSession(message.start, phone);
          break;
        case 'media':
          session?.appendAudio(message.media.payload, Number(message.media.timestamp));
          break;
        case 'mark':
          session?.onPlaybackMark(message.mark.name);
          break;
        case 'stop':
          session?.stop();
          break;
        default:
          break;
      }
    } catch (error) {
      logger.error({ err: error, streamSid }, 'media stream message failed');
      twilioSocket.close();
    }
  });

  twilioSocket.on('close', () => session?.stop());
}

/**
 * Looks up the hotel and the caller, records the call and opens the concierge session.
 * @param {{ callSid: string, customParameters: { hotelId: string, from: string } }} start
 * @param {object} phone  audio and call controls for the Twilio side
 * @returns {Promise<ConciergeSession>}
 */
async function startConciergeSession({ callSid, customParameters }, phone) {
  const { hotelId, from } = customParameters;
  const hotel = await hotels.findById(hotelId);
  const caller = await hotels.findGuestByPhone(hotelId, from);
  const language = pickLanguage({ callerLanguage: caller?.preferredLanguage, hotelLanguage: hotel.defaultLanguage });

  await calls.create({ callSid, hotelId, from, guestId: caller?.id ?? null, language });
  await telephony.startRecording(callSid);

  const session = new ConciergeSession({ callSid, hotel, caller, language, phone });
  session.start();
  logger.info({ callSid, hotelId, language, knownCaller: Boolean(caller) }, 'concierge session started');
  return session;
}

module.exports = { handleMediaStream };
