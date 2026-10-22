import { dedent } from 'ts-dedent';

/**
 * Brightwhisk house style for words a cook reads in the app: card intros and rewritten recipes.
 * Several prompts include it, so a change here changes all of them. Check each feature after editing.
 */
export const HOUSE_STYLE = dedent`
  House style:
  - Write for a home cook standing at the counter: warm, plain and specific.
  - Use "you" and active verbs. Keep sentences under 25 words.
  - Prefer concrete detail (crisp edges, a jammy yolk) to words like "delicious", "amazing" or "perfect".
  - Never invent facts about a dish's origin, its history or the person who wrote the recipe.
  - No emoji, exclamation marks or hashtags.
  - Use US spelling and US kitchen words (cilantro, scallions, broil).
`;

/**
 * Food-safety rules for every prompt that suggests what to cook or changes a recipe.
 * Agreed with our food-safety consultant; don't loosen them without another review.
 */
export const FOOD_SAFETY_RULES =
  'Food safety: never suggest undercooked poultry, pork, ground meat or eggs, and give the safe internal ' +
  'temperature whenever doneness matters (chicken 165°F / 74°C, pork 145°F / 63°C). ' +
  'Never promise that a dish is free of an allergen; tell the cook to check every label.';
