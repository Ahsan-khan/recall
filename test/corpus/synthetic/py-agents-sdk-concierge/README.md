# Bellhop

Bellhop runs the guest-facing and back-of-house assistants of the Harbour House Hotel.

| Assistant | Built with | File |
|---|---|---|
| Front desk (guest chat in the app), with booking and spa desks | OpenAI Agents SDK | `bellhop/front_desk.py` |
| Maintenance triage (reads the building log, writes a work order) | Claude Agent SDK | `bellhop/maintenance.py` |
| Housekeeping planner (orders the day's cleaning) | Google ADK | `bellhop/housekeeping.py` |

## Running it

```sh
pip install -e .
export OPENAI_API_KEY=... ANTHROPIC_API_KEY=... GOOGLE_API_KEY=...
uvicorn bellhop.routes:app
adk web bellhop        # the housekeeping planner in the ADK dev UI
python -m bellhop.maintenance   # one sample maintenance report
```
