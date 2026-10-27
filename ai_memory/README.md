# Recall: project memory (start here)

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
