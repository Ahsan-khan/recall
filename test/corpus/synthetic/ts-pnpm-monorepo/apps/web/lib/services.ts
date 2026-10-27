import { anthropic } from '@ai-sdk/anthropic';
import { META_DESCRIPTION_PROMPT } from '@acme/prompts';
import { generateText } from 'ai';

export interface Service {
  slug: string;
  name: string;
  town: string;
  includes: string[];
}

// Each customer company picks its services in the onboarding wizard; this is the demo company's list.
export const SERVICES: Service[] = [
  { slug: 'furnace-tune-up', name: 'Furnace tune-up', town: 'Bend, Oregon', includes: ['Burner and flame check', 'Filter change', 'Carbon monoxide test'] },
  { slug: 'ac-repair', name: 'Air conditioner repair', town: 'Bend, Oregon', includes: ['Refrigerant level check', 'Capacitor and contactor test', 'Written quote before any part is replaced'] },
  { slug: 'water-heater-flush', name: 'Water heater flush', town: 'Redmond, Oregon', includes: ['Sediment flush', 'Anode rod inspection', 'Relief valve test'] },
];

export function getService(slug: string): Service | undefined {
  return SERVICES.find((service) => service.slug === slug);
}

export async function writeMetaDescription(service: Service): Promise<string> {
  const { text } = await generateText({
    model: anthropic('claude-haiku-4-5'),
    prompt: META_DESCRIPTION_PROMPT + `\n\nService: ${service.name}\nTown: ${service.town}`,
  });
  return text.trim().slice(0, 155);
}
