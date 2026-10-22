# Briefhound

Briefhound turns a research question into a sourced, reviewed report.

You ask a question ("How fast are grid battery costs falling, and why?"). Briefhound plans the
research, answers each part from your team's own documents, drafts a report with a numbered source
list, has a second model critique the draft, revises it, and writes an executive summary. Every
claim in the finished report points to a source.

Briefhound, Inc. is a small team of former analysts and engineers. Its customers are research
analysts, policy teams and newsrooms.

## What it does

- **Research reports.** The main workflow: plan, search the library, take notes, draft, critique,
  revise, summarize. See [docs/architecture.md](docs/architecture.md).
- **Landscape briefs.** A two-agent crew maps who matters in a field: leaders, challengers and ones
  to watch.
- **Weekly digest.** Every Friday a crew picks the week's three best findings and writes the
  subscriber newsletter.
- **Title suggestions.** Five title ideas for a report summary.
- **Citation formatter.** Paste messy references; get clean APA, MLA, Chicago or IEEE entries.

## How the AI parts fit together

| Workflow | Framework | Models |
|---|---|---|
| Research report | LangGraph, LlamaIndex for library search | Claude (plan, notes, draft, revise), GPT-4.1 (critique), Gemini (summary) |
| Landscape brief | CrewAI, agents in code | Claude through LiteLLM |
| Weekly digest | CrewAI, agents in YAML | Claude through LiteLLM |
| Title suggestions | LiteLLM with fallbacks | Claude Haiku, then GPT-4.1 mini, then Gemini |
| Citation formatter | Pydantic AI | Claude Haiku |

Prompts live next to the code that uses them:

- `src/briefhound/prompts/`: the report workflow's templates (`report.py`), the long prompts as
  Markdown files (`writer_system.md`, `critic_rubric.md`), and the fragments several steps share
  (`fragments.py`: house style and citation rules).
- `src/briefhound/retrieval/library.py`: the library question-answering prompt.
- `src/briefhound/crews/`: the crews' roles, goals and tasks.
- `src/briefhound/features/`: the summary, title and citation prompts.

Some prompt text is only known while the service runs: the title prompt depends on the user's A/B
test arm, the citation style comes from the user's settings, and each workspace can add its own
summary preferences in the database.

## Getting started

Requires Python 3.11 or newer.

```sh
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cp .env.example .env               # then add your API keys
briefhound index                   # build the library index from data/library
briefhound report "How fast are grid battery costs falling, and why?"
```

Run the API locally:

```sh
briefhound serve                   # http://127.0.0.1:8080/docs
```

## Configuration

Settings are read from the environment (prefix `BRIEFHOUND_`) and from `.env`. The defaults are in
[src/briefhound/settings.py](src/briefhound/settings.py). You need `ANTHROPIC_API_KEY`,
`OPENAI_API_KEY` and `GEMINI_API_KEY`; the landscape crew also needs `SERPER_API_KEY` for web
search.

## Tests

```sh
pytest
```

The tests never call a real model: the AI calls are monkeypatched, and the citation agent runs on
Pydantic AI's `TestModel`.

## Repository layout

```
src/briefhound/
  api.py              HTTP API (FastAPI)
  cli.py              briefhound report | index | digest | serve
  settings.py         configuration
  models.py           data shapes shared by the API, the workflow and storage
  storage.py          SQLite: reports and workspace settings
  flags.py            A/B experiments
  llm.py              complete(): LiteLLM with fallbacks, used by the small features
  utils.py            ids and dates
  prompts/            prompt templates, fragments and prompt files
  workflows/          the report workflow (LangGraph)
  retrieval/          library search (LlamaIndex)
  crews/              landscape brief and weekly digest (CrewAI)
  features/           summary, titles, citations
tests/
docs/
data/library/         documents the library search reads (samples included)
```
