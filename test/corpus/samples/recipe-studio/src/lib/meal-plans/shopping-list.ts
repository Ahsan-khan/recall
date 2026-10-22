import { generateCopy, models } from '@/lib/ai';
import { SHOPPING_LIST_SYSTEM, buildShoppingListPrompt } from '@/lib/prompts';
import { formatMealsForShopping, getWeekPlan } from './repository';

/**
 * Writes the shopping list for a saved week plan, as Markdown grouped by store section.
 * The meal planner calls this through its writeShoppingList tool.
 * @param planId the saved plan
 * @returns the shopping list
 */
export async function writeShoppingList(planId: string): Promise<string> {
  const plan = await getWeekPlan(planId);

  return generateCopy({
    feature: 'shopping-list',
    system: SHOPPING_LIST_SYSTEM,
    prompt: buildShoppingListPrompt({
      unitSystem: plan.unitSystem,
      people: plan.people,
      recipes: formatMealsForShopping(plan.meals),
    }),
    model: models.utility,
    maxOutputTokens: 1500,
  });
}
