# helpdesk-ai

The backend behind Tallyfern's support inbox. Tallyfern is invoicing and payroll software for small
businesses. This service turns an email to support@tallyfern.example into a triaged ticket, drafts
replies for agents to approve, briefs the on-call engineer when something is on fire, and sends the
support leads a digest every Monday.

It is a FastAPI app with SQLAlchemy (SQLite locally, Postgres in production). Agents work in the agent
console, a separate repo that calls the endpoints under `/api/tickets`.

## What the AI does

A person reviews everything the AI writes before a customer sees it. Nothing is emailed automatically.

| Workflow | When it runs | Steps (AI steps in bold) | Model |
|---|---|---|---|
| Ticket triage | After every new email, in the background | intake, **classify urgency and category**, **extract fields**, route | OpenAI `gpt-5-mini` |
| Reply drafting | When an agent clicks "Draft reply" | load the customer's history, **draft**, **check against policy**, finalize | Claude Sonnet, then Claude Haiku |
| Escalation | When triage pages on-call, or an agent clicks "Escalate" | gather the timeline, **on-call brief**, **holding reply**, post to Slack | OpenAI `gpt-5` through LangChain |
| Weekly digest | Mondays at 08:00 UTC | weekly numbers, **digest**, post to #support-leads | Claude Haiku |
| Sentiment tags | Every inbound customer message | **one-word mood label**, shown as a badge in the queue | Claude Haiku |

### Ticket triage (`app/workflows/triage/`)

1. **Intake** (`app/api/inbound.py`): the mail provider's webhook stores the email as a new ticket, or
   as a reply on an existing one, and schedules the rest as background tasks.
2. **Classify** (`classify.py`): OpenAI in JSON mode decides urgency (urgent, high, normal, low) and
   category. The prompt has the definitions, three worked examples, and the list of open incidents
   from the status page, so tickets about an ongoing outage are linked to it.
3. **Extract** (`extract.py`): the Responses API with a Pydantic model (`TicketFields`) pulls out the
   plan, invoice IDs, pay run date, number of employees affected and any error message.
4. **Route** (`routing.py`): plain rules pick the queue and priority. Urgent payroll, bank and bug
   tickets page the on-call engineer, which starts an escalation.

### Reply drafting (`app/workflows/replies/`)

1. **History** (`flow.py`): the customer's profile and their last five tickets.
2. **Draft** (`draft.py`): Claude writes the reply. The system prompt is the drafting guide
   (`prompts/reply_system.md`), the brand voice, the safety rules, and a tone guide picked by the
   `reply-tone-warm` experiment.
3. **Policy check** (`review.py`): a second Claude call checks the draft against the support policy
   (`prompts/policy.md`), the safety rules and the house rules a support lead sets in Settings. It
   answers pass, fix or block, quoting each problem.
4. **Finalize** (`flow.py`): adds the agent's signature and stores the draft with its status
   (ready, needs edits, needs a rewrite).

### Escalation (`app/workflows/escalation.py`)

Two LangChain prompt templates piped into `ChatOpenAI`: a brief for the on-call engineer (posted to
Slack) and a short holding reply for the customer (left on the ticket as an internal note).

### Standalone features (`app/features/`)

The weekly digest and the sentiment tags are one system prompt and one message each, so they go
through `complete()` in `app/llm.py` instead of calling the SDK themselves.

## Where the prompts live

- `app/prompts.py`: the shared fragments (`BRAND_VOICE`, `SAFETY_RULES`), the triage, extraction and
  review prompts, and the two tone guides of the reply-tone experiment.
- `app/workflows/replies/prompts/`: the drafting guide and the policy excerpt, as Markdown. Support
  Operations edits these directly; they are read when the app starts.
- `app/workflows/escalation.py`: the on-call brief and holding reply templates.
- `app/features/digest.py` and `app/features/sentiment.py`: the standalone prompts.

Three pieces of prompt text only exist while the app runs: the open incidents (status page), the
reply-tone experiment arm (feature flag `reply-tone-warm`), and the review house rules (setting
`qa.house_rules`).

## Running it

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cp .env.example .env             # then add your OpenAI and Anthropic keys
uvicorn app.main:app --reload
```

The tests never call a model: the SDK clients and `complete()` are replaced with mocks.

```bash
pytest
```

## Layout

```
app/
  main.py            FastAPI app, startup, scheduled jobs
  config.py          settings from the environment
  db.py, models.py   database engine and tables
  storage.py         queries used by the API and the workflows
  schemas.py         Pydantic models, including the structured outputs we ask for
  clients.py         the shared OpenAI and Anthropic clients
  llm.py             complete(): one-shot Claude calls
  prompts.py         shared prompt text
  flags.py           feature flags and experiments
  notify.py          Slack webhooks
  email_utils.py     cleaning up inbound email
  api/               webhook and agent console endpoints
  workflows/         triage, reply drafting, escalation
  features/          weekly digest, sentiment tags
tests/               pytest, with mocked AI clients
```
