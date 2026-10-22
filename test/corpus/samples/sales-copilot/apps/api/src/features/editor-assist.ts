import { BRAND_VOICE } from '@pipewright/prompts';
import { anthropic, MODELS } from '../ai/client';
import { textOf } from '../ai/text';
import { getExperimentVariant, getVoiceNotes } from '../db';

const REWRITE_SYSTEM = [
  'You edit a passage of a sales email that the rep selected in the Pipewright editor.',
  'Apply the rep\'s instruction to that passage and change nothing else. Keep facts, names, numbers and links exactly as they are.',
  'Return only the rewritten passage, with no quotes and no commentary.',
  '',
  BRAND_VOICE,
].join('\n');

const SUBJECT_LINE_RULES = [
  'Rules:',
  '- At most 45 characters.',
  '- Lowercase, except for names and acronyms.',
  '- Never "quick question", "following up" or "touching base".',
  '- Never the prospect\'s first name on its own.',
].join('\n');

/** Control arm of the "subject-line-style" experiment. */
const SUBJECT_LINES_OUTCOME_LED =
  'Suggest 3 subject lines for the email in <email>. Each one names the outcome the email offers, in words the prospect would use.\n\n' +
  SUBJECT_LINE_RULES +
  '\n\nReturn the 3 subject lines, one per line, and nothing else.';

/** Test arm of the "subject-line-style" experiment: subject lines that ask the prospect something. */
const SUBJECT_LINES_QUESTION_LED =
  'Suggest 3 subject lines for the email in <email>. Each one is a short question the prospect would want to answer.\n\n' +
  SUBJECT_LINE_RULES +
  '\n\nReturn the 3 subject lines, one per line, and nothing else.';

/**
 * Rewrites the passage a rep selected in the editor, following their instruction and their own
 * style notes from Settings.
 * @param userId the rep
 * @param selection the selected passage
 * @param instruction what the rep asked for, for example "shorter and warmer"
 * @returns the rewritten passage
 */
export async function rewriteSelection(userId: string, selection: string, instruction: string): Promise<string> {
  const voiceNotes = await getVoiceNotes(userId);
  const response = await anthropic.messages.create({
    model: MODELS.fast,
    max_tokens: 1024,
    system: REWRITE_SYSTEM + '\n\nThe rep\'s own style notes, from their settings:\n' + voiceNotes,
    messages: [
      {
        role: 'user',
        content: `<instruction>\n${instruction}\n</instruction>\n\n<passage>\n${selection}\n</passage>`,
      },
    ],
  });
  return textOf(response).trim();
}

/**
 * Suggests three subject lines for an email. Which prompt runs depends on the workspace's arm of
 * the "subject-line-style" experiment.
 * @param workspaceId the rep's workspace
 * @param emailBody the email as it is in the editor now
 * @returns up to three subject lines
 */
export async function suggestSubjectLines(workspaceId: string, emailBody: string): Promise<string[]> {
  const style = await getExperimentVariant('subject-line-style', workspaceId);
  const response = await anthropic.messages.create({
    model: MODELS.fast,
    max_tokens: 300,
    system: style === 'question-led' ? SUBJECT_LINES_QUESTION_LED : SUBJECT_LINES_OUTCOME_LED,
    messages: [{ role: 'user', content: `<email>\n${emailBody}\n</email>` }],
  });
  return textOf(response)
    .split('\n')
    .map((line) => line.replace(/^\d+[.)]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 3);
}
