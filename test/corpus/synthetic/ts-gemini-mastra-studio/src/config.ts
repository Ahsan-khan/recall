/** Settings read once at start-up. Everything secret comes from the environment. */
export const config = {
  port: Number(process.env.PORT ?? 4310),
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  textModel: process.env.REELWRIGHT_TEXT_MODEL ?? 'gemini-2.5-flash',
  reviewModel: 'gemini-2.5-pro',
  maxShots: 24,
  slackWebhook: process.env.SLACK_WEBHOOK_URL ?? '',
  weatherUrl: process.env.WEATHER_URL ?? '',
  dataDir: process.env.REELWRIGHT_DATA ?? './data',
};
