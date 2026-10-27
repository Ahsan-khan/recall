import { openai } from '@ai-sdk/openai';
import { generateText } from 'ai';
import type { Product, Review } from '@/lib/catalog';
import { REVIEW_SUMMARY_SYSTEM } from '@/lib/prompts';

/**
 * Summarizes a product's reviews into three bullet points for the top of the product page.
 * @param product the product the reviews are about
 * @param reviews its published reviews
 * @returns the summary, as Markdown bullets
 */
export async function summarizeReviews(product: Product, reviews: Review[]): Promise<string> {
  const reviewLines = reviews.map((review) => `- ${review.title}: ${review.body}`).join('\n');
  const { text } = await generateText({
    model: openai('gpt-5-mini'),
    system: REVIEW_SUMMARY_SYSTEM,
    prompt: `Product: ${product.name} (${product.category})\n\nReviews:\n${reviewLines}`,
    maxOutputTokens: 400,
  });
  return text.trim();
}
