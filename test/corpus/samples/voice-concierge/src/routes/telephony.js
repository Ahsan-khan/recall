'use strict';

const express = require('express');
const twilio = require('twilio');
const config = require('../config');
const logger = require('../logger');
const calls = require('../storage/calls');
const hotels = require('../storage/hotels');
const jobs = require('../services/jobs');

const { VoiceResponse } = twilio.twiml;
const router = express.Router();

// Twilio signs every webhook; unsigned requests are rejected in production.
router.use(twilio.webhook({ validate: config.twilio.validateSignatures }));

/** A call to one of our hotels' numbers: connect it to the concierge, or to voicemail. */
router.post('/incoming', async (req, res, next) => {
  try {
    const hotel = await hotels.findByPhoneNumber(req.body.To);
    const twiml = new VoiceResponse();
    if (!hotel) {
      twiml.say('Sorry, this number is not in service.');
      twiml.hangup();
    } else if (!hotel.conciergeEnabled) {
      takeVoicemail(twiml, hotel);
    } else {
      const stream = twiml.connect().stream({ url: `wss://${config.publicHost}/media-stream` });
      stream.parameter({ name: 'hotelId', value: hotel.id });
      stream.parameter({ name: 'from', value: req.body.From });
    }
    res.type('text/xml').send(twiml.toString());
  } catch (error) {
    next(error);
  }
});

/** Call progress from Twilio: keep the call's final status and length. */
router.post('/status', async (req, res, next) => {
  try {
    const { CallSid: callSid, CallStatus: status, CallDuration: duration } = req.body;
    if (['completed', 'busy', 'failed', 'no-answer'].includes(status)) {
      await calls.update(callSid, { status, durationSeconds: Number(duration) || 0 });
    }
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
});

/** A recording is ready: save where it is and queue the post-call processing. */
router.post('/recording', async (req, res, next) => {
  try {
    const { CallSid: callSid, RecordingUrl: recordingUrl, RecordingStatus: status, RecordingDuration: duration } = req.body;
    if (status === 'completed') {
      await calls.setRecording(callSid, { recordingUrl, durationSeconds: Number(duration) || 0 });
      await jobs.enqueuePostCall(callSid);
      logger.info({ callSid }, 'post-call processing queued');
    }
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
});

/** A transferred call ended: if nobody at the front desk answered, take a message instead. */
router.post('/transfer-status', async (req, res, next) => {
  try {
    const twiml = new VoiceResponse();
    if (req.body.DialCallStatus !== 'completed') {
      const hotel = await hotels.findByPhoneNumber(req.body.To);
      takeVoicemail(twiml, hotel);
    }
    res.type('text/xml').send(twiml.toString());
  } catch (error) {
    next(error);
  }
});

function takeVoicemail(twiml, hotel) {
  if (hotel?.fallbackGreetingPath) {
    twiml.play(`https://${config.publicHost}${hotel.fallbackGreetingPath}`);
  } else {
    twiml.say('Please leave your name, your room number and your message after the tone.');
  }
  twiml.record({ maxLength: 120, playBeep: true, recordingStatusCallback: `https://${config.publicHost}/voice/recording` });
}

module.exports = router;
