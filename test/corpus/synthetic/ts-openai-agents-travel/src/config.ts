export const config = {
  port: Number(process.env.PORT ?? 8080),
  databasePath: process.env.DATABASE_PATH ?? 'wayfarer.db',
  guidesDir: process.env.GUIDES_DIR ?? 'guides',
  guideRefreshHours: 24,
};
