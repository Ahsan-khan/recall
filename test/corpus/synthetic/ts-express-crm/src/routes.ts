import { WebClient } from '@slack/web-api';
import { Router } from 'express';
import { z } from 'zod';
import { activity, createLead, getCallRecording } from './db.js';
import { streamAssistantReply } from './services/assistant.js';
import { writeCallNotes } from './services/call-notes.js';
import { draftFollowUpEmail } from './services/email-drafts.js';
import { scoreLead } from './services/lead-scoring.js';

export const router = Router();

const slack = new WebClient(process.env.SLACK_BOT_TOKEN);

const EmailDraftBody = z.object({ goal: z.string().min(3).max(300) });

const LeadBody = z.object({
  company: z.string(),
  contactName: z.string(),
  role: z.string(),
  employees: z.number().int().nullable().default(null),
  budget: z.string().nullable().default(null),
  source: z.enum(['website', 'referral', 'event', 'outbound']),
  message: z.string().max(4000),
});

router.post('/contacts/:id/email-draft', async (req, res, next) => {
  try {
    const { goal } = EmailDraftBody.parse(req.body);
    const draft = await draftFollowUpEmail(req.params.id, goal);
    await activity.create({ contactId: req.params.id, kind: 'email_draft', body: draft.body });
    res.json(draft);
  } catch (err) {
    next(err);
  }
});

router.post('/contacts/:id/renewal-email', async (req, res, next) => {
  try {
    const draft = await draftFollowUpEmail(
      req.params.id,
      'remind them that their annual plan renews next month and offer a short call to review their seats',
    );
    res.json(draft);
  } catch (err) {
    next(err);
  }
});

router.post('/leads', async (req, res, next) => {
  try {
    const lead = await createLead(LeadBody.parse(req.body));
    const result = await scoreLead(lead);
    if (result.score >= 80) {
      await slack.chat.postMessage({ channel: '#sales-hot-leads', text: `New hot lead: ${lead.company} (score ${result.score})` });
    }
    res.status(201).json({ lead, score: result });
  } catch (err) {
    next(err);
  }
});

router.post('/calls/:callId/notes', async (req, res, next) => {
  try {
    const recording = await getCallRecording(req.params.callId);
    const notes = await writeCallNotes(recording);
    res.json({ notes });
  } catch (err) {
    next(err);
  }
});

router.post('/assistant', async (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  const userId = req.header('x-user-id') ?? 'anonymous';
  for await (const piece of streamAssistantReply(userId, String(req.body.question ?? ''))) {
    res.write(piece);
  }
  res.end();
});
