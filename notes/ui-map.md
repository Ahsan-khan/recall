# The workflow board (UI, 2026-10-21)

Replaces the List/Map renderer (notes/app-map.md and app-ui.md are history). Files: `src/renderer/app.js` (UI), `mapmodel.js` (pure: map, states, review diff), `logic.js` (pure: edit model, encoders, compare rules, save batches), `index.html`, `styles.css` (Royal by default, Nord via `html[data-theme]`).

## What the owner sees

- **Top bar:** project switcher (recent projects, "Open another folder…", "Scan again"), "Jump to a prompt" (Ctrl+K), Scan or Stop, theme toggle (Alt+1 Royal, Alt+2 Nord), settings.
- **First run:** the folder dialog, then a scan with "Reading N of M files…" and Cancel. Nodes appear when the inventory arrives (the bridge sends it at the end).
- **The board (swimlanes, replaced the line map on 2026-10-21):** one organized grid. A header row of STEP 1, STEP 2… columns (up to the longest workflow) stays put going down; each workflow is a lane whose header (name, then `entry() · n steps`, on two lines when it doesn't fit, file:line and how the order was found on hover) stays put going sideways. Steps are cards in their step column (status dot, name up to 2 lines, provider mark + provider in lower-case mono, "2 calls" for a step with several calls), joined by a thin connector with an arrowhead. Every column has the same width, so cards line up across lanes. Below: **Standalone**, **Other prompts** (each card names its file:line) and **In tests (n)** (folded; opens in place), whose cards wrap on the same columns with no connectors. No workflows: one quiet line, then those lanes. Lanes are split by thin rules with a very subtle alternating tint; a fade at the right shows more columns, and the stats line keeps a soft fade above it.
- **Card states:** normal; needs a look (dot with a ring in the status colour); couldn't read (dashed card, hollow dot); selected (accent outline and glow); edited, not saved (accent dot at the corner); keyboard cursor (accent outline). Provider marks are muted per-theme hues (`--pv-openai`, anthropic, gemini, langchain, llamaindex, crewai, litellm, other) in both themes.
- **Split and keys:** a card or Enter opens the prompt panel; the board stays at its left (44%, scrolling sideways by whole columns so the open card is in view), and from 2200px wide it shows the whole board beside the panel. Left/Right move within a lane, Up/Down to the nearest card in the lane above or below, Enter opens, Esc closes. Geometry: `layoutBoard()` in app.js sets `--cols`, `--colw` (232-262px full screen, 226px beside the panel), `--lanew` and `--bw`; key moves are `boardMove` in mapmodel.js.
- **The prompt panel:** name, workflow and step, provider · model, function, file:line, status. System / User / Assistant sections with line numbers, `{value}` tokens, "// decided when your app runs: …" lines and read-only text that says why.
- **Editing:** type in place; "N changes · Undo · Review diff · Save" (Ctrl+S). Save goes through `rc.saveEdits` with the scanned sha256; "Saved into <file>" offers Undo. Errors are plain and say nothing was written.
- **Claude's check:** after a scan when a key is set and checking is on; a mismatch opens a side-by-side compare.

## How workflows are found (src/core/flows.js)

Each analyzer lists the project's functions and the calls in them (`functions`, SPEC section 2). From those:

- A **step function** is the innermost function holding an AI call; for a wrapper call site, it is the call site itself (so three `runStep(...)` calls are three steps).
- A **workflow** is the lowest function that calls at least two step functions, directly or through one helper with no AI call, in its source order. A `main()` that calls two workflows does not merge them.
- A **LangGraph** graph (`add_node`/`add_edge`/`add_sequence`, listed conditional targets) or a **CrewAI** crew (`Crew(tasks=[...])`, `@CrewBase` task order) gives the order instead. When a function only builds the graph or crew, the workflow starts at its one caller.
- Each AI call is in at most one workflow. Calls in test files are listed under In tests.
- Names: humanized function names ("run_report" → "Run report"); repeated wrapper steps are numbered ("Run step (2)").

Nothing is guessed: steps in different if/else, try/except or match arms, a call after an `if` arm that returns, a helper that leads to two step functions, event handlers, tool callbacks and timers all leave their prompts standalone.

## Known limits

- The two hand-made sample flows that describe runtime behaviour (recipe-studio's meal planner tool call, voice-concierge's live call events) are not inferred, by design (notes/samples.md).
- LangGraph routing the code doesn't list (`Command(goto=...)`, `Send`, a router with no path map) stops the order at that node.
- A CrewAI task whose text is in `tasks.yaml` shows as "couldn't read": the scanner lists the YAML file as not supported yet, but the panel doesn't link the two.
- Names come from functions, so a generic wrapper gives generic step names ("Run step", "Run step (2)").
- Review diff can't show exact code for literals with dedent, cleandoc or strip; it shows the text the program will send instead.
- A workflow longer than about 5 steps (research-agents' 7-step "Run report") doesn't fit 1440px full screen: the board scrolls sideways, with the lane headers held in place and a fade at the right edge.
- A step whose calls use several providers shows the first by name and one mark per provider; the full list is in the card's label.
- File:line in the panel is text only (no "open in editor" bridge call yet).

## Checking it

- `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js`: 24 offscreen checks with the fake bridge (fake option `extras` adds a two-call step and In tests).
- Board screenshots of the five samples (real scans, real files): `design/shots/swimlanes/<sample>-<theme>-<width>-{board,split}.png`, plus `states-<theme>-1440-{board,split}.png` on the built-in sample. The older line-map shots in `design/shots/qa/` are history.
