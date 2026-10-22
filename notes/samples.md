# Sample repos

Task: samples (2026-10-21). Owner of `test/corpus/samples/**`, `scripts/make-sample-repos.js`, the `--samples` flag in `test/run-corpus.js` and this file.

## What they are

Five realistic product repos that send prompts to AI models. Each has an answer key, `expected.json`, at its root. They are the data for the design prototypes, and for trying the app on real-looking code.

| Sample | Stack | Calls | Flows | Standalone |
|---|---|---|---|---|
| `helpdesk-ai` (Tallyfern Helpdesk) | Python, FastAPI; OpenAI, Claude, LangChain | 16 | 3 | 2 |
| `recipe-studio` (Recipe Studio) | TypeScript, Next.js; Vercel AI SDK | 7 | 2 | 2 |
| `research-agents` (Briefhound) | Python; LangGraph, LiteLLM, Gemini, CrewAI, Pydantic AI, LlamaIndex | 23 | 3 | 2 |
| `sales-copilot` | TypeScript monorepo; Claude, OpenAI, Gemini | 16 | 2 | 4 |
| `voice-concierge` (Keyhollow Concierge) | CommonJS; OpenAI Realtime events, Responses, audio, LangChain | 16 | 2 | 3 |

`docs-bot` was dropped (it had barely started).

## expected.json

The project format from `notes/corpus.md`, plus the parts the prototypes use:
`{ product: {name, tagline}, calls: [{file, line, api, kind?, status, render}], issues, flows: [{name, description, entry: {file, function, line}, steps: [{name, file, line}]}], standalone: [{name, description, file, line}] }`.

- Every step and standalone entry points at a listed call (file and line).
- The keys of `helpdesk-ai`, `recipe-studio` and `voice-concierge` were written by hand from SPEC 2 and 5, without reading `src/core/python` or `src/core/js`. Values come from the source text through small re-implementations of `textwrap.dedent`, ts-dedent 2.2 and dedent 1.x.
- Choices made in these keys:
  - A function whose prompt uses a parameter through a helper (`ticket_block(ticket)`, `draft_request(ctx)`) is a wrapper, so its callers become the call sites. A function that is only handed to `add_task` or `add_node`, and never called, keeps its call with the parameter as a placeholder.
  - A destructured helper parameter is filled in from an object literal argument (`buildConvertUnitsPrompt({ unitSystem: cook.unitSystem, ... })`). A non-literal argument (`buildExtractRecipePrompt(page)`) makes the whole call dynamic.
  - A helper argument that is a conditional, `??`, or a call is dynamic, under the wrapper rule ("evaluated by these same rules"). Inside a template literal or f-string, the same expression is a placeholder.
  - `readFileSync(path.join(process.cwd(), 'src/...'))` resolves against the project root, the same way corpus convention 12 reads root-relative paths.
  - LangChain chains (`prompt | llm`, `.pipe()`) are not call sites; the `from_messages` / `fromMessages` templates are. This is the research-agents precedent.
  - A Realtime `{ type: 'response.create' }` with no instructions has no slot, so it is not listed.

## Running

- `npm test` runs the samples with the rest of the corpus (since 2026-10-21). `npm run test:samples` (`node test/run-corpus.js --samples [filter]`) runs only them.
- `test/unit/flows.test.js` scans each sample and checks its workflows against the key's `flows` (see below).
- `npm run samples` (`scripts/make-sample-repos.js`) rebuilds `Desktop/Recall samples/<name>/`:
  - one git repo per sample, without `expected.json`;
  - the identity "Recall samples" <samples@example.invalid>, `core.autocrlf false`;
  - three commits with fixed dates, so the hashes are the same on every run;
  - plus `README.txt`.
  It only replaces folders that hold `.git/recall-sample`.
- `node design/build-data.js` rebuilds `design/shared/data.js` from the samples. Each project carries the key's hand-made `flows` (12 in all) and the scanner's own `inventory.flows`.

## Scanner results (QA, 2026-10-21)

All 5 samples pass their keys (calls, prompts, issues). The mismatches listed here earlier were fixed in the scanner (notes/js.md), with one key fix: research-agents now also lists the `unsupported` issue on `crews/digest/config/tasks.yaml:1` (one issue per file the scanner can't read).

## Workflows: inferred against the keys

The Desktop copies were scanned with `src/core/index.js`. A workflow matches a hand-made one when its steps are the same calls (file:line) in the same order; names may differ.

| Sample | Match | Notes |
|---|---|---|
| helpdesk-ai | 3 of 3 | Ticket triage, Reply drafting, Escalation. Same entries. |
| recipe-studio | 1 of 2 | Recipe import matches. Meal planner chat: see below. |
| research-agents | 3 of 3 | Research report (LangGraph edges), Landscape brief and Weekly digest (crew task order). |
| sales-copilot | 2 of 2 | Outbound sequence needed a fix: three `runStep(...)` calls in one function had become one step. Each wrapper call is now its own step ("Run step", "Run step (2)", ...). |
| voice-concierge | 1 of 2 | Post-call processing matches. Live call: see below. |

Overall 10 of 12. The two misses are deliberate: those keys describe what happens while the app runs, not an order the code fixes.

- **Meal planner chat** (recipe-studio): `route.ts:36` then `shopping-list.ts:14`. The shopping list runs only when the model decides to call the `writeShoppingList` tool, through `plannerTools` and the tool's `execute` callback. Both prompts stay standalone.
- **Live call** (voice-concierge): the key strings together seven Realtime events from `onOpen`, `handleFunctionCall`, `warnTimeLimit` and `sayGoodbye`. Only `onOpen`'s four run in code order; the rest are set off by server events and timers. The scanner shows "On open" (83 > 106 > 133 > 145) and "Handle function call" (236 > 262: the goodbye follows the tool result when the tool is `end_call`). `warnTimeLimit` (250) is standalone.

Standalone prompts beyond the keys' lists: research-agents `api.py:72` (runs the citation agent) and `crew.py:25`, `:29` (the digest crew's agents: which agent runs which task is set only in `tasks.yaml`, which the scanner doesn't read).

`test/unit/flows.test.js` pins all of this: the Python samples must match exactly, and the JS samples must have exactly the known misses and extras above.
