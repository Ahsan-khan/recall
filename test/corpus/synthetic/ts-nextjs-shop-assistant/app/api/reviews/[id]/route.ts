import { NextResponse } from 'next/server';
import { summarizeReviews } from '@/lib/ai/reviews';
import { getProduct, listReviews } from '@/lib/catalog';
import { prisma } from '@/lib/db';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = getProduct(id);
  if (!product) {
    return NextResponse.json({ error: 'No product with that id.' }, { status: 404 });
  }

  const cached = await prisma.reviewSummary.findUnique({ where: { productId: id } });
  if (cached) {
    return NextResponse.json({ summary: cached.text, cached: true });
  }

  const reviews = listReviews(id);
  if (reviews.length < 3) {
    return NextResponse.json({ summary: null, cached: false });
  }
  const summary = await summarizeReviews(product, reviews);
  await prisma.reviewSummary.create({ data: { productId: id, text: summary } });
  return NextResponse.json({ summary, cached: false });
}
