import { anthropic } from '@ai-sdk/anthropic';
import { SERVICE_PAGE_SYSTEM } from '@acme/prompts';
import { generateText } from 'ai';
import { getService, writeMetaDescription } from '../../../lib/services';

// The site builder calls this when a company adds a service page.
export async function POST(req: Request) {
  const { slug } = (await req.json()) as { slug: string };
  const service = getService(slug);
  if (!service) {
    return Response.json({ error: 'Unknown service.' }, { status: 404 });
  }

  const { text: body } = await generateText({
    model: anthropic('claude-sonnet-4-5'),
    system: SERVICE_PAGE_SYSTEM,
    prompt: `Service: ${service.name}\nTown: ${service.town}\nWhat the visit includes:\n${service.includes.map((item) => `- ${item}`).join('\n')}`,
  });
  const description = await writeMetaDescription(service);

  return Response.json({ body, description });
}
