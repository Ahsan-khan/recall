import { z } from 'zod';

export const UNIT_SYSTEMS = ['metric', 'us'] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

/** A downloaded recipe page, cleaned up for the extract step. */
export const recipePageSchema = z.object({
  url: z.string().url(),
  title: z.string(),
  text: z.string(),
});
export type RecipePage = z.infer<typeof recipePageSchema>;

export const ingredientSchema = z.object({
  quantity: z.string().describe('The amount as written, such as "1 1/2" or "a pinch". Empty when there is none.'),
  unit: z.string().describe('The unit as written, such as "cups" or "g". Empty for counts like "2 eggs".'),
  item: z.string().describe('The ingredient itself, such as "all-purpose flour".'),
  note: z.string().describe('Preparation or other notes, such as "finely chopped" or "to taste". Empty when there are none.'),
});
export type Ingredient = z.infer<typeof ingredientSchema>;

/** What the extract step returns for a page. */
export const recipeDraftSchema = z.object({
  isRecipe: z.boolean().describe('False when the page is not a recipe.'),
  title: z.string(),
  cuisine: z.string().nullable(),
  servings: z.number().int().positive().nullable(),
  totalMinutes: z.number().int().positive().nullable(),
  ingredients: z.array(ingredientSchema),
  steps: z.array(z.string()),
  componentRecipes: z.array(z.string()).describe('Names of other recipes on the page, such as a sauce or a frosting.'),
});
export type RecipeDraft = z.infer<typeof recipeDraftSchema>;

/** What "Make it vegetarian" returns. */
export const vegetarianRewriteSchema = z.object({
  title: z.string(),
  swaps: z.array(z.object({ original: z.string(), replacement: z.string(), why: z.string() })),
  ingredients: z.array(z.string()),
  steps: z.array(z.string()),
  cardNote: z.string().describe('One sentence for the recipe card about what changed.'),
});
export type VegetarianRewrite = z.infer<typeof vegetarianRewriteSchema>;
