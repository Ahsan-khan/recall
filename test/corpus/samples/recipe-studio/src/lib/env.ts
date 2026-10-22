import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  OPENAI_API_KEY: z.string().min(1, 'Set OPENAI_API_KEY (recipe extraction and photo alt text use OpenAI).'),
  ANTHROPIC_API_KEY: z.string().min(1, 'Set ANTHROPIC_API_KEY (writing and the meal planner use Claude).'),
  BLOB_READ_WRITE_TOKEN: z.string().min(1, 'Set BLOB_READ_WRITE_TOKEN for recipe photo uploads.'),
  IMPORT_USER_AGENT: z.string().min(1).default('RecipeStudioBot/1.0 (+https://recipestudio.brightwhisk.example/bot)'),
});

/**
 * Server settings from the environment, checked once when the server starts, so a missing key
 * fails with a clear message instead of a confusing error halfway through a request.
 */
export const env = envSchema.parse(process.env);
