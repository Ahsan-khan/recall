import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from 'ai';
import { models } from '@/lib/ai';
import { getCookProfile, requireCookId } from '@/lib/cooks';
import { plannerVoiceFor } from '@/lib/flags';
import { plannerTools } from '@/lib/meal-plans/tools';
import {
  FOOD_SAFETY_RULES,
  MEAL_PLANNER_GUIDE,
  PLANNER_VOICE_COACH,
  PLANNER_VOICE_CONCISE,
  describeDiet,
} from '@/lib/prompts';

export const maxDuration = 60;

/**
 * The meal planner chat. Streams the planner's reply; the planner searches the cook's recipes,
 * saves the week plan and writes the shopping list through its tools.
 * @param request the chat so far, as sent by useChat
 * @returns the streamed reply
 */
export async function POST(request: Request) {
  const cookId = await requireCookId();
  const { messages }: { messages: UIMessage[] } = await request.json();
  const cook = await getCookProfile(cookId);
  const voice = plannerVoiceFor(cookId);

  const system = [
    MEAL_PLANNER_GUIDE,
    FOOD_SAFETY_RULES,
    voice === 'coach' ? PLANNER_VOICE_COACH : PLANNER_VOICE_CONCISE,
    `You are planning for ${cook.displayName}, who usually cooks for ${cook.householdSize} and measures in ${cook.unitSystem} units.`,
    describeDiet(cook.diet),
  ].join('\n\n');

  const result = streamText({
    model: models.planning,
    system,
    messages: convertToModelMessages(messages),
    tools: plannerTools(cookId),
    stopWhen: stepCountIs(6),
  });

  return result.toUIMessageStreamResponse();
}
