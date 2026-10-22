import type { ImportJob as ImportJobRow, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { recipeDraftSchema, recipePageSchema, type RecipeDraft, type RecipePage } from '@/lib/recipes/types';

export type ImportStatus =
  | 'queued'
  | 'page_fetched'
  | 'extracted'
  | 'units_converted'
  | 'intro_written'
  | 'done'
  | 'failed';

/** One pasted recipe link on its way to becoming a recipe card. */
export interface ImportJob {
  id: string;
  cookId: string;
  url: string;
  status: ImportStatus;
  page: RecipePage | null;
  draft: RecipeDraft | null;
  intro: string | null;
  recipeId: string | null;
  error: string | null;
}

export type ImportJobPatch = Partial<Pick<ImportJob, 'status' | 'page' | 'draft' | 'intro' | 'recipeId' | 'error'>>;

/**
 * Creates a queued import job for a recipe link.
 * @param input the cook and the link they pasted
 * @returns the new job
 */
export async function createImportJob(input: { cookId: string; url: string }): Promise<ImportJob> {
  const row = await prisma.importJob.create({ data: input });
  return toImportJob(row);
}

/**
 * Loads an import job.
 * @param jobId the job id
 * @returns the job
 */
export async function getImportJob(jobId: string): Promise<ImportJob> {
  const row = await prisma.importJob.findUniqueOrThrow({ where: { id: jobId } });
  return toImportJob(row);
}

/**
 * Saves a step's result on the job.
 * @param jobId the job id
 * @param patch the fields the step changed
 */
export async function updateImportJob(jobId: string, patch: ImportJobPatch): Promise<void> {
  const { page, draft, ...columns } = patch;
  await prisma.importJob.update({
    where: { id: jobId },
    data: {
      ...columns,
      ...(page ? { page: page as Prisma.InputJsonObject } : {}),
      ...(draft ? { draft: draft as Prisma.InputJsonObject } : {}),
    },
  });
}

/**
 * Marks the job failed, with a message the import screen can show the cook.
 * @param jobId the job id
 * @param error what went wrong
 */
export async function failImportJob(jobId: string, error: unknown): Promise<void> {
  const known = error instanceof Error && (error.name === 'ImportStepError' || error.name === 'PageFetchError');
  const message = known ? error.message : 'Something went wrong while importing this recipe. Try again in a minute.';
  console.error(JSON.stringify({ event: 'import.failed', jobId, error: String(error) }));
  await prisma.importJob.update({ where: { id: jobId }, data: { status: 'failed', error: message } });
}

function toImportJob(row: ImportJobRow): ImportJob {
  return {
    id: row.id,
    cookId: row.cookId,
    url: row.url,
    status: row.status as ImportStatus,
    page: row.page ? recipePageSchema.parse(row.page) : null,
    draft: row.draft ? recipeDraftSchema.parse(row.draft) : null,
    intro: row.intro,
    recipeId: row.recipeId,
    error: row.error,
  };
}
