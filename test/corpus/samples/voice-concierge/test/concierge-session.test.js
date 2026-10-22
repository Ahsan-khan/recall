'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const calls = require('../src/storage/calls');
const hotels = require('../src/storage/hotels');
const tools = require('../src/realtime/tools');
const { ConciergeSession } = require('../src/realtime/concierge-session');
const { FakeSocket, fakePhone, HOTEL, GUEST } = require('./helpers/fakes');

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Starts a session against a fake Realtime socket and lets its opening events go out. */
async function openSession(t, { notes = '', caller = GUEST, language = 'en' } = {}) {
  t.mock.method(hotels, 'getConciergeNotes', async () => notes);
  t.mock.method(calls, 'appendTurn', async () => {});
  const socket = new FakeSocket();
  const phone = fakePhone();
  const session = new ConciergeSession({ callSid: 'CA0001', hotel: HOTEL, caller, language, phone, openSocket: () => socket });
  session.start();
  t.after(() => session.stop());
  socket.emit('open');
  await settle();
  return { session, socket, phone };
}

test('configures the session, shares the hotel context, then greets', async (t) => {
  const { socket } = await openSession(t);

  assert.deepEqual(socket.sent.map((event) => event.type), ['session.update', 'conversation.item.create', 'response.create']);
  const [update, context, greeting] = socket.sent;
  assert.match(update.session.instructions, /^# Role and objective\n/);
  assert.match(update.session.instructions, /\n# Language\nSpeak English with this caller\./);
  assert.deepEqual(update.session.tools.map((tool) => tool.name), [
    'lookup_reservation', 'request_housekeeping', 'book_restaurant_table', 'transfer_to_front_desk', 'end_call',
  ]);
  assert.match(context.item.content[0].text, /^Hotel context for this call/);
  assert.match(context.item.content[0].text, /\nCaller: Dana Whitfield, matched by phone number, staying in room 412/);
  assert.match(greeting.response.instructions, /"Thank you for calling The Alder and Finch Hotel\./);
});

test('speaks Spanish with a Spanish-speaking caller', async (t) => {
  const { socket } = await openSession(t, { language: 'es', caller: null });

  const [update, context, greeting] = socket.sent;
  assert.match(update.session.instructions, /Speak Spanish with this caller/);
  assert.match(context.item.content[0].text, /Caller: Unknown number\./);
  assert.match(greeting.response.instructions, /^Open the call in Spanish\./);
  assert.match(greeting.response.instructions, /Gracias por llamar a The Alder and Finch Hotel/);
});

test('passes on tonight\'s staff notes when the hotel has written some', async (t) => {
  const { socket } = await openSession(t, { notes: 'The pool is closed until Friday for repairs.' });

  const items = socket.sentOfType('conversation.item.create');
  assert.equal(items.length, 2);
  assert.match(items[1].item.content[0].text, /pool is closed until Friday/);
});

test('returns a tool result, then lets the model continue once its response is done', async (t) => {
  const { socket } = await openSession(t);
  t.mock.method(tools, 'runTool', async () => ({ ok: true, ticket_id: 'HK-1042', expected_minutes: 15 }));
  socket.sent.length = 0;

  socket.serverSends({
    type: 'response.function_call_arguments.done',
    call_id: 'call_7',
    name: 'request_housekeeping',
    arguments: '{"room_number":"412","items":["2 bath towels"]}',
  });
  await settle();
  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].item.call_id, 'call_7');
  assert.deepEqual(JSON.parse(socket.sent[0].item.output), { ok: true, ticket_id: 'HK-1042', expected_minutes: 15 });

  socket.serverSends({ type: 'response.done', response: { status: 'completed' } });
  assert.deepEqual(socket.sent.map((event) => event.type), ['conversation.item.create', 'response.create']);
});

test('says goodbye with tools off, and hangs up only after Twilio has played it', async (t) => {
  const { session, socket, phone } = await openSession(t);
  socket.serverSends({ type: 'response.done', response: { status: 'completed' } });

  session.sayGoodbye();
  assert.equal(socket.sent.at(-1).response.tool_choice, 'none');
  assert.equal(phone.hungUp, false);

  socket.serverSends({ type: 'response.done', response: { status: 'completed' } });
  assert.equal(phone.marks.at(-1), 'goodbye-played');
  session.onPlaybackMark('goodbye-played');
  await settle();
  assert.equal(phone.hungUp, true);
});
