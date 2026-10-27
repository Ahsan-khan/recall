# Brightdesk Support Bot

The AI side of Brightdesk, a help desk for property managers. It triages tenant tickets, drafts replies from the help center, and runs an agent that can look up leases and open work orders. Built with LangChain.js and LangGraph.js.

## Pieces

- `src/prompts.ts`: the prompt templates (triage and help-center search).
- `src/chains/triage.ts`: triage chain (`prompt | gpt | JSON parser`).
- `src/chains/reply.ts`: drafts a reply to a tenant with Claude.
- `src/chains/kb.ts`: search-query rewriting and the weekly help-center gap report.
- `src/agent.ts`: the LangGraph ReAct agent with lease and work-order tools.
- `src/server.ts`: Express routes used by the Brightdesk web app.

## Running it

```sh
export OPENAI_API_KEY=... ANTHROPIC_API_KEY=...
npm install
npm run dev
```
