import { query } from '@anthropic-ai/claude-agent-sdk';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CITIES = ['Lisbon', 'Porto', 'Seville', 'Valencia', 'Bologna'];

const GUIDE_SYSTEM = `You keep the one-page city guides that Wayfarer Desk sends with every booking.
A guide has four short sections: Getting in from the airport, Getting around, Where to eat near the old town, and Worth knowing.
Check transport prices and timetables on the web before you write them down, and give the date you checked.
Write in plain English for a first-time visitor. No more than 350 words.`;

/** Rewrites every city guide. Runs once a day from the server's timer. */
export async function refreshCityGuides(outDir: string): Promise<void> {
  await mkdir(outDir, { recursive: true });
  for (const city of CITIES) {
    let guide = '';
    const stream = query({
      prompt: `Update the guide for ${city}. Keep what is still true, fix what changed, and mark any section you could not check with "(not checked)".`,
      options: { systemPrompt: GUIDE_SYSTEM, allowedTools: ['WebSearch', 'WebFetch'], maxTurns: 6 },
    });
    for await (const message of stream) {
      if (message.type === 'result' && message.subtype === 'success') guide = message.result;
    }
    if (guide) await writeFile(path.join(outDir, `${city.toLowerCase()}.md`), guide, 'utf8');
  }
}
