import { openai } from '@ai-sdk/openai';
import { convertToModelMessages, generateText, stepCountIs, streamText, tool, type UIMessage } from 'ai';
import { z } from 'zod';
import { findOrder, searchProducts } from '@/lib/catalog';
import { prisma } from '@/lib/db';
import { RETURNS_POLICY, SHOPPING_ASSISTANT_SYSTEM, WELCOME_PROMPT } from '@/lib/prompts';

export const maxDuration = 30;

// The greeting at the top of the chat window. The CDN caches it for a day.
export async function GET() {
  const { text } = await generateText({
    model: openai('gpt-5-mini'),
    system: SHOPPING_ASSISTANT_SYSTEM,
    prompt: WELCOME_PROMPT,
  });
  return Response.json({ welcome: text }, { headers: { 'cache-control': 's-maxage=86400' } });
}

export async function POST(req: Request) {
  const { messages, chatId }: { messages: UIMessage[]; chatId: string } = await req.json();

  const result = streamText({
    model: openai('gpt-5'),
    system: SHOPPING_ASSISTANT_SYSTEM + '\n\n' + RETURNS_POLICY,
    messages: convertToModelMessages(messages),
    tools: {
      searchProducts: tool({
        description: 'Search the catalog by keyword, with an optional category and a maximum price in dollars.',
        inputSchema: z.object({
          query: z.string(),
          category: z.enum(['tents', 'sleeping', 'packs', 'footwear', 'clothing']).optional(),
          maxPrice: z.number().optional(),
        }),
        execute: async ({ query, category, maxPrice }) => searchProducts(query, { category, maxPrice }),
      }),
      lookupOrder: tool({
        description: 'Look up an order by its number, for example LO-48213.',
        inputSchema: z.object({ orderNumber: z.string() }),
        execute: async ({ orderNumber }) => findOrder(orderNumber),
      }),
    },
    stopWhen: stepCountIs(5),
    onFinish: async ({ text }) => {
      await prisma.chatMessage.create({ data: { chatId, role: 'assistant', content: text } });
    },
  });

  return result.toUIMessageStreamResponse();
}
