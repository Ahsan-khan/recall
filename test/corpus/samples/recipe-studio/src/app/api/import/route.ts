import { after, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireCookId } from '@/lib/cooks';
import { createImportJob, getImportJob } from '@/lib/import/jobs';
import { runRecipeImport } from '@/lib/import/run-import';

export const maxDuration = 120;

const importRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .url()
    .refine((value) => /^https?:\/\//.test(value), 'Use a link that starts with http:// or https://.'),
});

/**
 * Starts importing a recipe link. The import runs in the background after the response is sent;
 * the import screen polls GET /api/import?job=<id> for progress.
 * @param request a JSON body with the recipe link
 * @returns 202 with the job id
 */
export async function POST(request: Request) {
  const cookId = await requireCookId();
  const parsed = importRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Paste the full link to a recipe page.' }, { status: 400 });
  }

  const job = await createImportJob({ cookId, url: parsed.data.url });
  after(() => runRecipeImport(job.id));
  return NextResponse.json({ jobId: job.id }, { status: 202 });
}

/**
 * How far an import has got.
 * @param request GET /api/import?job=<id>
 * @returns the job's status, and the recipe id or an error message when it has finished
 */
export async function GET(request: Request) {
  const cookId = await requireCookId();
  const jobId = new URL(request.url).searchParams.get('job');
  if (!jobId) {
    return NextResponse.json({ error: 'Missing job id.' }, { status: 400 });
  }

  const job = await getImportJob(jobId).catch(() => null);
  if (!job || job.cookId !== cookId) {
    return NextResponse.json({ error: 'Import not found.' }, { status: 404 });
  }
  return NextResponse.json({ status: job.status, recipeId: job.recipeId, error: job.error });
}
