import { COMPLIANCE_REVIEW_SYSTEM, OPENER_SYSTEM, SEND_WINDOW_SYSTEM } from '@pipewright/prompts';

/** The outbound sequence steps that run through runStep, in the order the sequence runs them. */
export const STEP_NAMES = ['personalize-opener', 'compliance-check', 'pick-send-window'] as const;

export type StepName = (typeof STEP_NAMES)[number];

/** The system prompt of each step. The step's inputs go in the user turn (see renderVars). */
export const STEP_PROMPTS: Record<StepName, string> = {
  'personalize-opener': OPENER_SYSTEM,
  'compliance-check': COMPLIANCE_REVIEW_SYSTEM,
  'pick-send-window': SEND_WINDOW_SYSTEM,
};

/**
 * Tells whether a string from a request names a known step.
 * @param value the step name to check
 * @returns true when it is one of STEP_NAMES
 */
export function isStepName(value: string): value is StepName {
  return (STEP_NAMES as readonly string[]).includes(value);
}
