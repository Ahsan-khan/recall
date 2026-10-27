# Switchyard

A small Node service that runs the AI steps of our support desk, each on the provider that does it best for the price:

| Step | Provider | Module |
| --- | --- | --- |
| Classify the ticket | Groq | `src/providers/groq.mjs` |
| Summarize the conversation | OpenRouter | `src/providers/openrouter.mjs` |
| Title for the ticket list | Together | `src/providers/together.mjs` |
| Draft a reply | OpenAI (axios) | `src/providers/openai.mjs` |
| Pull order numbers | Mistral (axios instance) | `src/providers/mistral.mjs` |
| Translate the reply | Ollama on the box | `src/providers/ollama.mjs` |

No SDKs: every provider is called over HTTP with `fetch` or `axios`.

## Running it

```sh
export GROQ_API_KEY=... OPENROUTER_API_KEY=... TOGETHER_API_KEY=... OPENAI_API_KEY=... MISTRAL_API_KEY=...
ollama pull llama3.2
npm start            # POST /v1/tickets on port 8787
npm run smoke        # one request to each provider with sample text
```
