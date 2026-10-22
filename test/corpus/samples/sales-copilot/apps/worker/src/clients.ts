import { GoogleGenAI } from '@google/genai';
import { Redis } from 'ioredis';
import OpenAI from 'openai';
import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  OPENAI_API_KEY: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  RESEND_API_KEY: z.string().min(1),
  EMAIL_FROM_DOMAIN: z.string().min(1),
});

/** Settings read once from the environment. The worker refuses to start when one is missing. */
export const config = Env.parse(process.env);

/** BullMQ needs maxRetriesPerRequest: null on the connection its workers block on. */
export const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

export const openai = new OpenAI({ apiKey: config.OPENAI_API_KEY, maxRetries: 3 });

export const genai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });

/** Gemini reads long call transcripts; OpenAI writes the emails and sorts replies. */
export const MODELS = {
  callSummary: 'gemini-2.5-pro',
  nextSteps: 'gemini-2.5-flash',
  followUp: 'gpt-5-mini',
  replyTriage: 'gpt-5-nano',
} as const;

export const QUEUES = {
  callFollowUp: 'call-follow-up',
  inboundReply: 'inbound-reply',
  emailSend: 'email-send',
} as const;
