# Wayfarer Desk

The traveler-facing assistant of a small travel agency.

- **Chat** (`POST /chat`): a front-desk agent built with the OpenAI Agents SDK answers simple
  questions and hands off to a booking assistant or a refunds assistant.
- **Itineraries** (`POST /trips/:id/itinerary`): the Claude Agent SDK drafts a day-by-day plan,
  checking opening days on the web.
- **City guides**: refreshed once a day by the same SDK and written to `GUIDES_DIR`.

Bookings, trips and the chat log live in a local SQLite file (`DATABASE_PATH`).

```
npm install
OPENAI_API_KEY=... ANTHROPIC_API_KEY=... npm run dev
npm run smoke   # one end-to-end chat turn against the real agents
```
