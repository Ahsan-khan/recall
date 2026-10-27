export const config = {
  port: Number(process.env.PORT ?? 4100),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://localhost:5432/fernway',
  models: {
    drafting: process.env.FERNWAY_DRAFT_MODEL ?? 'gpt-5-mini',
    scoring: 'gpt-5-mini',
    notes: 'gpt-5',
  },
  digestIntervalMs: 7 * 24 * 60 * 60 * 1000,
};
