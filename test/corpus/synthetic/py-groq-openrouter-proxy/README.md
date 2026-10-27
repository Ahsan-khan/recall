# Relay

A small text-tools API that picks the cheapest backend that is good enough for each job.

| Endpoint | Backend |
| --- | --- |
| `POST /v1/summarize` | Groq, falling back to OpenRouter |
| `POST /v1/rewrite` | OpenRouter |
| `POST /v1/classify` | Ollama on this machine |
| `POST /v1/extract` | LM Studio on this machine (nothing leaves the box) |
| `POST /v1/chat/completions` | Groq, passed through as is |

## Running

```
pip install -e .
export GROQ_API_KEY=... OPENROUTER_API_KEY=...
ollama serve &            # http://localhost:11434
# start LM Studio's local server on port 1234
uvicorn relay.server:app --port 8088
```
