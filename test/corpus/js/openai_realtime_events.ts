// Case: openai_realtime_events
// Tests: Realtime API events as object literals sent over a WebSocket: a session.update event held
// in a const, and an inline response.create event.
// Expected: SPEC 3 matches object literals with type 'session.update' (slot session.instructions)
// and type 'response.create' (slot response.instructions); "line" is where the object literal
// starts. The wss:// URL is not fetch/axios, so it is not an HTTP call.
import WebSocket from 'ws';

const ws = new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime');

ws.on('open', () => {
  const sessionEvent = {
    type: 'session.update',
    session: {
      type: 'realtime',
      instructions: 'You are a calm voice assistant for a bank.',
    },
  };
  ws.send(JSON.stringify(sessionEvent));
  ws.send(JSON.stringify({ type: 'response.create', response: { instructions: 'Greet the caller by saying hello.' } }));
});
