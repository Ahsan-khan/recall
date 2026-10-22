# Keyhollow Concierge

Keyhollow Concierge answers an independent hotel's phone line when the front desk can't: overnight, during the check-in rush, or whenever a call rings out. Guests talk to it the way they would talk to a night manager. It can look up a reservation, send a request to housekeeping, book a table at the hotel restaurant, and hand the call to a person. After every call it writes a summary for the morning team, files a note on the guest's CRM profile and drafts a follow-up email for staff to send.

This repository is the call server: the Twilio webhooks, the live voice bridge to the OpenAI Realtime API, the post-call worker, and the admin API the hotel dashboard uses.

```
 guest's phone ──► Twilio ──► POST /voice/incoming ──► TwiML <Connect><Stream>
                     │
                     └── media stream (wss /media-stream) ◄──► ConciergeSession ◄──► OpenAI Realtime (gpt-realtime)
                                                                    │
                                              tools: PMS, housekeeping, restaurant, transfer
 Twilio recording ready ──► POST /voice/recording ──► BullMQ "post-call" ──► worker: transcribe → summarize → CRM note → email draft
```

## A live call, step by step

`src/realtime/media-stream.js` takes Twilio's media stream, finds the hotel and the caller (by phone number), and starts a `ConciergeSession` (`src/realtime/concierge-session.js`). The session:

1. **Sets up the call** with `session.update`: the concierge instructions from `prompts/concierge.md`, a language line from `locales/<lang>.json`, G.711 audio both ways, semantic turn detection and the tools.
2. **Shares the hotel's facts** as a system message (`conversation.item.create`): hours, check-in and check-out, the restaurant, the local time, and who is calling.
3. **Adds tonight's staff notes**, when the hotel has written any in the dashboard ("pool closed until Friday").
4. **Greets the caller** with a `response.create` whose instructions carry the localized greeting.
5. **Handles requests through tools** (`src/realtime/tools.js`): `lookup_reservation`, `request_housekeeping`, `book_restaurant_table`, `transfer_to_front_desk` and `end_call`. Each result goes back to the model as a `function_call_output` item. Complaints and emergencies also text the duty manager.
6. **Wraps up**: a time check two minutes before the 12-minute limit, then a goodbye recap with tools switched off. The line hangs up once Twilio has played the goodbye.

Barge-in works the usual way: when the caller starts talking, we clear Twilio's audio buffer and truncate the assistant item at the point the caller actually heard.

## After the call

Twilio records both channels. When the recording is ready, `POST /voice/recording` queues a job, and `src/worker.js` runs `runPostCallPipeline` (`src/postcall/pipeline.js`):

1. **Transcribe** the recording with `gpt-4o-transcribe`, primed with hotel vocabulary and the names likely to come up.
2. **Summarize** it for the morning team (chat completion, with a worked example).
3. **Extract the CRM note** with the Responses API and a strict JSON schema, then push it to the CRM.
4. **Draft the follow-up email** for staff to review. Nothing is ever emailed to a guest automatically.

Each step reads the call record and saves its own output, so a retried job resumes at the step that failed.

## Other AI features

- **Fallback voicemail greeting** (`src/features/fallback-greeting.js`): text-to-speech for the message callers hear when the concierge line is busy or switched off. Two delivery styles are being A/B tested per hotel.
- **Duty manager alert** (`src/features/duty-manager-alert.js`): an SMS to the duty manager when the concierge escalates a complaint or an emergency.
- **Weekly concierge report** (`src/features/weekly-digest.js`): a LangChain prompt that turns a week of call summaries into a short report for the general manager.

## Where the prompts live

| Prompt | Where | Notes |
|---|---|---|
| Concierge instructions | `prompts/concierge.md` | Product owns it. Read once at startup. |
| Language line | `locales/en.json`, `locales/es.json` | Chosen per call. |
| Hotel context, staff notes, greeting, time check, goodbye | `src/realtime/concierge-session.js` | Staff notes come from the `hotels.concierge_notes` column. |
| Transcription vocabulary | `src/postcall/transcribe.js` | |
| Staff summary and its example | `src/postcall/summarize.js`, `src/prompts/index.js` | |
| CRM note | `src/postcall/crm-notes.js` | The JSON schema lives next to it. |
| Follow-up email | `prompts/followup-email.md` | Sent through `src/ai/llm.js`. |
| Shared fragments (brand voice, privacy rules) | `src/config.js` → `promptFragments` | Change them here, not in the prompts that use them. |
| Fallback greeting, duty manager alert, weekly report | `src/features/` | |

`src/ai/llm.js` (`complete()`) is the small wrapper the plain-text features use. Steps that need structured output or audio call the OpenAI SDK directly.

## Running it locally

You need Node 22, Postgres 16, Redis 7, a Twilio phone number and an OpenAI API key.

```sh
cp .env.example .env        # fill in the keys
npm install
npm run dev                 # the call server on :8080
npm run worker              # post-call processing, in a second terminal
ngrok http 8080             # then set PUBLIC_HOST to the ngrok host
```

Point the Twilio number's "A call comes in" webhook at `https://<PUBLIC_HOST>/voice/incoming` and its status callback at `/voice/status`.

## Tests

```sh
npm test
```

The tests never call OpenAI or Twilio: `test/helpers/fakes.js` has a fake Realtime socket and a fake OpenAI client, and the stores are mocked per test.

## Layout

```
prompts/            long prompts, owned by product
locales/            per-language strings for calls and texts
src/server.js       HTTP server, Twilio webhooks, media-stream endpoint
src/worker.js       post-call job worker
src/realtime/       live call: session, tools, Twilio media bridge
src/postcall/       transcribe → summarize → CRM note → email draft
src/features/       fallback greeting, duty manager alert, weekly report
src/ai/             OpenAI client and the complete() wrapper
src/prompts/        shared prompt helpers and examples
src/routes/         Twilio webhooks and the admin API
src/services/       PMS, CRM, Twilio REST, experiments, job queue
src/storage/        Postgres access
test/               node:test suites
docs/               architecture notes
```
