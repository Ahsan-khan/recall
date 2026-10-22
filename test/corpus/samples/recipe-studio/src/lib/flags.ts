import { createHash } from 'node:crypto';

/** Experiments running now. Rename one whenever its arms change, so old assignments don't carry over. */
export const EXPERIMENTS = {
  plannerVoice: 'planner-voice-2026-10',
} as const;

export type PlannerVoice = 'concise' | 'coach';

/**
 * The meal planner voice a cook gets in the "planner-voice-2026-10" experiment. The split is a
 * stable 50/50 hash of the cook id, so a cook hears the same voice on every visit.
 * @param cookId the cook's user id
 * @returns 'concise' (control) or 'coach'
 */
export function plannerVoiceFor(cookId: string): PlannerVoice {
  const firstByte = createHash('sha256').update(`${EXPERIMENTS.plannerVoice}:${cookId}`).digest()[0];
  return firstByte < 128 ? 'concise' : 'coach';
}
