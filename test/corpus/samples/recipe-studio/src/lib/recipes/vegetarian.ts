import { generateObject, type ModelMessage } from 'ai';
import { models } from '@/lib/ai';
import {
  FOOD_SAFETY_RULES,
  HOUSE_STYLE,
  VEGETARIAN_EXAMPLE_ANSWER,
  VEGETARIAN_EXAMPLE_REQUEST,
  VEGETARIAN_ROLE,
  buildVegetarianRequest,
} from '@/lib/prompts';
import { getRecipe, loadHouseSwapGuide, saveRecipe, type Recipe } from './repository';
import { vegetarianRewriteSchema } from './types';
import { formatIngredient } from './units';

/** The recipe doesn't exist. */
export class RecipeNotFoundError extends Error {
  constructor(recipeId: string) {
    super(`Recipe ${recipeId} not found.`);
    this.name = 'RecipeNotFoundError';
  }
}

/**
 * "Make it vegetarian": rewrites a recipe with vegetarian swaps and saves the result as a new
 * recipe card linked to the original.
 * @param recipeId the recipe to rewrite
 * @returns the new vegetarian recipe
 */
export async function makeVegetarianVersion(recipeId: string): Promise<Recipe> {
  const recipe = await getRecipe(recipeId);
  if (!recipe) throw new RecipeNotFoundError(recipeId);
  const houseSwaps = await loadHouseSwapGuide();

  // One worked example first, so the model sees the kind of swaps and the exact JSON we want.
  const messages: ModelMessage[] = [];
  messages.push({ role: 'user', content: VEGETARIAN_EXAMPLE_REQUEST });
  messages.push({ role: 'assistant', content: VEGETARIAN_EXAMPLE_ANSWER });
  messages.push({
    role: 'user',
    content: buildVegetarianRequest({
      title: recipe.title,
      servings: recipe.servings ? String(recipe.servings) : 'not stated',
      ingredients: recipe.ingredients.map((ingredient) => `- ${formatIngredient(ingredient)}`).join('\n'),
      steps: recipe.steps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
    }),
  });

  const { object: rewrite } = await generateObject({
    model: models.writing,
    schema: vegetarianRewriteSchema,
    schemaName: 'vegetarian_recipe',
    system: [VEGETARIAN_ROLE, HOUSE_STYLE, FOOD_SAFETY_RULES, houseSwaps].join('\n\n'),
    messages,
  });

  return saveRecipe({
    cookId: recipe.cookId,
    title: rewrite.title,
    intro: rewrite.cardNote,
    cuisine: recipe.cuisine,
    servings: recipe.servings,
    totalMinutes: recipe.totalMinutes,
    // The rewrite returns whole ingredient lines; each line becomes the ingredient's text.
    ingredients: rewrite.ingredients.map((line) => ({ quantity: '', unit: '', item: line, note: '' })),
    steps: rewrite.steps,
    sourceUrl: recipe.sourceUrl,
    isVegetarian: true,
    basedOnId: recipe.id,
  });
}
