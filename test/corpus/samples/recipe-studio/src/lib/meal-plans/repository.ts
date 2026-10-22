import { z } from 'zod';
import { prisma } from '@/lib/db';
import { getCookProfile } from '@/lib/cooks';
import { ingredientSchema, type Ingredient, type UnitSystem } from '@/lib/recipes/types';
import { formatIngredient } from '@/lib/recipes/units';

export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

export const plannedDaySchema = z.object({
  day: z.enum(WEEKDAYS),
  recipeId: z.string(),
  servings: z.number().int().positive(),
});
export type PlannedDay = z.infer<typeof plannedDaySchema>;

/** A saved week plan with what the shopping list needs. */
export interface WeekPlan {
  id: string;
  weekOf: string;
  unitSystem: UnitSystem;
  people: number;
  meals: Array<{ day: PlannedDay['day']; title: string; servings: number | null; ingredients: Ingredient[] }>;
}

/**
 * Saves the week plan the cook agreed to in the planner chat.
 * @param cookId the cook's user id
 * @param plan the Monday of the week (YYYY-MM-DD) and one recipe per planned day
 * @returns the new plan's id
 */
export async function saveWeekPlan(cookId: string, plan: { weekOf: string; days: PlannedDay[] }): Promise<string> {
  const row = await prisma.mealPlan.create({
    data: { cookId, weekOf: new Date(`${plan.weekOf}T00:00:00Z`), days: plan.days },
    select: { id: true },
  });
  return row.id;
}

/**
 * Loads a saved plan with its recipes, for the shopping list.
 * @param planId the plan id
 * @returns the plan
 */
export async function getWeekPlan(planId: string): Promise<WeekPlan> {
  const plan = await prisma.mealPlan.findUniqueOrThrow({ where: { id: planId } });
  const days = z.array(plannedDaySchema).parse(plan.days);
  const cook = await getCookProfile(plan.cookId);
  const recipes = await prisma.recipe.findMany({ where: { id: { in: days.map((day) => day.recipeId) } } });
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));

  return {
    id: plan.id,
    weekOf: plan.weekOf.toISOString().slice(0, 10),
    unitSystem: cook.unitSystem,
    people: Math.max(...days.map((day) => day.servings)),
    meals: days.flatMap((day) => {
      const recipe = byId.get(day.recipeId);
      if (!recipe) return [];
      return [
        {
          day: day.day,
          title: recipe.title,
          servings: recipe.servings,
          ingredients: z.array(ingredientSchema).parse(recipe.ingredients),
        },
      ];
    }),
  };
}

/**
 * The week's meals as text for the shopping-list prompt: a line with the day, title and servings
 * of each recipe, then its ingredients as "- " lines.
 * @param meals the planned meals
 * @returns the text
 */
export function formatMealsForShopping(meals: WeekPlan['meals']): string {
  return meals
    .map((meal) =>
      [
        `${meal.day}: ${meal.title} (serves ${meal.servings ?? 'not stated'})`,
        ...meal.ingredients.map((ingredient) => `- ${formatIngredient(ingredient)}`),
      ].join('\n'),
    )
    .join('\n\n');
}
