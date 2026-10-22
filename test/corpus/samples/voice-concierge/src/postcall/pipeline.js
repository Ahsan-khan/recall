'use strict';

const calls = require('../storage/calls');
const logger = require('../logger');
const { transcribeCall } = require('./transcribe');
const { summarizeCall } = require('./summarize');
const { extractCrmNote } = require('./crm-notes');
const { draftFollowUpEmail } = require('./followup-email');

/**
 * Post-call processing for one finished call: transcribe the recording, summarize it for the
 * staff, extract the CRM note, then draft the follow-up email. Each step reads the call record and
 * saves its own output, so a retried job picks up at the step that failed.
 * @param {string} callSid
 * @returns {Promise<void>}
 */
async function runPostCallPipeline(callSid) {
  const log = logger.child({ callSid, pipeline: 'post-call' });
  const done = await calls.completedSteps(callSid);

  if (!done.has('transcript')) {
    await transcribeCall(callSid);
    log.info('transcribed');
  }
  if (!done.has('summary')) {
    await summarizeCall(callSid);
    log.info('summarized');
  }
  if (!done.has('crm_note')) {
    await extractCrmNote(callSid);
    log.info('crm note saved');
  }
  if (!done.has('follow_up_draft')) {
    const draft = await draftFollowUpEmail(callSid);
    log.info({ drafted: draft !== null }, 'follow-up email step finished');
  }

  await calls.update(callSid, { processedAt: new Date() });
}

module.exports = { runPostCallPipeline };
