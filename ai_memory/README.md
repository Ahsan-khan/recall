# Recall: project memory (start here)

**Newest update, 2026-10-27:** Iris **0.7.0** adds **Prompt Observatory**, a separate
local Qwen researcher with a fresh-context challenger, deterministic synthetic
AST/source evaluations, evidence/review histories, resumable jobs, bounded public
web/GitHub tools and periodic audits/quarantine. It learns reviewed research hints;
it does not train weights, auto-edit the scanner or promise complete static coverage.
Desktop source integration reads current accepted hints as untrusted discovery data
and preserves all exact source/edit checks. See `docs/prompt-observatory.md` and
`notes/prompt-observatory-2026-10-27.md`.

The owner explicitly approved starting the hidden worker after final checks. It is
running as **Node PID 45552** from `src/cli/research.js daemon`, configured by
`config/prompt-observatory.local.json`, using the already installed
`qwen3-14b-longrun-agent:latest`. Data: `%APPDATA%/Iris/prompt-observatory`.
Doctor confirms full GPU residency (~9.6 GiB on the RTX 5080, 16K context). Initial
unsupported proposals were rejected despite model support. General web search needs
an explicit Brave token; public GitHub/primary-source research works without it.
Worker lifetime is the process; no Windows startup/service task was installed. Its
PID can be reused later, so verify ownership before any forced stop.

Validation: **1,225 passed, four skipped, zero failed; 265/265 corpus cases**. The final
targeted research suite is **74/74 passing**, including the last priority-selection
regression after the full run. Tests used synthetic fixtures and mocked APIs only;
approved production research uses public sources and local inference. No user data
was used for testing, no screenshots or screen/browser access, and no commit/push.
Built `dist/Iris Setup 0.7.0.exe` (118,169,936 bytes); packaged version and all 10 checked
research/integration source hashes match. **Iris 0.7.0 is installed** after the owner
closed Iris and explicitly approved the silent update. NSIS exited 0; the installed
version, executable and all ten checked source hashes match the package. No Iris
process was launched. The background research worker (Node PID 45552) remains active.
Reopen Iris to use the update; scans can read current accepted research guidance.

**Newest update, 2026-10-27:** Iris **0.6.2** implements the owner's “small window that pops
out to edit.” Edit prompt opens a centered dialog over a dimmed, inert overview. It contains
exact prompt text, original source destinations, branch/shared-text notices and edit/review/save
actions. Closing retains drafts; review stays in the dialog; successful save returns to the
reader with Undo. Tab stays inside, project navigation/scan shortcuts pause, and long prompts
scroll while actions remain visible. The overview leads with jobs/steps and one summary or
excerpt per job; candidates, result links, variants and evidence are expandable. Source checks
and save safeguards are unchanged. See `notes/focused-prompt-editor-2026-10-27.md`.
Validation: **1,152 passed, four skipped, zero failed; 265/265 corpus cases; 41/41 offscreen UI
checks**. Dialog tests cover retained drafts, keyboard isolation, source-file save, and long
text at widths 600–2560 and native zoom 70–130%. Only synthetic data/mocked APIs were used;
no screenshots or user screen/browser access occurred. No commit or push.
Built `dist/Iris Setup 0.6.2.exe`; the packaged version and all 13 checked file hashes match
the tested source. **Iris 0.6.2 is installed** after the owner closed Iris and explicitly
approved installation. NSIS exited 0; the installed version and all 13 checked file hashes
match the tested source. No app was launched. Reopen Iris; Edit prompt now opens the small
focused editor, with review/save in the same window.

**Newest update, 2026-10-27:** Iris **0.6.1** makes direct source editing obvious. Prompt
headers show the linked codebase, actual original definition file(s) and Edit prompt action.
Imported definitions use their own source paths; the AI call site is separately labelled Used in
under Code details. Review lists exact dirty files and ends with Save to codebase. Existing
literal-only editing, locked runtime values, shared-text notices, hash checks and Undo remain.
The moved header Edit disables during writes/Undo. A real save bug is fixed: an unresolved
catalogue field no longer suppresses rereading of an editable discovered field at the same call.
See `notes/direct-codebase-editing-2026-10-27.md`.
Validation: **1,152 passed, four skipped, zero failed; 265/265 corpus cases; 39/39 offscreen UI
checks**. Real-worker synthetic tests verify original imported-file save and Undo, unchanged
caller code, no exported/leftover files and no extra AI requests. No user data or screenshots
were used, no user screen/browser access occurred, and no commit or push was made.
**Iris 0.6.1 is installed** after the owner closed Iris and explicitly approved the update.
NSIS exited 0; the installed version and all 13 source-check/editor/interface file hashes match
the tested source. No app was launched by the assistant. Reopen Iris and scan, then select a
source-linked prompt: Edit prompt → Review changes → Save to codebase writes its original file.

**Newest update, 2026-10-27:** Iris **0.6.0** implements the owner's approved Claude-first
discovery architecture. Desktop scans use Claude by default (Anthropic API key required),
reviewing all listed Python/JS/TS source rather than AI-prefilter candidates only. Parsers
then recover exact source text; the independent code scanner also runs and findings are unioned.
Unknown integrations need no catalogue rule. Claude titles/summaries are separate from prompts;
uncertain findings remain visible/read-only, and suggested connections are labelled possible.
Coverage/setup/failure notices remain visible; cached source snapshots stay outside projects.
Internal source descriptors support safe edit/reread without another AI call during saving.
After save, earlier AI explanations are labelled until a full rescan. See
`notes/claude-led-discovery-2026-10-27.md` and the updated SPEC section 5.
Validation: **1,148 passed, four skipped, zero failed; 265/265 corpus cases; 38/38 offscreen UI
checks**. All model responses were mocked and all project fixtures synthetic. No real API call,
user project scan, screenshot or user screen/browser access was used. No commit or push.
**Iris 0.6.0 is installed** after the owner closed Iris and explicitly approved the update.
NSIS exited 0; the installed version and all 13 discovery/source-check/worker/interface file
hashes match the tested source. No app was launched by the assistant. Reopen Iris and rescan;
Claude discovery needs an Anthropic API key configured in Settings.

**Newest update, 2026-10-27:** Iris **0.5.0** adds ComfyUI model-input discovery (CLIP,
SDXL, SDXL Refiner, Flux) without a prompt-length threshold, and source-derived image-purpose
titles. JS/TS follows conditional variants, supported helper functions, explicit image-node
links and model outputs passed into later prompts. The reader shows branch conditions and
downstream impact; Overview distinguishes data dependencies from call order. Unknown JS/TS
node schemas and branch limits are explicit review items. Python gets direct node-text recovery;
the richer tracing is JS/TS. This is deterministic code analysis, not a newly added cloud AI
naming service or runtime capture. See `notes/model-input-tracing-2026-10-27.md`.
Validation: 1,086 passed, four skipped, zero failed; 265 corpus cases and 33 offscreen UI checks
passed. Only synthetic fixtures were used, with no screenshots or user screen/browser access.
No commit or push was made. **Iris 0.5.0 is installed** after the owner closed Iris and approved
the update. NSIS exited 0; the installed version and all 11 scanner/interface file hashes match
the tested source. No app window was opened. Reopen Iris and rescan to refresh old scan results.

**Newest update, 2026-10-27:** Iris **0.4.2** is installed. The owner found the interface too
zoomed in. The app now starts at 90% native zoom, with visible − / percentage-reset / + controls
and Ctrl/Cmd minus, plus and zero shortcuts. View size is bounded to 70–130%, saved, and restored
on reload/restart. Spacing and headings are tighter, the overview uses the window width, and
sequence cards fit side by side when space permits. See `notes/compact-view-2026-10-27.md`.
Validation: 1,062 tests passed, four skipped; 263 corpus cases and 32 offscreen UI checks passed.
No screenshots or user data were used in testing. No commit or push was made.

**Latest update, 2026-10-27:** Installed Iris **0.4.1** adds Overview as home after the owner clarified that
they need to see what their app uses AI for and how those jobs connect. Jobs come from traced
flows and request-owning functions, with prompt excerpts and compact ordered steps. File-level
groups are no longer the overview. Unconfirmed definitions are separate; shared text never
implies execution order or data flow. See `notes/jobs-overview-2026-10-27.md`. Validation:
1,061 tests passed, four skipped; 263 corpus cases and 30 offscreen UI checks passed.

**Current update, 2026-10-27:** Iris **0.4.0** is built and installed for Ahsan. The owner selected
the Prompt library mockup and requested installation. Home is now a searchable list plus prompt
reader, with plain-language role labels, collapsed source details and explicit Edit → Review
changes → Save. How they connect retains the flow board. Scanner fixes and prompt isolation from
0.3.1/0.3.2 are included. Read `notes/readable-library-2026-10-27.md`,
`notes/prompt-library-2026-10-27.md`, and `notes/configurable-local-ai-urls-2026-10-27.md`.
Validation: 1,057 tests passed, four skipped; 263 corpus cases and 28 offscreen UI checks passed.
Only synthetic data was used. No screenshots or user screen/browser access occurred. The owner's
current instructions require explicit action-specific permission before screenshots or controlling
their screen/browser, and prohibit testing with their data. No new AI discovery/naming service
was added; that remains a proposed improvement. Working changes are not committed or pushed.

This folder is the long-term memory of **Recall**. It lets any person, AI agent or LLM continue the work without the conversations that built it. Everything is plain text, and every flow is written out in words.

**The owner's first rule: read every file in this folder before planning or building anything.**

## Start here: the state on 2026-10-22 (about 02:10 EDT, checked on disk)

**Update, 2026-10-26:** The app is now **Iris** 0.3.0 (renamed from Recall at the owner's request; data folder `%APPDATA%Iris`, carried over from `%APPDATA%Recall` on first start). The scanner was fixed for "No prompts found" and tested on 30 synthetic codebases in `test/corpus/synthetic/`. Read `12_iris_rename_and_scanner_2026-10-26.md`. Not built, installed, committed or pushed.

**Update, 2026-10-25:** Recall 0.2.2 is built and installed in `C:\Users\User\AppData\Local\Programs\recall` (NSIS, exit 0). It fixes prompt recovery in `rs-personality-lab` and adds the owner's approved Stone/burgundy workspace and AI-prompt return-arrow logo. The installed scanner recovers four source templates alongside 12 AI calls, with no parse/read errors. Read `11_recovery_and_redesign_2026-10-25.md` for the current UI and logic, and `notes/prompt-recovery-and-redesign-2026-10-25.md` for validation. Tests: 1027 passed, four skipped; all 231 corpus cases and 26 offscreen UI checks passed. Older UI/version descriptions below are historical.

**Update, 2026-10-24 (current Windows account):** Built and installed Recall 0.2.1 from `C:\Users\User\Documents\GitHub\recall`. The NSIS installer succeeded and installed to `C:\Users\User\AppData\Local\Programs\recall`, with an uninstaller, a Windows Apps entry, and Desktop and Start menu shortcuts. The installer remains at `dist\Recall Setup 0.2.1.exe`. All 1012 active tests, 229 corpus cases, and 24 offscreen UI checks passed (4 tests skipped). The installed scanner also passed a sample scan. See `notes/build-install-2026-10-24.md`. The Ahsan paths and manual-install state below describe the earlier machine/account.

1. **Recall** is a Windows desktop app (Electron) that finds every prompt a codebase sends to an LLM, shows the AI workflows as a swimlane board, and edits prompts in place in the real source file. Version **0.2.1**.
2. **Code:** `C:\Users\Ahsan\Desktop\recall`, branch `main`, pushed to the **private** repo https://github.com/Ahsan-khan/recall. One commit: `73cb2c5` "Recall v0.2.1: find, map and edit the prompts in your code".
3. **Identity:** product name `Recall`, app id `com.akhan.recall`, data folder `%APPDATA%\Recall`, installer `dist\Recall Setup <version>.exe` (made by `npm run dist`; at about 02:10 on 2026-10-22 `dist\` held only `win-unpacked\`, no installer file).
4. **History:** built 2026-10-15 to 2026-10-22 as "Recaller Code" inside the Recaller repo (`C:\Users\Ahsan\Desktop\recaller`, branch `recaller-v3`, never committed there), then made standalone and renamed on 2026-10-22.
5. **UI:** the swimlane board (one lane per workflow), with Royal (purple, default) and Nord themes. Approved by the owner after five rejected designs.
6. **Tests (rerun 2026-10-22 about 02:10):** `npm test` = 1016 tests (1012 pass, 0 fail, 4 skipped) plus 229 of 229 corpus cases; the offscreen UI check `ui.e2e.js` = 24 passed, 0 failed.
7. **Installed:** Recall 0.2.1 is in `%LOCALAPPDATA%\Programs\recall` since about 02:04 on 2026-10-22, copied from `dist\win-unpacked\` (there is no `Uninstall Recall.exe` and no entry in Windows' Apps list). Shortcuts `Recall.lnk` are on the Desktop and in the Start menu, and it has run once (`%APPDATA%\Recall` exists). The old "Recaller Code" 0.2.1 is still installed in `%LOCALAPPDATA%\Programs\recaller-code` (the Apps list still says 0.2.0, because 0.2.1 was copied in place).
8. **Sample repos:** `C:\Users\Ahsan\Desktop\Recall samples\` (5 git repos, made by `npm run samples`). The old `Desktop\Recaller Code samples\` is kept by the owner's choice.
9. **Waiting for the owner:** "capture later" (runtime prompts), reading `self.X` set in `__init__`, an MCP server, GitHub PR integration, a web app, the business model.
10. **Next:** ask the owner what they want; the backlog and a suggested order are in `07`.

## The files and the reading order

Read them all, in this order:

| # | File | What it contains |
| --- | --- | --- |
| 1 | `README.md` | This index, the state, the standing rules and where things are |
| 2 | `09_ai_agent_playbook.md` | How an AI agent works in this repo: session start, rules, parallel agents, checking with offscreen screenshots, asking the owner, reporting |
| 3 | `01_product_and_owner.md` | What Recall is and why it exists, the competitors, users, platforms and roadmap; the owner's goals, taste and style, and how to work with them |
| 4 | `02_decisions_and_history.md` | A dated timeline from 2026-10-15 to 2026-10-22 and the decision log, with the owner's words |
| 5 | `03_architecture.md` | Processes, the module map, the inventory data model, and every key flow (scan, reading Python and JS/TS, workflow detection, verification, edit and save, the CLI), plus the accuracy rules |
| 6 | `04_ui.md` | The current swimlane UI, the prompt panel, settings and themes, how the UI is tested, and the design history |
| 7 | `05_build_test_release.md` | Setup, every npm script, the test suites and counts, the corpus format, the sample repos, building and installing, versions |
| 8 | `06_environment_and_gotchas.md` | This PC's quirks and every lesson: Node on PATH, `ELECTRON_RUN_AS_NODE`, Avast, line endings, no `gh`, the crash, jennie |
| 9 | `07_backlog_and_open_questions.md` | Known issues, the owner's pending decisions with options, and the next steps |
| 10 | `08_user_messages_verbatim.md` | Every message the owner typed about this app, word for word, with times, and their multiple-choice answers |
| 11 | `10_build_conversation_facts.md` | The raw fact sheet from the conversation that built Recall, kept as written. Where it differs from files 01 to 09 (for example the in-place update's date, or the install), those files are right |
| 12 | `11_recovery_and_redesign_2026-10-25.md` | Current 0.2.2 prompt-recovery changes, approved Stone workspace and AI-prompt logo, tests and present-account paths; supersedes earlier UI/version descriptions |
| 13 | `12_iris_rename_and_scanner_2026-10-26.md` | The rename to Iris 0.3.0, the scanner fixes behind "No prompts found", the 30 synthetic codebases and the other-language flags |

Outside this folder, also know: `SPEC.md` (the build contract), `CLAUDE.md` (short rules for agents), `notes/` (one note per piece of work), `docs/research.md` (market and technical research) and `design/` (research, prototypes and capture tools).

## The owner's standing rules

1. **Read all of `ai_memory/` first,** before planning or building.
2. **Never commit or push unless the owner asks.** Ask before deleting anything outside the working set.
3. **Never show windows during tests.** Use offscreen windows and `capturePage`. Don't run `npm start` or `npm run designs` unless the owner asks.
4. **Never touch jennie or Recaller's data.**
   - `C:\Users\Ahsan\Desktop\jennie` is strictly read-only (another session edits it), and its prompt text never goes into this repo or these notes.
   - Recaller's data (`%APPDATA%\Recaller`) and repo (`C:\Users\Ahsan\Desktop\recaller`) are off limits. Recall uses only `%APPDATA%\Recall`.
5. **Plain words,** in the app and in reports: short sentences, the owner's own words (prompt, step, workflow, scan, the actual file).
6. **Accuracy first.** Show a prompt exactly as the program sends it. Never guess; mark what can't be read, with a reason; never skip an AI call silently. Never write anything into a scanned project except the user's own saved edit.
7. **Before any UI work, ask multiple-choice questions with ASCII previews,** then build a prototype on the sample repos and get a "yes" before building it into the app.
8. **Be lean.** The owner watches token use and time: read what you need, report in a few lines.
9. **Tests never call real APIs** and never read a real `ANTHROPIC_API_KEY`. Run `npm test` before handing work back.
10. **Never print secrets.** The GitHub credential is stored by Git Credential Manager; never print it.

## Where things are

| What | Where |
| --- | --- |
| Code | `C:\Users\Ahsan\Desktop\recall` (branch `main`) |
| GitHub | https://github.com/Ahsan-khan/recall (private; no `gh` CLI on this PC) |
| App data | `%APPDATA%\Recall` (`RECALL_DATA_DIR` redirects it for development runs only, never in a packaged app) |
| Installer | `dist\Recall Setup <version>.exe` (built by `npm run dist`; not present on 2026-10-22, only `dist\win-unpacked\`) |
| Installed apps | Recall 0.2.1: `%LOCALAPPDATA%\Programs\recall` (a copy, no uninstaller). Old: `%LOCALAPPDATA%\Programs\recaller-code`, data `%APPDATA%\Recaller Code`, backup of its 0.2.0 files in `%LOCALAPPDATA%\recaller-code-backups\` |
| Sample repos | `C:\Users\Ahsan\Desktop\Recall samples\` (helpdesk-ai, recipe-studio, research-agents, sales-copilot, voice-concierge) |
| Design work | `design/research/` (patterns.md, owner-taste.md), `design/directions/` (d1 to d5 prototypes), `design/shots/` (git-ignored screenshots) |
| Old home | `C:\Users\Ahsan\Desktop\recaller` (Recaller's repo; keeps only the untracked `ai_memory/16_recaller_code_research.md`, copied here as `docs/research.md`) |
| Claude's auto-memory | `C:\Users\Ahsan\.claude\projects\c--Users-Ahsan-Desktop-recaller\memory\` (short notes from the building sessions) |
| Node | `C:\Users\Ahsan\AppData\Local\Programs\nodejs` (not on PATH; in Git Bash run `export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"`) |
