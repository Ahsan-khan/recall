import { generateObject } from 'ai';
import { generateCopy, models } from '@/lib/ai';
import { getCookProfile } from '@/lib/cooks';
import {
  CARD_INTRO_SYSTEM,
  CONVERT_UNITS_SYSTEM,
  EXTRACT_RECIPE_SYSTEM,
  buildCardIntroPrompt,
  buildConvertUnitsPrompt,
  buildExtractRecipePrompt,
} from '@/lib/prompts';
import { saveRecipe } from '@/lib/recipes/repository';
import { recipeDraftSchema, type Ingredient, type RecipeDraft, type RecipePage } from '@/lib/recipes/types';
import { formatMinutes } from '@/lib/recipes/units';
import { fetchRecipePage } from './fetch-page';
import { getImportJob, updateImportJob, type ImportJob } from './jobs';

// The steps of a recipe import, in the order run-import.ts runs them. Each step loads the job,
// does one thing and saves its result on the job, so the import screen can show progress and a
// failed import shows where it stopped.

/** A step that can't go on, with a message the import screen can show the cook. */
export class ImportStepError extends Error {
  constructor(
    readonly code: 'missing_input' | 'not_a_recipe',
    message: string,
  ) {
    super(message);
    this.name = 'ImportStepError';
  }
}

/**
 * Step 1: downloads the page and keeps its cleaned-up text on the job.
 * @param jobId the import job
 */
export async function fetchPageStep(jobId: string): Promise<void> {
  const job = await getImportJob(jobId);
  const page = await fetchRecipePage(job.url);
  await updateImportJob(jobId, { status: 'page_fetched', page });
}

/**
 * Step 2 (AI): reads the recipe out of the page text as structured data.
 * @param jobId the import job
 */
export async function extractRecipeStep(jobId: string): Promise<void> {
  const job = await getImportJob(jobId);
  const page = requirePage(job);

  const { object: draft } = await generateObject({
    model: models.extraction,
    schema: recipeDraftSchema,
    schemaName: 'recipe',
    system: EXTRACT_RECIPE_SYSTEM,
    prompt: buildExtractRecipePrompt(page),
  });

  if (!draft.isRecipe) {
    throw new ImportStepError('not_a_recipe', "We couldn't find a recipe on that page.");
  }
  await updateImportJob(jobId, { status: 'extracted', draft });
}

/**
 * Step 3 (AI): rewrites every amount in the cook's unit system, metric or US.
 * @param jobId the import job
 */
export async function convertUnitsStep(jobId: string): Promise<void> {
  const job = await getImportJob(jobId);
  const draft = requireDraft(job);
  const cook = await getCookProfile(job.cookId);

  const answer = await generateCopy({
    feature: 'convert-units',
    system: CONVERT_UNITS_SYSTEM,
    prompt: buildConvertUnitsPrompt({
      unitSystem: cook.unitSystem,
      ingredientLines: numberIngredientLines(draft.ingredients),
    }),
    model: models.utility,
    maxOutputTokens: 1200,
  });

  const ingredients = parseConvertedLines(answer, draft.ingredients);
  await updateImportJob(jobId, { status: 'units_converted', draft: { ...draft, ingredients } });
}

/**
 * Step 4 (AI): writes the short intro at the top of the recipe card.
 * @param jobId the import job
 */
export async function writeIntroStep(jobId: string): Promise<void> {
  const job = await getImportJob(jobId);
  const draft = requireDraft(job);

  const intro = await generateCopy({
    feature: 'card-intro',
    system: CARD_INTRO_SYSTEM,
    prompt: buildCardIntroPrompt({
      title: draft.title,
      cuisine: draft.cuisine ?? 'not stated',
      totalTime: draft.totalMinutes ? formatMinutes(draft.totalMinutes) : 'not stated',
      servings: draft.servings ? String(draft.servings) : 'not stated',
      keyIngredients: keyIngredients(draft.ingredients).join(', '),
      method: draft.steps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
    }),
  });

  await updateImportJob(jobId, { status: 'intro_written', intro });
}

/**
 * Step 5: saves the finished recipe to the cook's collection.
 * @param jobId the import job
 * @returns the new recipe's id
 */
export async function publishRecipeStep(jobId: string): Promise<string> {
  const job = await getImportJob(jobId);
  const draft = requireDraft(job);
  const recipe = await saveRecipe({
    cookId: job.cookId,
    title: draft.title,
    intro: job.intro,
    cuisine: draft.cuisine,
    servings: draft.servings,
    totalMinutes: draft.totalMinutes,
    ingredients: draft.ingredients,
    steps: draft.steps,
    sourceUrl: job.url,
  });
  await updateImportJob(jobId, { status: 'done', recipeId: recipe.id });
  return recipe.id;
}

/**
 * Reads the numbered "quantity | unit | ingredient | note" lines the units prompt asks for.
 * An ingredient whose line is missing or garbled keeps its original amount.
 * @param answer the model's answer
 * @param original the ingredients that were sent, in order
 * @returns one ingredient per original
 */
export function parseConvertedLines(answer: string, original: Ingredient[]): Ingredient[] {
  const converted = new Map<number, Ingredient>();
  for (const line of answer.split('\n')) {
    const match = /^(\d+)\.\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const fields = match[2].split('|').map((field) => field.trim());
    if (fields.length !== 4 || !fields[2]) continue;
    const [quantity, unit, item, note] = fields;
    converted.set(Number(match[1]), { quantity, unit, item, note });
  }
  return original.map((ingredient, index) => converted.get(index + 1) ?? ingredient);
}

function requirePage(job: ImportJob): RecipePage {
  if (!job.page) throw new ImportStepError('missing_input', 'The page has not been downloaded yet.');
  return job.page;
}

function requireDraft(job: ImportJob): RecipeDraft {
  if (!job.draft) throw new ImportStepError('missing_input', 'The recipe has not been extracted yet.');
  return job.draft;
}

function numberIngredientLines(ingredients: Ingredient[]): string {
  return ingredients
    .map(({ quantity, unit, item, note }, index) => `${index + 1}. ${quantity} | ${unit} | ${item} | ${note}`)
    .join('\n');
}

/** The first few ingredients that aren't pantry basics, for the intro. */
function keyIngredients(ingredients: Ingredient[]): string[] {
  const basics = /^(salt|kosher salt|pepper|black pepper|water|oil|olive oil|vegetable oil|sugar)$/i;
  return ingredients
    .map((ingredient) => ingredient.item)
    .filter((item) => !basics.test(item))
    .slice(0, 5);
}
