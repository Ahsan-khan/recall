import { Worker } from 'bullmq';
import { pino } from 'pino';
import { connection, QUEUES } from './clients';
import { processCallFollowUp } from './jobs/call-follow-up';
import { processInboundReply } from './jobs/inbound-reply';
import { processSendEmail } from './jobs/send-email';

const log = pino({ name: 'worker' });

const workers = [
  new Worker(QUEUES.callFollowUp, processCallFollowUp, { connection, concurrency: 4 }),
  new Worker(QUEUES.inboundReply, processInboundReply, { connection, concurrency: 8 }),
  new Worker(QUEUES.emailSend, processSendEmail, {
    connection,
    concurrency: 16,
    // Stay well under the email provider's rate limit.
    limiter: { max: 50, duration: 60_000 },
  }),
];

for (const worker of workers) {
  worker.on('failed', (job, error) => {
    log.error({ queue: worker.name, jobId: job?.id, attempts: job?.attemptsMade, err: error }, 'job failed');
  });
}

log.info({ queues: workers.map((worker) => worker.name) }, 'Pipewright worker started');

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  log.info({ signal }, 'shutting down; waiting for running jobs');
  await Promise.all(workers.map((worker) => worker.close()));
  await connection.quit();
  process.exit(0);
}

process.once('SIGTERM', (signal) => void shutdown(signal));
process.once('SIGINT', (signal) => void shutdown(signal));
