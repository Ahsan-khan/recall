import { tool } from 'ai';
import { z } from 'zod';
import { searchCookRecipes } from '@/lib/recipes/repository';
import { plannedDaySchema, saveWeekPlan } from './repository';
import { writeShoppingList } from './shopping-list';

/**
 * The tools the meal planner can call during a chat. Each one acts for the signed-in cook only.
 * The descriptions are what the model reads to decide when to call a tool, so keep them exact.
 * @param cookId the signed-in cook
 * @returns the tool set for streamText
 */
export function plannerTools(cookId: string) {
  return {
    searchRecipes: tool({
      description:
        "Search the cook's saved recipes by title, cuisine or ingredient. Returns up to 10 matches, each with its id, title, total time in minutes and main ingredients.",
      inputSchema: z.object({
        query: z.string().min(2).describe('Words to look for, such as "chickpeas" or "quick pasta".'),
        maxTotalMinutes: z.number().int().positive().optional().describe('Only return recipes that take at most this long in total.'),
        vegetarianOnly: z.boolean().optional().describe('Only return vegetarian recipes.'),
      }),
      execute: async ({ query, maxTotalMinutes, vegetarianOnly }) =>
        searchCookRecipes(cookId, { query, maxTotalMinutes, vegetarianOnly }),
    }),

    saveMealPlan: tool({
      description:
        'Save the week plan the cook has agreed to. Use recipe ids exactly as searchRecipes returned them. Returns the saved plan id.',
      inputSchema: z.object({
        weekOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The Monday of the planned week, as YYYY-MM-DD.'),
        days: z.array(plannedDaySchema).min(1).max(7),
      }),
      execute: async ({ weekOf, days }) => ({ planId: await saveWeekPlan(cookId, { weekOf, days }) }),
    }),

    writeShoppingList: tool({
      description:
        'Write the shopping list for a saved week plan, grouped by store section. Only call it with a plan id that saveMealPlan returned.',
      inputSchema: z.object({ planId: z.string() }),
      execute: async ({ planId }) => ({ markdown: await writeShoppingList(planId) }),
    }),
  };
}
