# Architecture

## Processes

| Process | Entry | Scales with |
|---|---|---|
| Call server | `src/server.js` | concurrent calls (one WebSocket pair per call) |
| Worker | `src/worker.js` | finished calls (BullMQ queue `post-call`, concurrency 4) |

Both read the same Postgres database and Redis. The call server keeps nothing in memory that outlives a call, so we run two instances behind the load balancer with sticky WebSocket routing.

## Audio path

Twilio sends 8 kHz G.711 mu-law frames every 20 ms. The Realtime session is configured for `audio/pcmu` in both directions, so we pass base64 payloads through untouched: no transcoding on our side.

- Caller → model: each Twilio `media` frame becomes an `input_audio_buffer.append` event.
- Model → caller: each `response.output_audio.delta` becomes a Twilio `media` message, followed by a `mark`.
- Barge-in: on `input_audio_buffer.speech_started` we send Twilio `clear` and `conversation.item.truncate`, with `audio_end_ms` worked out from Twilio's media timestamps. The marks tell us whether any audio was still playing.

## Conversation state

The model holds the conversation. We add to it in three ways:

1. `session.update` once, at the start.
2. `conversation.item.create` system messages: the hotel context, tonight's staff notes, and every tool result (`function_call_output`).
3. `response.create` with per-turn instructions: the greeting, the time check and the goodbye. The API allows one response at a time, so `queueResponse()` holds a request until the current response is done.

The session also stores each transcribed turn on the call record (`calls.turns`), which the duty manager alert reads.

## Post-call pipeline

`runPostCallPipeline(callSid)` runs four steps. Each step loads the call, does one model call, and saves one column:

| Step | API | Saves |
|---|---|---|
| transcribe | `audio.transcriptions.create` | `calls.transcript` |
| summarize | `chat.completions.create` | `calls.summary` |
| CRM note | `responses.create` + JSON schema | `calls.crm_note`, then the CRM |
| follow-up email | `chat.completions.create` via `complete()` | `calls.follow_up_draft` |

A failed job is retried with exponential backoff (5 attempts), and `calls.completedSteps()` skips the steps that already saved their output.

## Data

- `hotels`: one row per property, including `concierge_notes` (free text staff edit in the dashboard) and `fallback_greeting_path`.
- `guests` and `stays`: synced nightly from the PMS; used to recognise callers by phone number.
- `calls`: one row per call, with the transcript, the summary, the CRM note, the email draft, the live turns and the actions taken.

## Experiments

`src/services/experiments.js` assigns each hotel to a variant by hashing the experiment name and the hotel id. The running experiment, `fallback-greeting-delivery`, compares two text-to-speech delivery styles for the fallback voicemail greeting; we measure the share of callers who stay on the line until the tone.
