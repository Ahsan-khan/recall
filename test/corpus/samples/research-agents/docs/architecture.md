# Architecture

Briefhound is one Python service (`src/briefhound`) with an HTTP API, a CLI and a SQLite
database. All AI work happens in four places: the report workflow, the two crews and the small
features.

## The report workflow

`workflows/report_graph.py` is a LangGraph `StateGraph`. Every node reads the shared
`ReportState` and returns the keys it changes.

```mermaid
flowchart LR
    plan --> search --> notes --> draft --> critique
    critique -- blocking problems --> revise --> critique
    critique -- ready, or budget spent --> summarize
```

| Node | What it does | Model | Prompt |
|---|---|---|---|
| plan | Splits the question into 3 to 6 sub-questions and an outline | Claude Sonnet | `PLANNER_PROMPT` |
| search | Answers each sub-question from our own documents | Claude Haiku via LlamaIndex | `LIBRARY_QA_PROMPT` |
| notes | Turns each library answer into short notes with source markers | Claude Haiku | `RESEARCHER_PROMPT` |
| draft | Writes the full report from the outline and notes | Claude Sonnet | `WRITER_PROMPT` |
| critique | Reviews the draft against the rubric | GPT-4.1 | `CRITIC_PROMPT` |
| revise | Fixes what the critic found | Claude Sonnet | `WRITER_SYSTEM` + `REVISION_REQUEST` |
| summarize | Writes the executive summary | Gemini Flash, LiteLLM fallback | `SUMMARY_INSTRUCTION` |

The critic is a model from a different lab on purpose: two models from one family tend to miss
the same mistakes.

The loop stops when the critic finds no blocking problem or after `max_revisions` revisions
(default 2). A report takes two to six minutes.

## Sources and markers

The search step numbers every library file it used: `[S1]`, `[S2]`, and so on. Notes, the draft,
the critique and the summary all refer to sources by these markers, and the web app turns them
into links. The citation rules every step follows are in `prompts/fragments.py`.

## Crews

- **Landscape brief** (`crews/landscape.py`): a scout agent searches the web for the organizations
  that matter in a topic, and an analyst agent writes the brief. Agents and tasks are written in
  Python.
- **Weekly digest** (`crews/digest/`): an editor agent picks the week's three best findings and a
  copywriter writes the newsletter. Agents and tasks are written in `config/agents.yaml` and
  `config/tasks.yaml`, so the newsletter team can edit the wording without a code change.

## Small features

| Feature | Where | How |
|---|---|---|
| Title suggestions | `features/titles.py` | `llm.complete()` (LiteLLM). A/B test between two system prompts. |
| Citation formatter | `features/citations.py` | Pydantic AI agent with a structured output. The user's style comes from their settings. |
| Executive summary | `features/summary.py` | Gemini; falls back to `llm.complete()`. Workspace preferences are read from the database. |

## Data

SQLite at `settings.database_path`:

- `reports`: one row per report, with its status, Markdown and summary.
- `workspace_settings`: key/value settings per workspace, such as `summary_preferences`.

The library index (LlamaIndex vector store) is saved under `settings.index_dir`. Rebuild it with
`briefhound index` after adding documents to `data/library`.
