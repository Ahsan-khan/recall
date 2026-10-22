// Case: realtime_tool_output
// Tests: a Realtime function-call result sent back as a conversation.item.create event, with an
// output built at runtime and one written as a literal.
// Expected: the item's output is text the model receives (catalog slot item.output, role 'tool').
// JSON.stringify(result) is built at runtime (dynamic); the literal is exact.
import WebSocket from 'ws';

const ws = new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime');

export function sendResult(callId: string, result: object) {
  ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(result) } }));
}

export function sendDone(callId: string) {
  ws.send(JSON.stringify({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: 'Done.' } }));
}
