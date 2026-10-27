# Tidewater Help Worker

A Cloudflare Worker that answers questions from clinic staff inside Tidewater, our scheduling app for dental and physiotherapy clinics. It reads the help articles from Workers KV and asks Claude.

## Routes

| Route | What it does |
| --- | --- |
| `POST /v1/ask` | One answer, cached in KV for a day |
| `POST /v1/ask/stream` | The same, streamed as plain text |
| `POST /v1/triage` | Sorts an inbound support email into a queue (raw HTTP call to the Messages API) |
| `GET /v1/tip` | The tip of the day shown on the dashboard |
| `GET /health` | Health check |

## Setup

```sh
npm install
wrangler secret put ANTHROPIC_API_KEY
npm run dev
```

Help articles are uploaded to the `DOCS` namespace by the docs site build, one key per article.
