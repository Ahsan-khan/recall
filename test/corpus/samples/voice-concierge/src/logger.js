'use strict';

const pino = require('pino');

/** The process-wide logger. Modules add the call id with logger.child({ callSid }). */
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: 'voice-concierge' },
  redact: ['req.headers.authorization', '*.apiKey', '*.authToken'],
});

module.exports = logger;
