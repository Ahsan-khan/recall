// Case: realtime_ws_send
// Tests: OpenAI Realtime events sent with ws.send(JSON.stringify(...)): an inline session.update
// whose instructions are a template, a session.update whose type is a constant and whose session
// object is a local constant (shorthand "session"), and a response.create with a quoted 'type' key
// and an input item.
// Expected: SPEC 3: each event object literal is a call site at its "{" line. The event type held
// in a constant is still 'session.update' (an event the scanner skipped would be a missed prompt).
// Every ${} is a placeholder. The WebSocket URL belongs to these events, so no issue.
import WebSocket from 'ws';

const SESSION_UPDATE = 'session.update';
const VOICE_RULES = 'Speak slowly.';

export function connectVoiceAgent(callerName: string) {
  const ws = new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime', {
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
  });
  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'session.update', session: { type: 'realtime', instructions: `Greet ${callerName}. ${VOICE_RULES}` } }));
    const session = { type: 'realtime', instructions: 'Never give medical advice.' };
    ws.send(JSON.stringify({ type: SESSION_UPDATE, session }));
    ws.send(JSON.stringify({
      'type': 'response.create',
      response: {
        instructions: 'Ask how you can help.',
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hello?' }] }],
      },
    }));
  });
  return ws;
}
