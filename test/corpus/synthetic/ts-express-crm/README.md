# Fernway CRM API

The Express API behind Fernway, a small CRM for B2B agencies. Most of it is plain CRUD over Postgres; a few endpoints use OpenAI.

## AI features

| Endpoint | What it does | Code |
| --- | --- | --- |
| `POST /contacts/:id/email-draft` | Drafts a follow-up email for an account manager | `src/services/email-drafts.ts` |
| `POST /contacts/:id/renewal-email` | Drafts the renewal reminder | `src/services/email-drafts.ts` |
| `POST /leads` | Scores a new lead with structured output | `src/services/lead-scoring.ts` |
| `POST /calls/:callId/notes` | Turns a call transcript into CRM notes (Responses API) | `src/services/call-notes.ts` |
| `POST /assistant` | Streams answers from Fernway Assist | `src/services/assistant.ts` |

The OpenAI client is created once in `src/lib/openai.ts`. Prompts live in `src/prompts.ts`.

## Running it

```sh
cp .env.example .env   # DATABASE_URL, OPENAI_API_KEY, SLACK_BOT_TOKEN
npm install
npm run dev
```
