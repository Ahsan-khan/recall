import { openai } from '@ai-sdk/openai';
import { generateObject } from 'ai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireStaff } from '@/lib/db';
import { SPEC_SHEET_EXTRACTION } from '@/lib/prompts';

const ProductRecord = z.object({
  name: z.string(),
  category: z.enum(['tents', 'sleeping', 'packs', 'footwear', 'clothing']),
  weightGrams: z.number().nullable(),
  packedSize: z.string().nullable(),
  temperatureRatingC: z.number().nullable(),
  materials: z.array(z.string()),
});

// Staff paste a supplier spec sheet; the merch tool shows the record for review before saving.
export async function POST(req: Request) {
  await requireStaff(req);
  const { sheetText } = (await req.json()) as { sheetText?: string };
  if (!sheetText || sheetText.length > 20000) {
    return NextResponse.json({ error: 'Paste a spec sheet under 20,000 characters.' }, { status: 400 });
  }

  const { object } = await generateObject({
    model: openai('gpt-5-mini'),
    schema: ProductRecord,
    prompt: SPEC_SHEET_EXTRACTION + '\n\nSpec sheet:\n' + sheetText,
  });

  return NextResponse.json({ product: object });
}
