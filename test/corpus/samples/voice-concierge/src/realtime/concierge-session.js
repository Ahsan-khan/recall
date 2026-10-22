'use strict';

const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
const config = require('../config');
const logger = require('../logger');
const calls = require('../storage/calls');
const hotels = require('../storage/hotels');
const tools = require('./tools');
const { t, languageName } = require('../i18n');

const CONCIERGE_INSTRUCTIONS = fs.readFileSync(path.join(__dirname, '..', '..', 'prompts', 'concierge.md'), 'utf8');

const HOUSE_NOTES_INTRO = 'Notes from the hotel staff for this shift. They are current: where they differ from the hotel context, follow these notes.\n';

const GOODBYE_INSTRUCTIONS = 'The call is ending. In one or two sentences, say what you did and what happens next, including who will follow up and roughly when. Thank the caller for calling, then stop. Do not ask anything new.';

const TIME_CHECK_BEFORE_LIMIT_MS = 2 * 60 * 1000;
const GOODBYE_MARK = 'goodbye-played';

/**
 * One live phone call: carries the caller's audio from the Twilio media stream to an OpenAI
 * Realtime session and back, and runs the concierge conversation on top of it.
 */
class ConciergeSession {
  /**
   * @param {object} options
   * @param {string} options.callSid  Twilio call id
   * @param {object} options.hotel  hotel record (see storage/hotels.js)
   * @param {object|null} options.caller  the guest matched by phone number, or null
   * @param {'en'|'es'} options.language
   * @param {{ sendAudio: Function, clearAudio: Function, mark: Function, hangUp: Function }} options.phone
   * @param {(url: string, options: object) => WebSocket} [options.openSocket]  replaced in tests
   */
  constructor({ callSid, hotel, caller, language, phone, openSocket = (url, options) => new WebSocket(url, options) }) {
    this.callSid = callSid;
    this.hotel = hotel;
    this.caller = caller;
    this.language = language;
    this.phone = phone;
    this.openSocket = openSocket;
    this.languageLabel = languageName(language);
    this.greeting = t(language, 'concierge.greeting', { hotel: hotel.name });
    this.log = logger.child({ callSid });
    this.socket = null;
    this.startedAt = Date.now();
    this.timers = [];
    this.closing = false;
    this.responseActive = false;
    this.queuedResponses = [];
    // Barge-in bookkeeping, see interrupt().
    this.lastAssistantItemId = null;
    this.responseStartMs = null;
    this.latestMediaMs = 0;
    this.marksInFlight = 0;
  }

  /** Opens the Realtime connection and starts the call timers. */
  start() {
    this.socket = this.openSocket(`${config.realtime.url}?model=${config.realtime.model}`, {
      headers: { Authorization: `Bearer ${config.openai.apiKey}` },
    });
    this.socket.on('open', () => this.onOpen().catch((error) => this.fail(error)));
    this.socket.on('message', (data) => this.onServerEvent(JSON.parse(data.toString())));
    this.socket.on('error', (error) => this.fail(error));
    this.socket.on('close', () => this.stop());

    const limitMs = config.realtime.maxCallMinutes * 60 * 1000;
    this.timers.push(setTimeout(() => this.warnTimeLimit(), limitMs - TIME_CHECK_BEFORE_LIMIT_MS));
    this.timers.push(setTimeout(() => this.sayGoodbye(), limitMs));
  }

  async onOpen() {
    this.configureSession();
    this.sendCallContext();
    await this.sendHouseNotes();
    this.greet();
  }

  /** Instructions, audio formats, turn detection and tools for the whole call. */
  configureSession() {
    this.send({
      type: 'session.update',
      session: {
        type: 'realtime',
        model: config.realtime.model,
        output_modalities: ['audio'],
        instructions: CONCIERGE_INSTRUCTIONS + '\n# Language\n' + t(this.language, 'concierge.languageLine'),
        audio: {
          input: {
            format: { type: 'audio/pcmu' },
            transcription: { model: config.realtime.inputTranscriptionModel },
            turn_detection: { type: 'semantic_vad', eagerness: 'medium' },
          },
          output: { format: { type: 'audio/pcmu' }, voice: config.realtime.voice },
        },
        tools: tools.TOOL_DEFINITIONS,
        tool_choice: 'auto',
      },
    });
  }

  /** The facts the concierge may quote on this call, as a system message. */
  sendCallContext() {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'system',
        content: [
          {
            type: 'input_text',
            text: [
              'Hotel context for this call, from the hotel\'s own records. Quote only these facts and what your tools return.',
              `Hotel: ${this.hotel.name}, ${this.hotel.city}`,
              `Local time at the hotel: ${localTimeAt(this.hotel.timezone)}`,
              `Check-in from ${this.hotel.checkInTime}. Check-out by ${this.hotel.checkOutTime}.`,
              `Restaurant: ${this.hotel.restaurantName}, open ${this.hotel.restaurantHours}.`,
              `Front desk staffed: ${this.hotel.frontDeskHours}.`,
              `Caller: ${describeCaller(this.caller)}`,
            ].join('\n'),
          },
        ],
      },
    });
  }

  /** Tonight's staff notes, free text the hotel edits in the dashboard, when there are any. */
  async sendHouseNotes() {
    const notes = await hotels.getConciergeNotes(this.hotel.id);
    if (!notes) return;
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'system',
        content: [{ type: 'input_text', text: HOUSE_NOTES_INTRO + notes }],
      },
    });
  }

  /** The concierge speaks first: the localized greeting, then it listens. */
  greet() {
    this.queueResponse({
      type: 'response.create',
      response: {
        instructions: `Open the call in ${this.languageLabel}. Say this greeting in your own warm voice, keeping its meaning: "${this.greeting}" If the caller context gives the guest's first name, use it once. Then stop and listen.`,
      },
    });
  }

  /**
   * Caller audio from Twilio (base64 G.711 mu-law).
   * @param {string} payload
   * @param {number} timestampMs  Twilio's media timestamp
   */
  appendAudio(payload, timestampMs) {
    this.latestMediaMs = timestampMs;
    this.send({ type: 'input_audio_buffer.append', audio: payload });
  }

  /**
   * Twilio has played our audio up to a mark.
   * @param {string} name
   */
  onPlaybackMark(name) {
    this.marksInFlight = Math.max(0, this.marksInFlight - 1);
    if (name === GOODBYE_MARK) {
      this.hangUp().catch((error) => this.log.error({ err: error }, 'hang-up failed'));
    }
  }

  onServerEvent(event) {
    switch (event.type) {
      case 'response.output_audio.delta':
        if (this.responseStartMs === null) this.responseStartMs = this.latestMediaMs;
        this.lastAssistantItemId = event.item_id;
        this.phone.sendAudio(event.delta);
        this.phone.mark('chunk');
        this.marksInFlight += 1;
        break;
      case 'input_audio_buffer.speech_started':
        this.interrupt();
        break;
      case 'conversation.item.input_audio_transcription.completed':
        this.saveTurn('guest', event.transcript);
        break;
      case 'response.output_audio_transcript.done':
        this.saveTurn('concierge', event.transcript);
        break;
      case 'response.function_call_arguments.done':
        this.handleFunctionCall(event).catch((error) => this.fail(error));
        break;
      case 'response.done':
        this.onResponseDone();
        break;
      case 'error':
        this.log.warn({ error: event.error }, 'realtime error event');
        break;
      default:
        break;
    }
  }

  onResponseDone() {
    this.responseActive = false;
    this.responseStartMs = null;
    const next = this.queuedResponses.shift();
    if (next) {
      this.queueResponse(next);
    } else if (this.closing) {
      // Hang up once Twilio has played the goodbye, not when the model has finished writing it.
      this.phone.mark(GOODBYE_MARK);
    }
  }

  /** The caller talked over the concierge: stop playback and trim what the model thinks it said. */
  interrupt() {
    if (!this.lastAssistantItemId || this.marksInFlight === 0) return;
    this.phone.clearAudio();
    this.send({
      type: 'conversation.item.truncate',
      item_id: this.lastAssistantItemId,
      content_index: 0,
      audio_end_ms: Math.max(0, this.latestMediaMs - (this.responseStartMs ?? this.latestMediaMs)),
    });
    this.lastAssistantItemId = null;
    this.responseStartMs = null;
    this.marksInFlight = 0;
  }

  /** Runs a tool the model asked for and hands the result back to the conversation. */
  async handleFunctionCall({ call_id: callId, name, arguments: rawArguments }) {
    const result = await tools.runTool(name, parseArguments(rawArguments), this.toolContext());
    this.send({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(result) },
    });
    if (name === 'end_call') {
      this.sayGoodbye();
      return;
    }
    this.queueResponse({ type: 'response.create' });
  }

  /** Two minutes before the limit: the concierge starts wrapping up. */
  warnTimeLimit() {
    if (this.closing) return;
    this.queueResponse({
      type: 'response.create',
      response: {
        instructions: `Time check: this call has been open for ${this.minutesOpen()} minutes and has to end in about two. At the next natural pause, tell the caller you will need to wrap up soon, offer a callback from the front desk for anything still open, and ask if there is one last quick thing you can do.`,
      },
    });
  }

  /** Ends the conversation with one last spoken recap, tools switched off. */
  sayGoodbye() {
    if (this.closing) return;
    this.closing = true;
    this.queueResponse({
      type: 'response.create',
      response: { instructions: GOODBYE_INSTRUCTIONS, tool_choice: 'none' },
    });
  }

  /** Sends a response.create now, or after the response in progress (the API allows one at a time). */
  queueResponse(event) {
    if (this.responseActive) {
      this.queuedResponses.push(event);
      return;
    }
    this.responseActive = true;
    this.send(event);
  }

  minutesOpen() {
    return Math.round((Date.now() - this.startedAt) / 60000);
  }

  toolContext() {
    return { callSid: this.callSid, hotel: this.hotel, caller: this.caller, language: this.language };
  }

  saveTurn(speaker, text) {
    calls.appendTurn(this.callSid, { speaker, text, at: new Date().toISOString() })
      .catch((error) => this.log.error({ err: error }, 'could not save a turn'));
  }

  send(event) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify(event));
  }

  async hangUp() {
    this.stop();
    await this.phone.hangUp();
  }

  stop() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.close();
  }

  fail(error) {
    this.log.error({ err: error }, 'concierge session failed; transferring to the front desk');
    this.stop();
    tools.runTool('transfer_to_front_desk', { reason: 'other', note: 'The AI concierge had a technical problem.' }, this.toolContext());
  }
}

/**
 * One line about the caller for the hotel context.
 * @param {object|null} caller  the guest matched by phone number, or null
 * @returns {string}
 */
function describeCaller(caller) {
  if (!caller) {
    return 'Unknown number. Ask for the last name and arrival date before discussing any booking.';
  }
  const stay = caller.currentStay
    ? `staying in room ${caller.currentStay.roomNumber} until ${caller.currentStay.departureDate}`
    : `arriving on ${caller.nextArrivalDate}`;
  return `${caller.firstName} ${caller.lastName}, matched by phone number, ${stay}. Still confirm the last name before sharing booking details.`;
}

function localTimeAt(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(now);
}

function parseArguments(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

module.exports = { ConciergeSession, describeCaller };
