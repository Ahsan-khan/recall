# Reelwright

Reelwright plans short video shoots for small crews. Paste a brief and it drafts a shot list,
reviews the list the night before, critiques the script scene by scene, suggests filming
locations and writes captions for finished clips.

## How it works

- Shot lists, list reviews and the daily call-sheet tip use Gemini through `@google/genai`.
- The script doctor is a two-turn Gemini chat.
- The location scout and the caption writer are Mastra agents (`src/mastra`).

## Running it

```
cp .env.example .env   # GEMINI_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, SLACK_WEBHOOK_URL
npm install
npm run dev
```

The API listens on port 4310. Projects and shot lists are kept in memory, so a restart clears them.
