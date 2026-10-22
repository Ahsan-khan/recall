'use strict';

const { EventEmitter } = require('node:events');

/** Stands in for a `ws` WebSocket: records what the code sends; a test plays the server's side. */
class FakeSocket extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1; // WebSocket.OPEN
    this.sent = [];
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.readyState = 3; // WebSocket.CLOSED
    this.emit('close');
  }

  /** Delivers one server event to the code under test. */
  serverSends(event) {
    this.emit('message', Buffer.from(JSON.stringify(event)));
  }

  sentOfType(type) {
    return this.sent.filter((event) => event.type === type);
  }
}

/** Records what a session plays to the caller and whether it hung up. */
function fakePhone() {
  const phone = { audio: [], marks: [], cleared: 0, hungUp: false };
  phone.sendAudio = (payload) => phone.audio.push(payload);
  phone.clearAudio = () => {
    phone.cleared += 1;
  };
  phone.mark = (name) => phone.marks.push(name);
  phone.hangUp = async () => {
    phone.hungUp = true;
  };
  return phone;
}

/**
 * A fake OpenAI client with the endpoints the app uses. Each one records the request body and
 * returns a canned reply.
 * @param {{ transcript?: string, chat?: string, responses?: string }} [replies]
 */
function fakeOpenAI(replies = {}) {
  const requests = [];
  const endpoint = (api, reply) => async (body) => {
    requests.push({ api, body });
    return reply;
  };
  return {
    requests,
    audio: {
      transcriptions: { create: endpoint('transcriptions', { text: replies.transcript ?? '' }) },
      speech: { create: endpoint('speech', { arrayBuffer: async () => new ArrayBuffer(0) }) },
    },
    chat: {
      completions: {
        create: endpoint('chat', { choices: [{ message: { content: replies.chat ?? '' } }], usage: {} }),
      },
    },
    responses: { create: endpoint('responses', { output_text: replies.responses ?? '{}' }) },
  };
}

const HOTEL = {
  id: 'hotel_alder_finch',
  name: 'The Alder and Finch Hotel',
  city: 'Portland, Maine',
  timezone: 'America/New_York',
  defaultLanguage: 'en',
  phoneNumber: '+12075550142',
  frontDeskNumber: '+12075550100',
  frontDeskHours: '7 a.m. to 11 p.m.',
  dutyManagerPhone: '+12075550177',
  checkInTime: '3 p.m.',
  checkOutTime: '11 a.m.',
  restaurantName: 'Finch Kitchen',
  restaurantHours: '5 p.m. to 10 p.m.',
  guestServicesName: 'Maya Ortiz',
  pmsPropertyId: 'prop_0193',
  conciergeEnabled: true,
  fallbackGreetingPath: null,
};

const GUEST = {
  id: 'guest_4412',
  firstName: 'Dana',
  lastName: 'Whitfield',
  phone: '+12075550123',
  preferredLanguage: 'en',
  currentStay: { roomNumber: '412', departureDate: '2026-10-23' },
  nextArrivalDate: null,
};

const CALL = {
  callSid: 'CA5f0c2be41d9a4e2c8b7f6a1d3e9c0b47',
  hotelId: HOTEL.id,
  guestId: GUEST.id,
  guestName: 'Dana Whitfield',
  guestEmail: 'dana.whitfield@example.com',
  language: 'en',
  durationSeconds: 184,
  recordingUrl: 'https://api.twilio.com/2010-04-01/Accounts/AC0000/Recordings/RE0001',
  transcript: null,
  summary: null,
  crmNote: null,
  followUpDraft: null,
  turns: [],
};

module.exports = { FakeSocket, fakePhone, fakeOpenAI, HOTEL, GUEST, CALL };
