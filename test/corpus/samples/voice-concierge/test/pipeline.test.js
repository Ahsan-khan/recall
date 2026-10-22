'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const calls = require('../src/storage/calls');
const hotels = require('../src/storage/hotels');
const crm = require('../src/services/crm');
const telephony = require('../src/services/telephony');
const { setOpenAIForTests } = require('../src/ai/client');
const { runPostCallPipeline } = require('../src/postcall/pipeline');
const { fakeOpenAI, HOTEL, CALL } = require('./helpers/fakes');

const TRANSCRIPT = [
  'Concierge: Thank you for calling The Alder and Finch Hotel. This is the concierge line. How can I help you?',
  'Guest: Hi, could I get two more bath towels in room 412?',
  'Concierge: Of course. I have asked housekeeping to bring two bath towels to room 412.',
  'Guest: Great, thank you. Bye.',
].join('\n');

const CRM_NOTE = {
  guest_name: 'Dana Whitfield',
  room_number: '412',
  preferences: [],
  requests: [{ request: 'Two bath towels', outcome: 'done' }],
  sentiment: 'happy',
  follow_up_needed: false,
};

/** Fakes the OpenAI client, the stores and the outside services for one pipeline run. */
function setUp(t, { call = CALL, done = [] } = {}) {
  const openai = fakeOpenAI({ transcript: TRANSCRIPT, chat: 'Dana Whitfield, room 412: towels.', responses: JSON.stringify(CRM_NOTE) });
  setOpenAIForTests(openai);
  t.after(() => setOpenAIForTests(null));

  // An in-memory call store, so each step sees what the steps before it saved.
  const store = new Map([[call.callSid, { ...call }]]);
  t.mock.method(calls, 'get', async (callSid) => ({ ...store.get(callSid) }));
  t.mock.method(calls, 'update', async (callSid, fields) => {
    store.set(callSid, { ...store.get(callSid), ...fields });
  });
  t.mock.method(calls, 'completedSteps', async () => new Set(done));
  t.mock.method(hotels, 'findById', async () => HOTEL);
  t.mock.method(telephony, 'downloadRecording', async () => Buffer.from('RIFF0000WAVEfmt '));
  const upsert = t.mock.method(crm, 'upsertCallNote', async () => ({ id: 'note_1' }));
  return { openai, store, upsert };
}

test('runs the four steps in order and saves what each one produces', async (t) => {
  const { openai, store, upsert } = setUp(t);

  await runPostCallPipeline(CALL.callSid);

  assert.deepEqual(openai.requests.map((request) => request.api), ['transcriptions', 'chat', 'responses', 'chat']);
  const [transcription, summary, extraction, email] = openai.requests.map((request) => request.body);
  assert.match(transcription.prompt, /Names that may come up: The Alder and Finch Hotel, Finch Kitchen, Dana Whitfield\.$/);
  assert.equal(summary.messages.length, 4);
  assert.match(summary.messages[3].content, /\nTranscript:\nConcierge: Thank you for calling/);
  assert.equal(extraction.text.format.name, 'crm_call_note');
  assert.match(email.messages[1].content, /Sign the email from: Maya Ortiz, Guest Services/);

  const saved = store.get(CALL.callSid);
  assert.equal(saved.transcript, TRANSCRIPT);
  assert.deepEqual(saved.crmNote, CRM_NOTE);
  assert.ok(saved.followUpDraft);
  assert.equal(upsert.mock.callCount(), 1);
});

test('does not draft an email when the guest has no email address', async (t) => {
  const { openai, store } = setUp(t, { call: { ...CALL, guestEmail: null } });

  await runPostCallPipeline(CALL.callSid);

  assert.deepEqual(openai.requests.map((request) => request.api), ['transcriptions', 'chat', 'responses']);
  assert.equal(store.get(CALL.callSid).followUpDraft, null);
});

test('a retried job starts at the first step that has not finished', async (t) => {
  const call = { ...CALL, transcript: TRANSCRIPT, summary: 'Dana Whitfield, room 412: towels.' };
  const { openai } = setUp(t, { call, done: ['transcript', 'summary'] });

  await runPostCallPipeline(CALL.callSid);

  assert.deepEqual(openai.requests.map((request) => request.api), ['responses', 'chat']);
});
