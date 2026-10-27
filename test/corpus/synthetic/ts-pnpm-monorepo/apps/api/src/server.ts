import express from 'express';
import twilioClient from 'twilio';
import { etaForPhone, getJob, getSmsDraft, saveSmsDraft } from './db';
import { sendOverdueDigest, summarizeJobForTechnician } from './jobs';
import { draftSmsReply } from './sms';

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const twilio = twilioClient(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);

app.get('/jobs/:id/brief', async (req, res) => {
  const job = await getJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'No such job.' });
    return;
  }
  const brief = await summarizeJobForTechnician(job);
  res.json({ brief });
});

// Twilio calls this for every text a customer sends to the company number.
app.post('/sms/inbound', async (req, res) => {
  const eta = await etaForPhone(req.body.From);
  const draft = await draftSmsReply(req.body.Body, eta);
  const draftId = await saveSmsDraft(req.body.From, draft);
  res.type('text/xml').send(`<Response><!-- draft ${draftId} waiting for approval --></Response>`);
});

// A dispatcher approved the draft: send it as a text message. Not an AI call.
app.post('/sms/:id/send', async (req, res) => {
  const draft = await getSmsDraft(req.params.id);
  const sent = await twilio.messages.create({
    to: draft.customerPhone,
    from: process.env.TWILIO_FROM_NUMBER,
    body: draft.text,
  });
  res.json({ sid: sent.sid });
});

setInterval(() => {
  sendOverdueDigest().catch((err) => console.error('Overdue digest failed', err));
}, 15 * 60 * 1000);

app.listen(Number(process.env.PORT ?? 4000), () => {
  console.log('Acme Dispatch API listening');
});
