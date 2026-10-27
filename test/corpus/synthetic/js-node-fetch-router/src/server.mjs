import { createServer } from 'node:http';
import { classifyMessage } from './providers/groq.mjs';
import { extractOrderNumbers } from './providers/mistral.mjs';
import { translateLocally, warmUp } from './providers/ollama.mjs';
import { draftReply } from './providers/openai.mjs';
import { summarizeConversation } from './providers/openrouter.mjs';
import { titleFor } from './providers/together.mjs';

const PORT = Number(process.env.PORT ?? 8787);
const STATUS_EVENTS_URL = 'https://status.switchyard.example.com/api/events';

const stats = { tickets: 0, failures: 0, startedAt: new Date().toISOString() };

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

// Not an AI call: posts an event to our status page when a provider fails.
async function reportProviderFailure(provider, error) {
  stats.failures += 1;
  await fetch(STATUS_EVENTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ component: provider, status: 'degraded', message: String(error) }),
  }).catch(() => {});
}

async function handleTicket(req, res) {
  const ticket = await readJson(req);
  if (!ticket.latestMessage || !Array.isArray(ticket.messages)) {
    send(res, 400, { error: 'Send latestMessage and messages.' });
    return;
  }
  stats.tickets += 1;
  const transcript = ticket.messages.map((m) => `${m.from === 'agent' ? 'Agent' : 'Customer'}: ${m.text}`).join('\n');

  const [label, summary, title, orders] = await Promise.all([
    classifyMessage(ticket.latestMessage),
    summarizeConversation(transcript),
    titleFor(transcript),
    extractOrderNumbers(ticket.latestMessage),
  ]);

  let reply = await draftReply(ticket.latestMessage, ticket.vip ? 'warm' : 'brief');
  if (ticket.language && ticket.language !== 'en') {
    reply = await translateLocally(reply, ticket.language);
  }

  send(res, 200, { label, summary, title, orders, reply });
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    send(res, 200, stats);
    return;
  }
  if (req.method === 'POST' && req.url === '/v1/tickets') {
    handleTicket(req, res).catch((error) => {
      reportProviderFailure('pipeline', error);
      send(res, 502, { error: 'A provider failed. The ticket was not processed.' });
    });
    return;
  }
  send(res, 404, { error: 'Not found.' });
});

await warmUp();
server.listen(PORT, () => {
  console.log(`Switchyard listening on :${PORT}`);
});
