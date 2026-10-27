// Help articles live in KV as JSON: { title, body, keywords }.
export interface HelpArticle {
  title: string;
  body: string;
  keywords: string[];
}

export async function findRelevantDocs(docs: KVNamespace, question: string, limit = 4): Promise<string> {
  const words = new Set(question.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const { keys } = await docs.list({ limit: 500 });
  const scored: Array<{ article: HelpArticle; score: number }> = [];
  for (const key of keys) {
    const article = await docs.get<HelpArticle>(key.name, 'json');
    if (!article) continue;
    const score = article.keywords.filter((k) => words.has(k)).length;
    if (score > 0) scored.push({ article, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored
    .slice(0, limit)
    .map(({ article }) => `## ${article.title}\n${article.body}`)
    .join('\n\n');
}

export async function cacheKey(question: string): Promise<string> {
  const bytes = new TextEncoder().encode(question.trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return 'answer:' + [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Usage log for the support team's weekly review. Not an AI call.
export const chatLog = {
  async create(kv: KVNamespace, entry: { question: string; answer: string; cached: boolean }): Promise<void> {
    await kv.put(`log:${Date.now()}`, JSON.stringify(entry), { expirationTtl: 60 * 60 * 24 * 30 });
  },
};
