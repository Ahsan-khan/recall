'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const calls = require('../src/storage/calls');
const hotels = require('../src/storage/hotels');
const jobs = require('../src/services/jobs');
const { createApp } = require('../src/server');
const { HOTEL } = require('./helpers/fakes');

test('an incoming call is connected to the media stream, with the hotel and the caller', async (t) => {
  t.mock.method(hotels, 'findByPhoneNumber', async () => HOTEL);

  const response = await request(createApp())
    .post('/voice/incoming')
    .type('form')
    .send({ CallSid: 'CA0001', From: '+12075550123', To: HOTEL.phoneNumber });

  assert.equal(response.status, 200);
  assert.match(response.text, /<Connect><Stream url="wss:\/\/[^"]+\/media-stream">/);
  assert.match(response.text, /<Parameter name="hotelId" value="hotel_alder_finch"\/>/);
  assert.match(response.text, /<Parameter name="from" value="\+12075550123"\/>/);
});

test('a hotel with the concierge switched off sends callers to voicemail', async (t) => {
  t.mock.method(hotels, 'findByPhoneNumber', async () => ({ ...HOTEL, conciergeEnabled: false, fallbackGreetingPath: '/media/fallback.wav' }));

  const response = await request(createApp())
    .post('/voice/incoming')
    .type('form')
    .send({ CallSid: 'CA0002', From: '+12075550123', To: HOTEL.phoneNumber });

  assert.match(response.text, /<Play>https:\/\/[^<]+\/media\/fallback\.wav<\/Play>/);
  assert.match(response.text, /<Record maxLength="120"/);
});

test('a finished recording queues post-call processing', async (t) => {
  const setRecording = t.mock.method(calls, 'setRecording', async () => {});
  const enqueue = t.mock.method(jobs, 'enqueuePostCall', async () => {});

  const response = await request(createApp())
    .post('/voice/recording')
    .type('form')
    .send({ CallSid: 'CA0001', RecordingUrl: 'https://api.twilio.com/recordings/RE0001', RecordingStatus: 'completed', RecordingDuration: '184' });

  assert.equal(response.status, 204);
  assert.deepEqual(setRecording.mock.calls[0].arguments, ['CA0001', { recordingUrl: 'https://api.twilio.com/recordings/RE0001', durationSeconds: 184 }]);
  assert.deepEqual(enqueue.mock.calls[0].arguments, ['CA0001']);
});
