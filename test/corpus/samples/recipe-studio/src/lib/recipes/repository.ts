import type { Prisma, Recipe as RecipeRow } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { ingredientSchema, type Ingredient } from './types';

/** A recipe card. */
export interface Recipe {
  id: string;
  cookId: string;
  title: string;
  intro: string | null;
  cuisine: string | null;
  servings: number | null;
  totalMinutes: number | null;
  ingredients: Ingredient[];
  steps: string[];
  sourceUrl: string | null;
  isVegetarian: boolean;
  basedOnId: string | null;
}

export type NewRecipe = Omit<Recipe, 'id' | 'isVegetarian' | 'basedOnId'> & {
  isVegetarian?: boolean;
  basedOnId?: string | null;
};

/** A recipe as the meal planner's searchRecipes tool returns it. */
export interface RecipeMatch {
  id: string;
  title: string;
  totalMinutes: number | null;
  mainIngredients: string[];
}

/** A photo with what the alt-text writer needs to know about its recipe. */
export interface PhotoForAltText {
  id: string;
  url: string;
  caption: string | null;
  recipeTitle: string;
}

const ingredientListSchema = z.array(ingredientSchema);
const stepListSchema = z.array(z.string());

/**
 * Loads one recipe.
 * @param recipeId the recipe id
 * @returns the recipe, or null when there is none with that id
 */
export async function getRecipe(recipeId: string): Promise<Recipe | null> {
  const row = await prisma.recipe.findUnique({ where: { id: recipeId } });
  return row ? toRecipe(row) : null;
}

/**
 * The cook's recipes, newest first, for the home page.
 * @param cookId the cook's user id
 * @returns the recipes
 */
export async function listRecipes(cookId: string): Promise<Recipe[]> {
  const rows = await prisma.recipe.findMany({ where: { cookId }, orderBy: { updatedAt: 'desc' }, take: 100 });
  return rows.map(toRecipe);
}

/**
 * Searches the cook's recipes by title, cuisine or ingredient, for the meal planner.
 * @param cookId the cook's user id
 * @param filters the words to look for, and optional limits
 * @returns up to 10 matches
 */
export async function searchCookRecipes(
  cookId: string,
  filters: { query: string; maxTotalMinutes?: number; vegetarianOnly?: boolean },
): Promise<RecipeMatch[]> {
  const rows = await prisma.recipe.findMany({
    where: {
      cookId,
      OR: [
        { title: { contains: filters.query, mode: 'insensitive' } },
        { cuisine: { contains: filters.query, mode: 'insensitive' } },
        { searchText: { contains: filters.query.toLowerCase() } },
      ],
      ...(filters.maxTotalMinutes ? { totalMinutes: { lte: filters.maxTotalMinutes } } : {}),
      ...(filters.vegetarianOnly ? { isVegetarian: true } : {}),
    },
    orderBy: { updatedAt: 'desc' },
    take: 10,
  });
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    totalMinutes: row.totalMinutes,
    mainIngredients: ingredientListSchema.parse(row.ingredients).slice(0, 5).map((ingredient) => ingredient.item),
  }));
}

/**
 * Saves a new recipe card.
 * @param input the recipe
 * @returns the saved recipe
 */
export async function saveRecipe(input: NewRecipe): Promise<Recipe> {
  const row = await prisma.recipe.create({
    data: {
      ...input,
      ingredients: input.ingredients as Prisma.InputJsonArray,
      steps: input.steps,
      searchText: input.ingredients.map((ingredient) => ingredient.item.toLowerCase()).join(' '),
    },
  });
  return toRecipe(row);
}

/**
 * The swaps our test kitchen likes, as prompt lines for "Make it vegetarian". They live in the
 * HouseSwap table so the food team can change them without a deploy.
 * @returns the lines, or an empty string when no swap is active
 */
export async function loadHouseSwapGuide(): Promise<string> {
  const swaps = await prisma.houseSwap.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
  if (swaps.length === 0) return '';
  return [
    'Swaps our test kitchen likes (use them when they fit the dish):',
    ...swaps.map((swap) => `- ${swap.original}: ${swap.replacement}${swap.note ? ` (${swap.note})` : ''}`),
  ].join('\n');
}

/**
 * Saves an uploaded photo for a recipe.
 * @param input the recipe, the stored file's URL and the cook's caption
 * @returns the new photo's id and URL
 */
export async function addRecipePhoto(input: { recipeId: string; url: string; caption: string | null }) {
  return prisma.recipePhoto.create({ data: input, select: { id: true, url: true } });
}

/**
 * Loads a photo with its recipe's title, for the alt-text writer.
 * @param photoId the photo id
 * @returns the photo
 */
export async function getPhotoForAltText(photoId: string): Promise<PhotoForAltText> {
  const photo = await prisma.recipePhoto.findUniqueOrThrow({
    where: { id: photoId },
    include: { recipe: { select: { title: true } } },
  });
  return { id: photo.id, url: photo.url, caption: photo.caption, recipeTitle: photo.recipe.title };
}

/**
 * Saves the alt text written for a photo.
 * @param photoId the photo id
 * @param altText the alt text
 */
export async function saveAltText(photoId: string, altText: string): Promise<void> {
  await prisma.recipePhoto.update({ where: { id: photoId }, data: { altText } });
}

function toRecipe(row: RecipeRow): Recipe {
  return {
    id: row.id,
    cookId: row.cookId,
    title: row.title,
    intro: row.intro,
    cuisine: row.cuisine,
    servings: row.servings,
    totalMinutes: row.totalMinutes,
    ingredients: ingredientListSchema.parse(row.ingredients),
    steps: stepListSchema.parse(row.steps),
    sourceUrl: row.sourceUrl,
    isVegetarian: row.isVegetarian,
    basedOnId: row.basedOnId,
  };
}
