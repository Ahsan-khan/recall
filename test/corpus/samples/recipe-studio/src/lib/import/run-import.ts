import { failImportJob } from './jobs';
import { convertUnitsStep, extractRecipeStep, fetchPageStep, publishRecipeStep, writeIntroStep } from './steps';

/**
 * Runs a recipe import from start to finish, one step after another: download the page, extract
 * the recipe, convert the units, write the card intro, save the recipe.
 *
 * POST /api/import starts it in the background with after(), and the import screen polls the
 * job's status while it runs. A failure is saved on the job with a message for the cook.
 * @param jobId the import job created by POST /api/import
 */
export async function runRecipeImport(jobId: string): Promise<void> {
  try {
    await fetchPageStep(jobId);
    await extractRecipeStep(jobId);
    await convertUnitsStep(jobId);
    await writeIntroStep(jobId);
    await publishRecipeStep(jobId);
  } catch (error) {
    await failImportJob(jobId, error);
  }
}
