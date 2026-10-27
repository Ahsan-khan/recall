import { prisma } from '@/lib/db';

export type Category = 'tents' | 'sleeping' | 'packs' | 'footwear' | 'clothing';

export interface Product {
  id: string;
  name: string;
  category: Category;
  priceCents: number;
  weightGrams: number;
  tags: string[];
}

export interface Review {
  productId: string;
  title: string;
  body: string;
  rating: 1 | 2 | 3 | 4 | 5;
}

export interface OrderStatus {
  number: string;
  status: 'processing' | 'shipped' | 'delivered' | 'returned';
  carrier: string | null;
  trackingUrl: string | null;
}

// The catalog is small enough to ship with the app; the nightly import job rewrites this list.
const PRODUCTS: Product[] = [
  { id: 'tent-ridgeline-2', name: 'Ridgeline 2 Tent', category: 'tents', priceCents: 34900, weightGrams: 1650, tags: ['backpacking', '3-season'] },
  { id: 'tent-basin-4', name: 'Basin 4 Family Tent', category: 'tents', priceCents: 42900, weightGrams: 6200, tags: ['car camping'] },
  { id: 'bag-alder-20', name: 'Alder 20 Down Bag', category: 'sleeping', priceCents: 27900, weightGrams: 910, tags: ['down', '-7C'] },
  { id: 'pad-drift-r4', name: 'Drift R4 Sleeping Pad', category: 'sleeping', priceCents: 15900, weightGrams: 480, tags: ['insulated'] },
  { id: 'pack-switchback-55', name: 'Switchback 55 Pack', category: 'packs', priceCents: 23900, weightGrams: 1420, tags: ['multi-day'] },
  { id: 'boot-talus-mid', name: 'Talus Mid Boot', category: 'footwear', priceCents: 18900, weightGrams: 1140, tags: ['waterproof'] },
  { id: 'jacket-squall', name: 'Squall Rain Jacket', category: 'clothing', priceCents: 16900, weightGrams: 310, tags: ['waterproof', 'packable'] },
];

const REVIEWS: Review[] = [
  { productId: 'tent-ridgeline-2', title: 'Light and roomy', body: 'Two of us fit with gear inside. Pitches in five minutes.', rating: 5 },
  { productId: 'tent-ridgeline-2', title: 'Condensation', body: 'Wet inside after a cold night by the lake.', rating: 3 },
  { productId: 'bag-alder-20', title: 'Warm', body: 'Comfortable at -3C with a base layer.', rating: 5 },
];

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function searchProducts(query: string, filters: { category?: Category; maxPrice?: number } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return PRODUCTS.filter((product) => {
    if (filters.category && product.category !== filters.category) return false;
    if (filters.maxPrice !== undefined && product.priceCents > filters.maxPrice * 100) return false;
    const haystack = `${product.name} ${product.tags.join(' ')}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  }).map((product) => ({ id: product.id, name: product.name, price: formatPrice(product.priceCents) }));
}

export function getProduct(id: string): Product | undefined {
  return PRODUCTS.find((product) => product.id === id);
}

export function listReviews(productId: string): Review[] {
  return REVIEWS.filter((review) => review.productId === productId);
}

export async function findOrder(orderNumber: string): Promise<OrderStatus | null> {
  const order = await prisma.order.findUnique({ where: { number: orderNumber.trim().toUpperCase() } });
  if (!order) return null;
  return { number: order.number, status: order.status, carrier: order.carrier, trackingUrl: order.trackingUrl };
}
