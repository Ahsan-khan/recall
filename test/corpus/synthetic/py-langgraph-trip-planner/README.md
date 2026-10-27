# Wayfarer

Wayfarer plans city trips. A traveller gives a destination, dates, interests and a daily budget; Wayfarer researches the city, drafts a day-by-day plan and reviews it before showing it.

During the trip, the concierge answers questions and can search flights and check the weather.

## Layout

- `wayfarer/graph.py`: the planning graph (research, plan, review), built with LangGraph.
- `wayfarer/concierge.py`: the concierge, a LangGraph ReAct agent with two tools.
- `wayfarer/prompts.py`: every prompt.
- `wayfarer/api.py`: the HTTP API.
- `wayfarer/storage.py`: saved trips (SQLite).

## Running it

```sh
pip install -r requirements.txt
export ANTHROPIC_API_KEY=... OPENAI_API_KEY=...
uvicorn wayfarer.api:app
```
