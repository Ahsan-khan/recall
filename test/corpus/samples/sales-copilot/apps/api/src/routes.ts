import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { runStep } from './ai/run-step';
import { isStepName } from './ai/step-prompts';
import { getLastStepInputs, saveStepRun } from './db';
import { rewriteSelection, suggestSubjectLines } from './features/editor-assist';
import { runOutboundSequence } from './workflows/outbound-sequence';

const RewriteBody = z.object({
  selection: z.string().trim().min(1).max(4000),
  instruction: z.string().trim().min(1).max(500),
});
type RewriteBody = z.infer<typeof RewriteBody>;

const SubjectLinesBody = z.object({
  emailBody: z.string().trim().min(1).max(8000),
});
type SubjectLinesBody = z.infer<typeof SubjectLinesBody>;

/**
 * Validates the JSON body against a schema and replaces req.body with the parsed value.
 * @param schema the expected body
 * @returns Express middleware; a bad body becomes a 400 in the error handler
 */
function validateBody(schema: z.ZodType): RequestHandler {
  return (req, _res, next) => {
    req.body = schema.parse(req.body);
    next();
  };
}

export const router = Router();

// The outbound sequence for one lead: research, opener, compliance check, schedule.
router.post('/leads/:leadId/outbound', async (req, res) => {
  const result = await runOutboundSequence(req.params.leadId, req.auth.userId);
  res.status(result.status === 'scheduled' ? 201 : 200).json(result);
});

// "Run again" on the lead page: one step, with the inputs it had last time.
router.post('/leads/:leadId/steps/:step/rerun', async (req, res) => {
  if (!isStepName(req.params.step)) {
    res.status(404).json({ error: `There is no step called "${req.params.step}".` });
    return;
  }
  const vars = await getLastStepInputs(req.params.leadId, req.params.step);
  if (!vars) {
    res.status(409).json({ error: 'This step has not run for this lead yet.' });
    return;
  }
  const output = await runStep(req.params.step, vars);
  await saveStepRun(req.params.leadId, req.params.step, vars, output);
  res.json({ step: req.params.step, output });
});

// Editor: rewrite the selected passage.
router.post(
  '/drafts/:draftId/rewrite',
  validateBody(RewriteBody),
  async (req: Request<{ draftId: string }, unknown, RewriteBody>, res: Response) => {
    const text = await rewriteSelection(req.auth.userId, req.body.selection, req.body.instruction);
    res.json({ text });
  },
);

// Editor: suggest subject lines for the draft as it is now.
router.post(
  '/drafts/:draftId/subject-lines',
  validateBody(SubjectLinesBody),
  async (req: Request<{ draftId: string }, unknown, SubjectLinesBody>, res: Response) => {
    const subjectLines = await suggestSubjectLines(req.auth.workspaceId, req.body.emailBody);
    res.json({ subjectLines });
  },
);
