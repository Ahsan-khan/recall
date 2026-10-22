import { describe, expect, it, vi } from 'vitest';
import { failImportJob } from '@/lib/import/jobs';
import { runRecipeImport } from '@/lib/import/run-import';
import {
  convertUnitsStep,
  extractRecipeStep,
  fetchPageStep,
  publishRecipeStep,
  writeIntroStep,
} from '@/lib/import/steps';

vi.mock('@/lib/import/jobs', () => ({ failImportJob: vi.fn() }));
vi.mock('@/lib/import/steps', () => ({
  fetchPageStep: vi.fn(),
  extractRecipeStep: vi.fn(),
  convertUnitsStep: vi.fn(),
  writeIntroStep: vi.fn(),
  publishRecipeStep: vi.fn(),
}));

const steps = { fetchPageStep, extractRecipeStep, convertUnitsStep, writeIntroStep, publishRecipeStep };

describe('runRecipeImport', () => {
  it('runs every step once, in order', async () => {
    const ran: string[] = [];
    for (const [name, step] of Object.entries(steps)) {
      vi.mocked(step).mockImplementationOnce(async () => {
        ran.push(name);
        return undefined as never;
      });
    }

    await runRecipeImport('job_7');

    expect(ran).toEqual(['fetchPageStep', 'extractRecipeStep', 'convertUnitsStep', 'writeIntroStep', 'publishRecipeStep']);
    for (const step of Object.values(steps)) {
      expect(step).toHaveBeenCalledWith('job_7');
    }
    expect(failImportJob).not.toHaveBeenCalled();
  });

  it('stops at the step that fails and records the failure on the job', async () => {
    const failure = new Error('The recipe site answered with an error (HTTP 503).');
    vi.mocked(extractRecipeStep).mockRejectedValueOnce(failure);

    await runRecipeImport('job_8');

    expect(fetchPageStep).toHaveBeenCalledWith('job_8');
    expect(convertUnitsStep).not.toHaveBeenCalled();
    expect(publishRecipeStep).not.toHaveBeenCalled();
    expect(failImportJob).toHaveBeenCalledWith('job_8', failure);
  });
});
