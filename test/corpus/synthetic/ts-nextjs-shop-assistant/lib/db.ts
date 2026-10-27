import { PrismaClient } from '@prisma/client';

// One Prisma client per server process; Next.js dev reloads modules, so keep it on globalThis.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export async function requireStaff(req: Request): Promise<void> {
  const token = req.headers.get('x-staff-token');
  if (!token || token !== process.env.STAFF_TOKEN) {
    throw new Response('Staff only.', { status: 401 });
  }
}
