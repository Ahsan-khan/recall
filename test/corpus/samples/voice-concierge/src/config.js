'use strict';

require('dotenv').config();

/**
 * Runtime configuration. Secrets come from the environment (see .env.example); everything else is
 * checked in, so a change to a model or a shared prompt fragment shows up in code review.
 */
const config = {
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 8080,
  // Host name Twilio uses to reach us, for webhooks and the media stream.
  publicHost: process.env.PUBLIC_HOST || 'localhost:8080',
  databaseUrl: process.env.DATABASE_URL || 'postgres://concierge:concierge@localhost:5432/concierge',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  mediaDir: process.env.MEDIA_DIR || 'media',
  adminToken: process.env.ADMIN_TOKEN,

  openai: {
    apiKey: process.env.OPENAI_API_KEY,
  },

  models: {
    text: 'gpt-4.1-mini',
    extraction: 'gpt-4.1',
    transcription: 'gpt-4o-transcribe',
    speech: 'gpt-4o-mini-tts',
  },

  realtime: {
    url: 'wss://api.openai.com/v1/realtime',
    model: 'gpt-realtime',
    voice: 'marin',
    inputTranscriptionModel: 'gpt-4o-mini-transcribe',
    // Longer calls are wrapped up politely; the concierge gets a time check two minutes before.
    maxCallMinutes: 12,
  },

  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    smsFrom: process.env.TWILIO_SMS_FROM,
    validateSignatures: process.env.NODE_ENV === 'production',
  },

  pms: {
    baseUrl: process.env.PMS_BASE_URL || 'https://pms.example.com/api/v1',
    apiKey: process.env.PMS_API_KEY,
  },

  crm: {
    baseUrl: process.env.CRM_BASE_URL || 'https://crm.example.com/api/v2',
    apiKey: process.env.CRM_API_KEY,
  },

  // Wording shared by several prompts. Product owns these lines: change them here, not in the
  // prompts that use them, so every prompt stays in step.
  promptFragments: {
    brandVoice: 'Brand voice: warm, calm and specific, like an experienced night manager. Plain words, no slang, no hype. Never promise anything the hotel has not confirmed.',
    privacy: 'Privacy: never repeat card numbers, security codes, passwords or full dates of birth, even if the caller said them; write "[payment details removed]" instead. Refer to other guests by room number only, never by name.',
  },
};

module.exports = config;
