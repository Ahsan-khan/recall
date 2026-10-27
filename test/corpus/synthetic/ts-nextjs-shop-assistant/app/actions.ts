'use server';

import { openai } from '@ai-sdk/openai';
import { generateText } from 'ai';
import { getProduct } from '@/lib/catalog';
import { PRODUCT_QA_SYSTEM } from '@/lib/prompts';

export async function askAboutProduct(productId: string, question: string): Promise<string> {
  const product = getProduct(productId);
  if (!product) {
    return 'That product is no longer in the catalog.';
  }
  const { text } = await generateText({
    model: openai('gpt-5-mini'),
    system: PRODUCT_QA_SYSTEM,
    prompt: `Product details:\n${JSON.stringify(product, null, 2)}\n\nShopper question: ${question}`,
  });
  return text;
}
