# Switchyard

The support team's model gateway. The help desk and the agent sidebar call Switchyard instead of
calling model providers directly, so we can switch providers per route and keep one cost ledger.

- `POST /triage`: category, urgency, language and a one-line summary (LiteLLM).
- `POST /reply`: a first reply draft for an agent to edit (LiteLLM).
- `POST /redact`: removes personal data on our own GPU box (Ollama), before text goes anywhere else.
- `POST /queue/update`: the morning queue update for team leads.

Prompts live in `prompts/*.md`, so the support leads can edit them without touching code.

## Run it

```
pip install -r requirements.txt
ollama serve &
uvicorn server:app --port 8040
```
