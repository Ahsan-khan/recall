import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The meal planner guide and the photo alt-text guide are Markdown files that the server reads
  // at runtime (src/lib/prompts/*.md). Ship them with the functions that read them.
  outputFileTracingIncludes: {
    '/api/meal-plan/chat': ['./src/lib/prompts/*.md'],
    '/api/recipes/[id]/photos': ['./src/lib/prompts/*.md'],
  },
  images: {
    remotePatterns: [{ protocol: 'https', hostname: '*.public.blob.vercel-storage.com' }],
  },
};

export default nextConfig;
