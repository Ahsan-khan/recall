import type { Attendee, CallRecord, Utterance } from './storage';

/** One agreed next step, as extractNextSteps returns it. */
export interface NextStep {
  action: string;
  owner: string | null;
  due: string | null;
  quote: string;
}

const QUOTE_HEADER = /^On .+ wrote:$/;
const FORWARD_HEADER = /^-{2,} ?(Original|Forwarded) Message ?-{2,}$/i;

/**
 * Formats a transcript as "[mm:ss] Speaker: text" lines. Consecutive utterances by the same
 * speaker become one turn, which keeps long calls well inside the model's context window.
 * @param utterances the call recorder's utterances, in order
 * @returns one line per speaker turn
 */
export function formatTranscript(utterances: Utterance[]): string {
  const turns: Utterance[] = [];
  for (const utterance of utterances) {
    const last = turns.at(-1);
    if (last && last.speaker === utterance.speaker) {
      last.text = `${last.text} ${utterance.text.trim()}`;
    } else {
      turns.push({ ...utterance, text: utterance.text.trim() });
    }
  }
  return turns.map((turn) => `[${clock(turn.startMs)}] ${turn.speaker}: ${turn.text}`).join('\n');
}

/**
 * Describes a call in a few lines: what it was, how long it took, and who was on each side.
 * @param call the call
 * @returns one fact per line
 */
export function describeCall(call: CallRecord): string {
  const names = (side: Attendee['side']) =>
    call.attendees
      .filter((attendee) => attendee.side === side)
      .map((attendee) => (attendee.title ? `${attendee.name} (${attendee.title})` : attendee.name))
      .join(', ') || 'not recorded';
  return [
    `Call: ${call.title}, ${Math.round(call.durationSeconds / 60)} minutes, on ${call.startedAt.slice(0, 10)}`,
    `Account: ${call.accountName}`,
    `Prospect side: ${names('prospect')}`,
    `Our side: ${names('seller')}`,
  ].join('\n');
}

/**
 * Lists next steps one per line, with [confirm] wherever the call left the owner or date open.
 * @param steps the extracted next steps
 * @returns the list, or a sentence saying that nothing was agreed
 */
export function formatNextSteps(steps: NextStep[]): string {
  if (steps.length === 0) {
    return 'No next steps were agreed on the call.';
  }
  return steps
    .map((step) => `- ${step.action} (owner: ${step.owner ?? '[confirm]'}, due: ${step.due ?? '[confirm]'})`)
    .join('\n');
}

/**
 * Keeps only what the prospect wrote: drops quoted history, forwarded messages and the signature.
 * @param body the plain-text body of a reply
 * @returns the new part of the reply
 */
export function stripQuotedHistory(body: string): string {
  const kept: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (QUOTE_HEADER.test(trimmed) || FORWARD_HEADER.test(trimmed) || line === '-- ') {
      break;
    }
    if (!trimmed.startsWith('>')) {
      kept.push(line);
    }
  }
  return kept.join('\n').trim();
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
