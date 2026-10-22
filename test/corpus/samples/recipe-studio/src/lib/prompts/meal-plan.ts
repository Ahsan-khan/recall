import { readFileSync } from 'node:fs';
import path from 'node:path';
import { dedent } from 'ts-dedent';
import type { DietPreferences } from '@/lib/cooks';
import type { UnitSystem } from '@/lib/recipes/types';

// Prompts for the meal planner chat (src/app/api/meal-plan/chat/route.ts) and the shopping list
// it writes (src/lib/meal-plans/shopping-list.ts).

/**
 * The planner's guide: its job, how it works and how it answers. It is a Markdown file so the
 * food team can edit it without touching code; next.config.ts ships it with the chat route.
 */
export const MEAL_PLANNER_GUIDE = readFileSync(path.join(process.cwd(), 'src/lib/prompts/meal-planner.md'), 'utf8');

/** The planner's voice in experiment "planner-voice-2026-10", arm A (the control). */
export const PLANNER_VOICE_CONCISE = 'Voice: brief and practical. Lead with the plan, then add at most one short tip.';

/** The planner's voice in experiment "planner-voice-2026-10", arm B. */
export const PLANNER_VOICE_COACH = dedent`
  Voice: an encouraging cooking coach. When it helps the cook learn, explain a choice in one sentence
  (why a dish suits a busy Tuesday, how to use up leftovers). Celebrate small wins without gushing.
`;

const DIET_STYLES: Record<DietPreferences['style'], string> = {
  none: 'no set diet',
  vegetarian: 'vegetarian (no meat or fish)',
  vegan: 'vegan (no animal products, including eggs, dairy and honey)',
  pescatarian: 'pescatarian (fish and seafood, but no other meat)',
};

/**
 * The cook's diet settings as lines for the planner's system prompt. Allergies are worded as hard
 * rules on purpose; "doesn't like" is only a preference.
 * @param diet the settings from the cook's profile
 * @returns one line per setting
 */
export function describeDiet(diet: DietPreferences): string {
  const lines = [`Diet settings for this cook: ${DIET_STYLES[diet.style]}.`];
  if (diet.allergies.length > 0) {
    lines.push(`Allergies (strict; never include these or anything made from them): ${diet.allergies.join(', ')}.`);
  }
  if (diet.avoid.length > 0) {
    lines.push(`Doesn't like: ${diet.avoid.join(', ')}. Avoid these unless the cook asks for them.`);
  }
  if (diet.notes) {
    lines.push(`In the cook's own words: "${diet.notes}"`);
  }
  return lines.join('\n');
}

/** System prompt for the shopping list the planner writes once a week plan is saved. */
export const SHOPPING_LIST_SYSTEM = dedent`
  You turn a week of planned meals into one shopping list for Recipe Studio.

  - Combine the same ingredient across recipes and add up the amounts (2 onions and 1 onion make 3 onions). Convert units only when you need to add amounts together.
  - Scale each recipe from its own servings to the number of people at each meal.
  - Group the list by store section, in this order: Produce, Meat and fish, Dairy and eggs, Bakery, Pantry, Spices, Frozen, Other. Skip empty sections.
  - Leave out water. Put salt, pepper and cooking oil once under a last heading, "Check you have", without amounts.
  - Write every amount in the cook's unit system.

  Format: Markdown. A "## " heading for each section, then one "- amount ingredient" line per item. No introduction and no closing remarks.
`;

/** What the shopping list step sends. */
export interface ShoppingListInput {
  unitSystem: UnitSystem;
  people: number;
  recipes: string;
}

/**
 * The user message for the shopping list: the cook's units, how many people, and the recipes.
 * @param plan the saved week plan, formatted for the prompt
 * @returns the prompt text
 */
export function buildShoppingListPrompt({ unitSystem, people, recipes }: ShoppingListInput): string {
  return dedent`
    Unit system: ${unitSystem}
    People at each meal: ${people}

    This week's recipes, each with its servings and ingredients:
    ${recipes}
  `;
}
