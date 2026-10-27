import { JOB_SUMMARY_SYSTEM, OVERDUE_DIGEST_SYSTEM } from '@acme/prompts';
import { anthropic, MODEL, textOf } from './anthropic';
import { listOverdueJobs, saveDigest, type Job } from './db';

/**
 * The brief a technician reads before arriving at a job.
 * @param job the job, with its equipment and visit history
 */
export async function summarizeJobForTechnician(job: Job): Promise<string> {
  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 400,
    system: JOB_SUMMARY_SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Customer report: ${job.customerReport}\nAddress notes: ${job.addressNotes ?? 'none'}\nEquipment: ${job.equipment.map((e) => `${e.kind} ${e.model} (${e.ageYears} years)`).join('; ')}\nLast visits: ${job.history.slice(0, 2).join(' | ')}`,
      },
    ],
  });
  return textOf(message);
}

/** Runs every 15 minutes from server.ts. */
export async function sendOverdueDigest(): Promise<void> {
  const overdue = await listOverdueJobs();
  if (overdue.length === 0) return;
  const lines = overdue.map((job) => `${job.town}: ${Math.round(job.minutesLate)} minutes late (job ${job.id})`);
  const message = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 500,
    system: OVERDUE_DIGEST_SYSTEM,
    messages: [{ role: 'user', content: lines.join('\n') }],
  });
  await saveDigest(textOf(message));
}
