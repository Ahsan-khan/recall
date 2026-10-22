import { anthropic, MODELS } from './client';
import { STEP_PROMPTS, type StepName } from './step-prompts';
import { textOf } from './text';

/** A step's inputs, by tag name. Each one reaches the model as <name>value</name>. */
export type StepVars = Record<string, string>;

/**
 * Renders a step's inputs as XML-tagged blocks, the format the step prompts refer to.
 * @param vars the step inputs
 * @returns one tagged block per input, separated by blank lines
 */
export function renderVars(vars: StepVars): string {
  const blocks: string[] = [];
  for (const [name, value] of Object.entries(vars)) {
    blocks.push(`<${name}>\n${value.trim()}\n</${name}>`);
  }
  return blocks.join('\n\n');
}

/**
 * Runs one step of the outbound sequence: the step's system prompt and its inputs, sent to Claude.
 * @param stepName which step to run
 * @param vars the step inputs
 * @returns Claude's reply text
 */
export async function runStep(stepName: StepName, vars: StepVars): Promise<string> {
  const response = await anthropic.messages.create({
    model: MODELS.steps,
    max_tokens: 1024,
    temperature: 0.4,
    system: STEP_PROMPTS[stepName],
    messages: [{ role: 'user', content: renderVars(vars) }],
  });
  const text = textOf(response);
  if (!text) {
    throw new Error(`Step ${stepName} returned no text (stop reason: ${response.stop_reason}).`);
  }
  return text;
}
