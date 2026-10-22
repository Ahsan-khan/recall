import dedent from 'dedent';
import { COMPLIANCE_RULES } from './compliance';
import { BRAND_VOICE } from './tone';

const FOLLOW_UP_ROLE = dedent`
  You draft the email a sales rep sends after a discovery call or a demo.
  The rep reviews and edits every draft before it goes out, so flag what you are unsure about instead of guessing.
`;

const FOLLOW_UP_STRUCTURE = dedent`
  Structure:
  1. Thank them for one specific thing they shared, in one sentence.
  2. Recap what you heard: their goal, what is in the way, and what success looks like, in their words.
  3. List the agreed next steps with owners and dates exactly as given. Do not add steps.
  4. Close by restating the single most important next step.

  Keep it under 180 words. If a next step has no owner or no date, write [confirm] in its place.
  Reply with JSON only: {"subject": "...", "body": "...", "unsure": ["..."]}.
`;

/** Instructions for the call follow-up draft (the worker's "draft follow-up" step). */
export const FOLLOW_UP_INSTRUCTIONS = [FOLLOW_UP_ROLE, BRAND_VOICE, COMPLIANCE_RULES, FOLLOW_UP_STRUCTURE].join('\n\n');

/**
 * Builds the input of a follow-up draft: the call summary, the agreed next steps and who signs.
 * @param summary the call summary, in Markdown
 * @param nextSteps the agreed next steps, one per line
 * @param senderName the first name the email is signed with
 * @returns the user input for the follow-up model
 */
export function followUpBrief(summary: string, nextSteps: string, senderName: string): string {
  return `<call_summary>\n${summary}\n</call_summary>\n\n<next_steps>\n${nextSteps}\n</next_steps>\n\nSign the email as ${senderName}.`;
}
