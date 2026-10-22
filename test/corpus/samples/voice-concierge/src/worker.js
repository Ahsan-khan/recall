'use strict';

const { Worker } = require('bullmq');
const logger = require('./logger');
const { QUEUES, connection } = require('./services/jobs');
const { runPostCallPipeline } = require('./postcall/pipeline');

// Post-call processing runs here, off the call server: one job per finished call. BullMQ retries
// a failed job with backoff, and the pipeline resumes at the step that failed.
const worker = new Worker(QUEUES.postCall, (job) => runPostCallPipeline(job.data.callSid), {
  connection: connection(),
  concurrency: 4,
});

worker.on('completed', (job) => logger.info({ callSid: job.data.callSid }, 'post-call job done'));
worker.on('failed', (job, error) => {
  logger.error({ err: error, callSid: job?.data.callSid, attempt: job?.attemptsMade }, 'post-call job failed');
});

process.on('SIGTERM', async () => {
  await worker.close();
  process.exit(0);
});
