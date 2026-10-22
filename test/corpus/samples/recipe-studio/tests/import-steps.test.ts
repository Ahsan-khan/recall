import { generateObject, generateText } from 'ai';
import { describe, expect, it, vi } from 'vitest';
import { getCookProfile } from '@/lib/cooks';
import { getImportJob, updateImportJob, type ImportJob } from '@/lib/import/jobs';
import { convertUnitsStep, extractRecipeStep, ImportStepError, parseConvertedLines } from '@/lib/import/steps';
import type { RecipeDraft } from '@/lib/recipes/types';

// The model calls are mocked: these tests check what each step sends and what it saves,
// never what a model would answer.
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateObject: vi.fn(),
  generateText: vi.fn(),
}));
vi.mock('@/lib/import/jobs', () => ({ getImportJob: vi.fn(), updateImportJob: vi.fn() }));
vi.mock('@/lib/import/fetch-page', () => ({ fetchRecipePage: vi.fn() }));
vi.mock('@/lib/cooks', () => ({ getCookProfile: vi.fn() }));
vi.mock('@/lib/recipes/repository', () => ({ saveRecipe: vi.fn() }));

const page = {
  url: 'https://www.example.com/recipes/brown-butter-banana-bread',
  title: 'Brown Butter Banana Bread',
  text: 'Brown Butter Banana Bread\nServes 10\n2 cups all-purpose flour\n1/2 cup butter, browned and cooled\n3 ripe bananas, mashed',
};

const draft: RecipeDraft = {
  isRecipe: true,
  title: 'Brown butter banana bread',
  cuisine: 'American',
  servings: 10,
  totalMinutes: 75,
  ingredients: [
    { quantity: '2', unit: 'cups', item: 'all-purpose flour', note: '' },
    { quantity: '1/2', unit: 'cup', item: 'butter', note: 'browned and cooled' },
    { quantity: '3', unit: '', item: 'ripe bananas', note: 'mashed' },
  ],
  steps: [
    'Heat the oven to 350°F.',
    'Brown the butter and let it cool.',
    'Mix everything, pour into a loaf pan and bake for 55 minutes.',
  ],
  componentRecipes: [],
};

function importJob(overrides: Partial<ImportJob>): ImportJob {
  return {
    id: 'job_1',
    cookId: 'cook_1',
    url: page.url,
    status: 'page_fetched',
    page,
    draft: null,
    intro: null,
    recipeId: null,
    error: null,
    ...overrides,
  };
}

describe('parseConvertedLines', () => {
  it('reads one numbered line per ingredient', () => {
    const answer = '1. 250 | g | all-purpose flour |\n2. 115 | g | butter | browned and cooled\n3. 3 |  | ripe bananas | mashed';
    expect(parseConvertedLines(answer, draft.ingredients)).toEqual([
      { quantity: '250', unit: 'g', item: 'all-purpose flour', note: '' },
      { quantity: '115', unit: 'g', item: 'butter', note: 'browned and cooled' },
      { quantity: '3', unit: '', item: 'ripe bananas', note: 'mashed' },
    ]);
  });

  it('keeps the original ingredient when its line is missing or garbled', () => {
    const answer = 'Here you go:\n1. 250 | g | all-purpose flour |\n3. three bananas';
    expect(parseConvertedLines(answer, draft.ingredients)).toEqual([
      { quantity: '250', unit: 'g', item: 'all-purpose flour', note: '' },
      draft.ingredients[1],
      draft.ingredients[2],
    ]);
  });
});

describe('extractRecipeStep', () => {
  it('saves the extracted recipe on the job', async () => {
    vi.mocked(getImportJob).mockResolvedValue(importJob({}));
    vi.mocked(generateObject).mockResolvedValue({ object: draft } as never);

    await extractRecipeStep('job_1');

    expect(updateImportJob).toHaveBeenCalledWith('job_1', { status: 'extracted', draft });
  });

  it('stops the import when the page has no recipe', async () => {
    vi.mocked(getImportJob).mockResolvedValue(importJob({}));
    vi.mocked(generateObject).mockResolvedValue({ object: { ...draft, isRecipe: false } } as never);

    await expect(extractRecipeStep('job_1')).rejects.toBeInstanceOf(ImportStepError);
    expect(updateImportJob).not.toHaveBeenCalled();
  });
});

describe('convertUnitsStep', () => {
  it("asks for the cook's unit system and saves the converted amounts", async () => {
    vi.mocked(getImportJob).mockResolvedValue(importJob({ status: 'extracted', draft }));
    vi.mocked(getCookProfile).mockResolvedValue({
      id: 'cook_1',
      displayName: 'Maya Okafor',
      householdSize: 3,
      unitSystem: 'metric',
      diet: { style: 'none', avoid: [], allergies: [], notes: null },
    });
    vi.mocked(generateText).mockResolvedValue({
      text: '1. 250 | g | all-purpose flour |\n2. 115 | g | butter | browned and cooled\n3. 3 |  | ripe bananas | mashed',
      usage: { inputTokens: 412, outputTokens: 38, totalTokens: 450 },
      response: { modelId: 'claude-haiku-4-5' },
    } as never);

    await convertUnitsStep('job_1');

    const sent = vi.mocked(generateText).mock.calls[0][0];
    expect(sent.prompt).toContain('Target unit system: metric');
    expect(sent.prompt).toContain('2. 1/2 | cup | butter | browned and cooled');
    expect(updateImportJob).toHaveBeenCalledWith('job_1', {
      status: 'units_converted',
      draft: expect.objectContaining({
        ingredients: expect.arrayContaining([{ quantity: '115', unit: 'g', item: 'butter', note: 'browned and cooled' }]),
      }),
    });
  });
});
