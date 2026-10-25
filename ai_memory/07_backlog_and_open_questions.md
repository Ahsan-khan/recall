# 07: Backlog and open questions

Known issues, the decisions the owner still has to make, and the suggested next steps. Collected on 2026-10-22 from the building session and the "Open" sections of `notes/*.md`. Each item names its source note, where the full detail lives.

## 1. Known issues

### Seen by the owner (UI and workflows)

| # | Issue | Source |
|---|---|---|
| 1 | Generic step names when several steps share one wrapper: "Run step", "Run step (2)" (sales-copilot). Names come from functions. | `notes/ui-map.md`, `notes/samples.md` |
| 2 | CrewAI prompts kept in `tasks.yaml` show "Couldn't read". The scanner lists the YAML file as not supported, but the panel doesn't link the two. | `notes/ui-map.md` |
| 3 | Long workflows (more than about 5 steps, for example research-agents' 7-step report) scroll sideways at 1440 px. | `notes/ui-map.md` |
| 4 | The review diff can't show exact code for literals with dedent, cleandoc or strip; it shows the text the program will send instead. An exact preview needs main to expose the encoder (`rc.previewEdits`). | `notes/ui-map.md`, `notes/app-ui.md` |
| 5 | File:line in the panel is text only; there is no "open in editor" yet. | `notes/ui-map.md` |
| 6 | A full Scan starts every prompt as "Not checked yet" until Claude's check returns. Only saves carry checks over. | `notes/fix-app.md` |
| 7 | Toasts sit at the top and can cover part of the panel title for a few seconds. | `notes/fix-app.md` |
| 8 | Closing the window with unsaved changes doesn't ask first. | `notes/app-ui.md` |
| 9 | A call that sends no prompt at all (for example a transcription call) is `unresolved`, and the UI says "Built while your app runs". That sentence is wrong for such calls. | `notes/integrate.md` |
| 10 | Two workflows are not detected, by design: one ordered by an AI tool call, one by Realtime events and timers. "Capture later" would cover them. | `notes/samples.md` |

### Scanner (core)

| # | Issue | Source |
|---|---|---|
| 11 | A Python wrapper argument that is a call result renders as a placeholder. | building session |
| 12 | Wrapper discovery in `src/core/js/wrappers.js` is O(n²). Fine on the samples; may be slow on big repos. | building session |
| 13 | jennie's main prompts are dynamic: `voice/llm.py` sets `self.system` in `__init__` (needs the decision in 2.1), and its conversation instructions are built by branching methods and passed through an injected client. | `notes/fix-core.md`, `notes/integrate.md` |
| 14 | A project folder named `agents/` makes `from agents import Agent` resolve to the folder, so OpenAI Agents SDK calls are missed. | `notes/app-ui.md` |
| 15 | JS: default-export wrappers and monorepo package imports (`@acme/prompts`) are not followed. | `notes/js.md` |
| 16 | LangChain JS template text with no brace gets no `vars` step, so an edit that adds `{y}` is refused rather than saved. | `notes/edit.md` |
| 17 | A literal read whole by one call and in parts by another isn't linked (`sharedBy`), so there is no "Also used by" warning. | `notes/edit.md` |
| 18 | A Python join separator's repeats are read-only in the app, with a confusing reason. | `notes/edit.md` |
| 19 | The dedent inverse refuses an edit of a chunk whose last line runs into a substituted value (`CANNOT_ENCODE`). Safe, but unsavable. | `notes/integrate.md` |
| 20 | A Realtime `function_call_output` becomes an empty call plus an `unresolved-call` issue. | `notes/js.md` |
| 21 | Many `out.speak(...)` calls on untraceable objects give one weak `possible-call` hint. | `notes/fix-core.md` |
| 22 | `model` stays empty for model factories (`openai('…')`) and `ChatOpenAI(model=…)` receivers. | `notes/app-ui.md` |
| 23 | Cases left out of the corpus on purpose (`\N{name}`, legacy octal, t-strings, agent run calls, HTTP clients passed in as parameters, and more). | `notes/corpus.md`, "Left out on purpose" |

### Second reader (Claude)

| # | Issue | Source |
|---|---|---|
| 24 | **Never run against the real model.** Only fakes so far. The first real run should be a manual check on a small sample, with the owner's key. | `notes/verify.md` |
| 25 | `max_tokens` is 32000 (fixed by SPEC) and includes thinking. A big file may be cut off. Raising it is a SPEC decision. | `notes/verify.md` |
| 26 | The verify cache in `%APPDATA%\Recall` is never pruned. | `notes/verify.md` |
| 27 | JS files with U+2028/U+2029 can be one line off in pairing (text comparison is unaffected). | `notes/verify.md` |

### Housekeeping

| # | Issue |
|---|---|
| 28 | Recall 0.2.1 is installed only as a copy in `%LOCALAPPDATA%\Programs\recall` (2026-10-22 about 02:04): no uninstaller, no Apps-list entry, and no installer left in `dist\`. The old "Recaller Code" 0.2.1 is still installed too. See `05`, section 7. |
| 29 | `C:\Users\Ahsan\Desktop\Recaller Code samples\` is an old duplicate of the samples. The owner chose to keep it for now. |
| 30 | `src/renderer/styles.css` uses only Geist and Geist Mono. The other seven font families copied from Recaller (Instrument Sans, Inter, Manrope, Onest, Plus Jakarta Sans, Sora, Space Grotesk) sit unused in `src/renderer/fonts/` and ship in the installer. |
| 31 | Mac support: nothing is behind a Mac check yet; shortcuts show Ctrl. |
| 32 | The window's title bar overlay is still Recaller's deep green (`TITLE_BAR` in `src/main/main.js`: `#082a1f`, symbols `#e7f7ee`) in both themes. It should follow Royal and Nord. Found in the 2026-10-22 review. |

## 2. Decisions the owner still has to make

Ask these as short multiple-choice questions (see `09_ai_agent_playbook.md`). Don't build any of them before the owner chooses.

### 2.1 Read `self.X` set once in `__init__`?

- **Why it matters:** jennie's only Claude system prompt is `self.system`, set once in `__init__`. Today SPEC 5 and the corpus case `python/class_attributes` require it to be dynamic, so Recall can't show or edit it.
- **Options:**
  1. Keep it dynamic (strict; jennie's prompt stays hidden).
  2. Read it when it is assigned exactly once, in `__init__`, from a literal, and never reassigned anywhere (the Python analyzer's guarded rule from `notes/python.md`). Needs a SPEC change and a corpus update.
  3. Read it always.
- **Recommendation:** option 2. It is still exact, and it unlocks the owner's own product.

### 2.2 Build "capture later"?

- Record the real prompts from test runs, for prompts built at runtime. The owner chose "Mark now, capture later" on 2026-10-16; the marking is done, the capture is not.
- **Options:** (1) a small local proxy or SDK hook that logs prompts during the user's tests; (2) import logs from LangSmith / OpenTelemetry-style traces; (3) not now.
- **Recommendation:** option 1 after 2.1. It covers jennie's branching instructions and the two undetected workflows.

### 2.3 MCP server

- An MCP server so coding agents can list and edit prompts through Recall's exact scanner and editor. It is part of the first agreed roadmap ("desktop + CLI/MCP first").
- **Options:** (1) read-only tools first (scan, list, show); (2) read and edit with the same diff-and-verify rules; (3) later.
- **Recommendation:** option 1 next, then 2. `src/core` has no Electron imports, so it can be reused directly.

### 2.4 GitHub PR integration

- PR comments and checks that show which prompts a change touched.
- **Options:** (1) a GitHub Action that runs the CLI and posts a prompt diff; (2) a GitHub App; (3) later.
- **Recommendation:** option 1 after MCP. It is cheap, because the CLI already exists.

### 2.5 Web app

- **Options:** (1) later, after PR integration (the agreed order); (2) never; (3) sooner.
- **Recommendation:** option 1.

### 2.6 Business model

- Not decided. Ask only when the owner brings it up; offer two or three concrete options (for example free desktop plus paid team features, or a one-time licence).

## 3. Suggested next steps (in priority order)

1. **Confirm the install.** Recall 0.2.1 is copied in (`05`, section 7). Ask the owner whether it opens fine, whether they want a proper install with an uninstaller (they run the installer from `npm run dist` themselves), and whether to uninstall the old "Recaller Code" and delete `Recaller Code samples`.
2. **Ask how 0.2.1 feels.** The owner had only just seen the swimlane board. UI is judged harshly; get their reaction before building more.
3. **First real Claude check** (issue 24), on one small sample, with the owner's key and the owner watching.
4. **Decision 2.1** (`self.X`), then make jennie's system prompt readable if the owner agrees.
5. **Quick UI fixes:** better step names (issue 1), link the CrewAI YAML (2), the long-workflow layout (3), ask before closing with unsaved changes (8), the wording for calls with no prompt (9), the title bar colour (32).
6. **Scanner fixes:** issues 11, 14, 15, 16, 17, then the O(n²) wrapper discovery (12) before trying large repos.
7. **MCP server** (2.3), read-only first.
8. **Capture later** (2.2).
9. **GitHub PR integration** (2.4), then the web app (2.5), then phone/Slack. This is the roadmap agreed in the first discussions.
