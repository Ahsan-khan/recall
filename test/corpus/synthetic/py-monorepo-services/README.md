# Tidewater platform

Tidewater's backend monorepo (a uv workspace).

| Path | What it is |
|---|---|
| `services/support/` | The support service: ticket thread summaries and macro rewrites for the agent sidebar (OpenAI). |
| `services/billing/` | The billing service: invoice dispute replies and dunning emails (Claude), SMS reminders (Twilio). |
| `libs/prompts/` | `shared_prompts`, the prompt text both services use. Owned by the CX writing team. |

## Develop

```
uv sync --all-packages
uv run --package support uvicorn support.api:app --port 8101
uv run --package billing uvicorn billing.api:app --port 8102
uv run --package support pytest services/support/tests
```

Change shared wording in `libs/prompts/shared_prompts/`; both services pick it up on the next deploy.
