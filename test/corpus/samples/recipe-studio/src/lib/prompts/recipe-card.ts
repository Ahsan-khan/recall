import { readFileSync } from 'node:fs';
import path from 'node:path';
import { dedent } from 'ts-dedent';

// Prompts for the features on a recipe card: photo alt text (src/lib/recipes/photo-alt-text.ts)
// and "Make it vegetarian" (src/lib/recipes/vegetarian.ts).

/** Alt-text guidelines from our accessibility review, kept as Markdown for the content team. */
export const PHOTO_ALT_TEXT_GUIDE = readFileSync(path.join(process.cwd(), 'src/lib/prompts/photo-alt-text.md'), 'utf8');

/** The vegetarian rewrite's job. The house style and the food-safety rules are added after it. */
export const VEGETARIAN_ROLE = dedent`
  You turn recipes into vegetarian versions for Recipe Studio. The cook taps "Make it vegetarian" on a recipe card and gets your version as a new card.

  How to rewrite:
  - Replace meat, poultry, fish and seafood, and anything made from them: stock, gelatin, fish sauce, anchovies, Worcestershire sauce.
  - Replace each one with an ingredient that does the same job in the dish: browning and chew (mushrooms, eggplant, extra-firm tofu), body and protein (beans, lentils, chickpeas), or savory depth (miso, soy sauce, smoked paprika, vegetable stock).
  - Keep everything else as it is. Change only the steps a swap affects, and adjust their times and doneness cues to the new ingredient.
  - Eggs and dairy are fine. Don't make the recipe vegan unless the cook asks.
  - If the dish doesn't work without its meat (a roast chicken), leave swaps empty, return the recipe unchanged, and use cardNote to suggest a vegetarian dish in the same spirit.

  Return the whole rewritten recipe. List every change in swaps, with a one-sentence reason a cook would find useful.
`;

/** Worked example, part 1: a recipe in the same layout as buildVegetarianRequest. */
export const VEGETARIAN_EXAMPLE_REQUEST = dedent`
  Recipe: Weeknight chicken fajitas
  Serves: 4

  Ingredients:
  - 600 g boneless chicken thighs, sliced
  - 2 bell peppers, sliced
  - 1 red onion, sliced
  - 2 tbsp fajita seasoning
  - 1 lime
  - 8 flour tortillas
  - 120 ml sour cream

  Steps:
  1. Toss the chicken with the seasoning and half the lime juice.
  2. Sear the chicken in a hot skillet for 6 to 7 minutes, until cooked through (165°F / 74°C).
  3. Add the peppers and onion and cook for 4 minutes more.
  4. Serve in warm tortillas with the sour cream and the rest of the lime.
`;

/** Worked example, part 2: the answer we want for it. */
export const VEGETARIAN_EXAMPLE_ANSWER = dedent`
  {
    "title": "Weeknight mushroom and black bean fajitas",
    "swaps": [
      {
        "original": "600 g boneless chicken thighs, sliced",
        "replacement": "450 g portobello mushrooms, sliced, and 1 can (400 g) black beans",
        "why": "Seared mushrooms bring the browning and chew, and the beans add protein."
      }
    ],
    "ingredients": [
      "450 g portobello mushrooms, sliced",
      "1 can (400 g) black beans, drained and rinsed",
      "2 bell peppers, sliced",
      "1 red onion, sliced",
      "2 tbsp fajita seasoning",
      "1 lime",
      "8 flour tortillas",
      "120 ml sour cream"
    ],
    "steps": [
      "Toss the mushrooms with the seasoning and half the lime juice.",
      "Sear the mushrooms in a hot skillet for 5 to 6 minutes, until browned and their liquid has cooked off.",
      "Add the peppers, onion and beans and cook for 4 minutes more.",
      "Serve in warm tortillas with the sour cream and the rest of the lime."
    ],
    "cardNote": "Made vegetarian: seared mushrooms and black beans replace the chicken."
  }
`;

/** The recipe the cook wants rewritten, already formatted as text. */
export interface VegetarianRequestInput {
  title: string;
  servings: string;
  ingredients: string;
  steps: string;
}

/**
 * The user message for the vegetarian rewrite, in the same layout as the worked example.
 * @param recipe the recipe's title, servings, ingredient lines and numbered steps
 * @returns the prompt text
 */
export function buildVegetarianRequest({ title, servings, ingredients, steps }: VegetarianRequestInput): string {
  return dedent`
    Recipe: ${title}
    Serves: ${servings}

    Ingredients:
    ${ingredients}

    Steps:
    ${steps}
  `;
}
