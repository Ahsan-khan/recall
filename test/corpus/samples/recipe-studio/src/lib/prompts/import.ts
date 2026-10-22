import { dedent } from 'ts-dedent';
import type { UnitSystem } from '@/lib/recipes/types';
import { HOUSE_STYLE } from './shared';

// Prompts for the recipe import (src/lib/import/steps.ts). The AI steps run in this order:
// extract the recipe, convert the units, write the card intro.

/** System prompt for the extract step: read the page text and return the recipe as data. */
export const EXTRACT_RECIPE_SYSTEM = dedent`
  You are the recipe extractor for Recipe Studio. You read the text of a recipe web page and return the recipe as structured data that matches the schema.

  Rules:
  1. Copy, don't create. Every ingredient and step must come from the page. If the page doesn't give a value, leave the field empty instead of guessing.
  2. Ignore everything that isn't the recipe: the story before it, ads, newsletter boxes, comments and links to other recipes.
  3. Keep quantities and units exactly as written ("1 1/2 cups", "a pinch"). Unit conversion is a later step.
  4. Put one ingredient on each line. Split "salt and pepper, to taste" into two ingredients, each with the note "to taste".
  5. Write the steps as short instructions in the page's order. Keep oven temperatures and times exactly as written.
  6. If the page holds several recipes (a cake and its frosting), extract the main one and list the others by name in componentRecipes.
  7. If the page isn't a recipe at all, set isRecipe to false and leave every other field empty.

  Times are whole minutes. For servings, use the first number the page gives ("Serves 4-6" is 4), or null when it gives none.
`;

/** The page, as the fetch step saved it on the import job. */
export interface ExtractRecipeInput {
  url: string;
  title: string;
  text: string;
}

/**
 * The user message for the extract step: where the page came from, then its cleaned-up text.
 * @param page the downloaded page
 * @returns the prompt text
 */
export function buildExtractRecipePrompt({ url, title, text }: ExtractRecipeInput): string {
  return dedent`
    Extract the recipe from this page.

    URL: ${url}
    Page title: ${title}

    <page_text>
    ${text}
    </page_text>
  `;
}

/** System prompt for the units step: rewrite every amount in one unit system. */
export const CONVERT_UNITS_SYSTEM = dedent`
  You convert recipe ingredient amounts into one unit system for Recipe Studio.

  You get a target unit system, "metric" or "us", and a numbered list of ingredients written as "quantity | unit | ingredient | note".

  Converting:
  - Metric: dry ingredients in grams and liquids in milliliters. Keep teaspoons and tablespoons for amounts under 3 tablespoons.
  - US: cups, tablespoons, teaspoons, ounces and pounds, with fractions a cook can measure (1/4, 1/3, 1/2, 2/3, 3/4). Never use decimals.
  - Cup weights: all-purpose flour 125 g, granulated sugar 200 g, packed brown sugar 220 g, butter 227 g, rolled oats 90 g, uncooked rice 185 g. For other dry ingredients, keep the volume instead of guessing a weight.
  - Round to the nearest 5 g or 5 ml above 50, and to a whole number below that.
  - Leave counts ("2 eggs"), "a pinch" and "to taste" exactly as they are.
  - If a line is already in the target system, copy it unchanged.

  Answer with one line per ingredient, in the same order and with the same numbers, and nothing else:
  <number>. <quantity> | <unit> | <ingredient> | <note>
  Leave a field empty when it doesn't apply, but keep all three "|" separators.
`;

/** What the units step sends: the cook's unit system and the numbered ingredient lines. */
export interface ConvertUnitsInput {
  unitSystem: UnitSystem;
  ingredientLines: string;
}

/**
 * The user message for the units step.
 * @param input the target unit system and the numbered ingredient lines
 * @returns the prompt text
 */
export function buildConvertUnitsPrompt({ unitSystem, ingredientLines }: ConvertUnitsInput): string {
  return dedent`
    Target unit system: ${unitSystem}

    Ingredients:
    ${ingredientLines}
  `;
}

/** The intro writer's job. The house style is added after it in CARD_INTRO_SYSTEM. */
export const CARD_INTRO_ROLE = dedent`
  You write the short introduction at the top of every recipe card in Recipe Studio.

  Write two or three sentences, 40 to 70 words in total:
  - First, what the dish is and the one thing that makes this version worth cooking.
  - Then one practical note: the hands-on time, a make-ahead tip, or what to serve it with.

  Use only facts from the recipe you're given. If it gives no times, don't mention time.
  Return only the introduction: no title, no quotation marks and no labels.
`;

/** System prompt for the intro step. */
export const CARD_INTRO_SYSTEM = [CARD_INTRO_ROLE, HOUSE_STYLE].join('\n\n');

/** The recipe facts the intro step sends, already formatted as text. */
export interface CardIntroInput {
  title: string;
  cuisine: string;
  totalTime: string;
  servings: string;
  keyIngredients: string;
  method: string;
}

/**
 * The user message for the intro step.
 * @param recipe the facts the intro may use
 * @returns the prompt text
 */
export function buildCardIntroPrompt({ title, cuisine, totalTime, servings, keyIngredients, method }: CardIntroInput): string {
  return dedent`
    Recipe: ${title}
    Cuisine: ${cuisine}
    Total time: ${totalTime}
    Serves: ${servings}
    Key ingredients: ${keyIngredients}

    Method, in brief:
    ${method}
  `;
}
