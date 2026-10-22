# Pipewright

Pipewright is a sales assistant for B2B revenue teams. It researches every new lead, writes a personalized first email that follows our outbound compliance rules, and schedules it for a good moment in the prospect's day. After a sales call, it turns the recording into a summary, a list of agreed next steps and a follow-up email that the rep reviews before sending.

This repository holds the API, the background worker and the prompt library they share. Pipewright Labs is a fictional company; every name, address and domain in this repository is made up.

## Layout

```
apps/
  api/          Express API used by the web app. Runs the outbound sequence and the editor assists (Claude).
  worker/       BullMQ workers: call follow-ups (Gemini, OpenAI), reply triage (OpenAI) and email sending.
packages/
  prompts/      @pipewright/prompts: brand voice, compliance rules and the email prompts both apps use.
```

Both apps run TypeScript directly with `tsx`. The prompt library has no build step: apps import its source through the pnpm workspace (and the `paths` entry in `tsconfig.base.json` for the editor).

## How the AI workflows run

### Outbound sequence (`apps/api`)

A rep clicks "Start sequence" on a lead, and the web app calls `POST /api/leads/:leadId/outbound`. `runOutboundSequence` in `apps/api/src/workflows/outbound-sequence.ts` then runs four steps, each with its own prompt:

| Step | Code | Model | Prompt |
|---|---|---|---|
| 1. Research the lead | `researchLead` | Claude Sonnet, with the web search tool and a `save_account_brief` tool | `RESEARCH_ROLE` + `apps/api/prompts/research-playbook.md`, cached as one system block |
| 2. Write the first email | `runStep('personalize-opener')` | Claude Sonnet | `OPENER_SYSTEM` |
| 3. Compliance check | `runStep('compliance-check')` | Claude Sonnet | `COMPLIANCE_REVIEW_SYSTEM` |
| 4. Schedule | `runStep('pick-send-window')`, then a delayed BullMQ job | Claude Sonnet | `SEND_WINDOW_SYSTEM` |

`runStep` (`apps/api/src/ai/run-step.ts`) looks up the step's system prompt in `STEP_PROMPTS` and sends the step's inputs as XML-tagged blocks in the user turn. Every run is stored in `step_runs`, so `POST /api/leads/:leadId/steps/:step/rerun` can run one step again with the same inputs after a rep edits a draft.

If the compliance check returns `fix` or `block`, the email is saved as `needs_review` and nothing is scheduled. The worker sends scheduled emails from the `email-send` queue and skips any that were cancelled in the meantime (for example, after an unsubscribe).

### Call follow-up (`apps/worker`)

The call recorder's webhook enqueues a `call-follow-up` job once a transcript is ready. `processCallFollowUp` in `apps/worker/src/jobs/call-follow-up.ts` runs three steps:

| Step | Code | Model | Prompt |
|---|---|---|---|
| 1. Summarize the call | `summarizeCall` | Gemini 2.5 Pro | `SUMMARY_ROLE` + `apps/worker/prompts/call-summary.md` as the system instruction |
| 2. Extract next steps | `extractNextSteps` | Gemini 2.5 Flash, JSON schema output | `NEXT_STEPS_SYSTEM` |
| 3. Draft the follow-up | `draftFollowUp` | GPT-5 mini (Responses API), JSON schema output | `FOLLOW_UP_INSTRUCTIONS` + `followUpBrief(...)` |

The draft waits in the app until the rep reviews it. The worker never sends a follow-up on its own.

### Other AI features

- **Reply triage** (`apps/worker/src/ai/classify-reply.ts`): every reply to a sequence email gets one label (interested, not now, unsubscribe...). Uses GPT-5 nano with worked examples. An unsubscribe stops the lead's sequence at once.
- **Rewrite selection** (`apps/api/src/features/editor-assist.ts`): rewrites the passage a rep selected in the editor. The rep's own style notes from Settings are added to the system prompt at runtime.
- **Subject line ideas** (same file): suggests three subject lines. The workspace's arm of the `subject-line-style` experiment decides which of two prompts runs.

## Where prompts live

- **Shared prompts** are in `packages/prompts/src`: `BRAND_VOICE` (`tone.ts`), `COMPLIANCE_RULES` and the compliance review (`compliance.ts`), the opener and send-window prompts (`outbound.ts`), and the follow-up instructions (`follow-up.ts`). A change to the voice or the rules reaches every prompt that includes them.
- **Feature prompts** that only one feature uses stay next to it: research (`research-lead.ts`), editor assists (`editor-assist.ts`), call insights (`call-insights.ts`) and reply triage (`classify-reply.ts`).
- **Long instructions** are Markdown files read at startup: `apps/api/prompts/research-playbook.md` and `apps/worker/prompts/call-summary.md`.
- **Parts decided at runtime:** the rep's style notes (from the database), the subject-line experiment arm, and the step chosen on a re-run. Treat these as data when you review a prompt.

## Changing a prompt

1. Edit the text where it lives (see above). Keep every JSON reply shape in step with the zod schema that parses it.
2. Changes to `COMPLIANCE_RULES` need sign-off from legal before they ship.
3. Run `pnpm test`. The tests mock the model clients, so they check what we send without calling any model.
4. For a change in tone or quality, compare drafts for the 20 leads in the staging workspace before and after.

## Running locally

You need Node 22.12 or later, pnpm 10, Postgres 16 and Redis 7.

```sh
pnpm install
cp .env.example .env   # then fill in the API keys
pnpm dev               # API on http://localhost:4000, plus the worker
```

## Tests

```sh
pnpm test          # vitest in every package
pnpm typecheck     # tsc --noEmit in every package
```
