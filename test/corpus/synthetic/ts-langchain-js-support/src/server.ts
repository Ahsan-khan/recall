import express from 'express';
import { askAgent } from './agent';
import { findArticles, helpCenterGapReport } from './chains/kb';
import { draftTenantReply } from './chains/reply';
import { triageTicket } from './chains/triage';
import { loadTicket } from './db';

const app = express();
app.use(express.json());

app.post('/tickets/:id/triage', async (req, res) => {
  const ticket = loadTicket(Number(req.params.id));
  if (!ticket) {
    res.status(404).json({ error: 'No such ticket.' });
    return;
  }
  res.json(await triageTicket(ticket));
});

app.post('/tickets/:id/reply-draft', async (req, res) => {
  const ticket = loadTicket(Number(req.params.id));
  if (!ticket) {
    res.status(404).json({ error: 'No such ticket.' });
    return;
  }
  const articles = await findArticles(`${ticket.subject} ${ticket.body}`);
  const draft = await draftTenantReply(ticket, articles);
  res.json({ draft, articles: articles.map((article) => article.slug) });
});

app.post('/assistant', async (req, res) => {
  const answer = await askAgent(String(req.body.question ?? ''));
  res.json({ answer });
});

app.get('/reports/help-center-gaps', async (_req, res) => {
  res.type('text/plain').send(await helpCenterGapReport());
});

app.listen(Number(process.env.PORT ?? 3300), () => {
  console.log('Brightdesk support bot listening');
});
