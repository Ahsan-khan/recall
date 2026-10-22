# Recipe Studio

Recipe Studio is Brightwhisk's recipe app for home cooks. Paste a link to any recipe page and it becomes a clean recipe card: just the ingredients and steps, in your units, with a short intro. Then plan the week with the meal planner, which works from your own recipes and writes the shopping list.

Built with Next.js 15 (App Router), the Vercel AI SDK, Prisma on Postgres and Vercel Blob.

## Getting started

```bash
cp .env.example .env.local   # then fill in the keys
npm install
npm run db:migrate
npm run dev
```

Open http://localhost:3000. You need Node 20.9 or newer, a Postgres database, an OpenAI key and an Anthropic key.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app with Turbopack |
| `npm test` | Runs the unit tests (Vitest). Model calls are mocked, so no keys are needed |
| `npm run typecheck` | Type-checks the whole project |
| `npm run db:studio` | Opens Prisma Studio (the food team edits house swaps here) |

## How the AI features work

All model calls run on the server. Client components only talk to our own API routes.

Models are chosen in one place, `src/lib/ai.ts`: OpenAI (`gpt-4.1-mini`) for structured extraction and photos, Claude (`claude-sonnet-4-5`, `claude-haiku-4-5`) for writing and planning. Features that write plain text go through `generateCopy()` in the same file, which adds our defaults (retries, a 45-second timeout) and logs tokens and time per feature for the cost dashboard.

Every prompt lives in `src/lib/prompts/` and is imported from `@/lib/prompts`. Prompts are written with `ts-dedent`, so they can be indented like the code around them. Two longer guides are Markdown files (`meal-planner.md`, `photo-alt-text.md`) so the food and content teams can edit them without touching code.

### Importing a recipe from a link

`POST /api/import` creates an import job and returns at once; the import runs in the background (`after()`), and the import screen polls `GET /api/import?job=<id>` to show progress. `runRecipeImport()` in `src/lib/import/run-import.ts` runs the steps in order. Each step reads what it needs from the job and saves its result back, so a failed import shows exactly where it stopped.

1. **Fetch the page** (no AI): download the HTML and keep the readable text, without navigation, ads and comments (`fetch-page.ts`).
2. **Extract the recipe**: `generateObject` with the `recipeDraftSchema` zod schema. The prompt holds the page's URL, title and text. The model copies the recipe; it never invents one, and it says when the page isn't a recipe.
3. **Convert the units**: rewrites every amount in the cook's unit system (metric or US), with fixed cup weights for common baking ingredients.
4. **Write the intro**: two or three sentences for the top of the card, in the Brightwhisk house style.
5. **Save** (no AI): the recipe joins the cook's collection.

### Planning the week

The planner is a chat (`POST /api/meal-plan/chat`, `streamText`). Its system prompt is built for each request: the planner guide, the food-safety rules, the voice for the cook's experiment arm, a line about the cook, and their diet settings (allergies are hard rules). The planner has three tools: `searchRecipes` (the cook's own recipes only), `saveMealPlan`, and `writeShoppingList`, which combines the week's ingredients into one list grouped by store section.

The planner voice is an A/B test (`planner-voice-2026-10` in `src/lib/flags.ts`): half of the cooks get the concise voice, half get the coach.

### On a recipe card

- **Photo alt text**: when a cook uploads a photo, `writePhotoAltText()` sends it to the vision model with the recipe title and the cook's caption, and saves one or two sentences of alt text for screen readers.
- **Make it vegetarian**: `makeVegetarianVersion()` rewrites the recipe with vegetarian swaps and saves it as a new card linked to the original. The prompt starts with a worked example, and adds the test kitchen's current favorite swaps from the `HouseSwap` table.

### Shared prompt pieces

- `HOUSE_STYLE` is used by the card intro and the vegetarian rewrite.
- `FOOD_SAFETY_RULES` is used by the meal planner and the vegetarian rewrite. Changes to it need a review with our food-safety consultant.

## Project layout

```
prisma/schema.prisma        data model
src/app/                    pages and API routes
src/components/             client components (import form, planner chat)
src/lib/ai.ts               models and generateCopy()
src/lib/prompts/            every prompt, plus the two Markdown guides
src/lib/import/             the recipe import: fetch, steps, job storage, runner
src/lib/meal-plans/         planner tools, week plans, shopping list
src/lib/recipes/            recipe storage, types, units, alt text, vegetarian rewrite
tests/                      Vitest unit tests
```

## Contributing

Run `npm test` and `npm run typecheck` before you open a pull request. When you change a prompt, paste a before and after example of the model's output in the pull request description.
