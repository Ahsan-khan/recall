import { Runner } from '@openai/agents';
import { triageAgent } from './agents/index.js';
import { db } from './db.js';

const runner = new Runner({ workflowName: 'Wayfarer traveler chat', traceIncludeSensitiveData: false });
const logTurn = db.prepare('INSERT INTO chat_log (session_id, role, text, created_at) VALUES (?, ?, ?, ?)');

/** One turn of the traveler chat: logs the message, runs the front desk, logs the reply. */
export async function answerTraveler(sessionId: string, message: string): Promise<string> {
  logTurn.run(sessionId, 'traveler', message, Date.now());
  const result = await runner.run(triageAgent, message, { context: { sessionId } });
  const reply = String(result.finalOutput ?? '');
  logTurn.run(sessionId, 'agent', reply, Date.now());
  return reply;
}
