import { query as askClaude } from '@anthropic-ai/claude-agent-sdk';
import { query, type TripRow } from './db.js';
import { ITINERARY_SYSTEM } from './agents/instructions.js';

/** Drafts an itinerary for a trip. A travel agent reads it before the traveler sees it. */
export async function draftItinerary(tripId: string): Promise<string> {
  const [trip] = query<TripRow>('SELECT * FROM trips WHERE id = ?', tripId);
  if (!trip) throw new Error(`Trip ${tripId} not found`);

  let itinerary = '';
  for await (const message of askClaude({
    prompt: `Draft a day-by-day itinerary for ${trip.travelers} travelers spending ${trip.nights} nights in ${trip.city}, ${trip.country}.
Their interests: ${trip.interests || 'not given'}.
Check the opening days of every museum you suggest, and leave the first afternoon free for arrival.`,
    options: {
      systemPrompt: ITINERARY_SYSTEM,
      model: 'claude-sonnet-4-5',
      allowedTools: ['WebSearch', 'WebFetch'],
      maxTurns: 8,
    },
  })) {
    if (message.type === 'result' && message.subtype === 'success') itinerary = message.result;
  }
  return itinerary;
}
