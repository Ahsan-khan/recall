'use strict';

const IORedis = require('ioredis');
const { Queue } = require('bullmq');
const config = require('../config');

const QUEUES = { postCall: 'post-call' };

let redis = null;
let postCallQueue = null;

/**
 * The shared Redis connection for queues and workers (BullMQ needs maxRetriesPerRequest: null).
 * @returns {IORedis}
 */
function connection() {
  redis ??= new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
  return redis;
}

/**
 * Queues post-call processing for a finished call. The job id is the call id, so a repeated
 * Twilio callback never queues the same call twice.
 * @param {string} callSid
 * @returns {Promise<void>}
 */
async function enqueuePostCall(callSid) {
  postCallQueue ??= new Queue(QUEUES.postCall, { connection: connection() });
  await postCallQueue.add('process-call', { callSid }, {
    jobId: callSid,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: 1000,
  });
}

module.exports = { QUEUES, connection, enqueuePostCall };
