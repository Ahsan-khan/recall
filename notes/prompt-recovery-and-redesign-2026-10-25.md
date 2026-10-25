# Prompt recovery and redesign, 2026-10-25

Owner: this chat. Scope: Python request-field reading and source definitions, their safe editing and display, the approved workspace and branding, version 0.2.2, build and installation.

## User request

Recall was not finding the prompts in `C:\Users\User\Documents\GitHub\rs-personality-lab`. The user also wanted a more considered aesthetic, a new logo and a scheme other than green. They chose Stone & burgundy, requested more colour and a fuller return-arrow emblem that communicates AI / LLM prompts, then approved the final design: "Yes, use this design". They explicitly reiterated that the logic must work as intended.

## Causes and changes

- Reading `**request` discarded its system and messages when an unrelated option such as `thinking` was assigned. Python now checks the requested dictionary field independently. Writes to that field, unknown keys, unsafe aliases and nested mutations remain conservative. A field check cannot authorize the whole dictionary.
- Default prompt text behind constructor state and helper functions was invisible. Python now also lists single, unconditional text definitions with prompt/instructions names or role-template names. Generic HTML and SQL templates are excluded. Definitions already read as call text are omitted.
- These definitions are `inventory.templates`, separate from actual calls, with stable ids, exact literal sources and `sourceOnly: true`. They are not counted or sent for verification as AI calls. The panel explicitly explains runtime overrides and formatting. Calls with unreadable runtime text keep their reasons and link to definitions in their file.
- Source definitions use the existing source authorization, scanned hash, encoding, reparse, rereading and atomic-write rules. Both the main source index and core rereading include them. Shared definitions carry edit warnings. Diff, Save, undo and navigation with unsaved text are covered.
- A project with definitions but no fixed workflows opens on Source templates. The sidebar also offers Workflows and All prompts.
- Stone is the default: cream, burgundy, coral/blue/amber workflow accents, readable card excerpts and a split editor. Royal and Nord remain, including their original shortcuts; Alt+3 selects Stone. The native title bar follows the theme. The logo is layered prompt cards, a return arrow, a prompt glyph and an AI chip. Production files: `src/renderer/workspace.css`, `index.html`, `app.js`, `brand/recall.png`, and `build/icon.png`. `scripts/make-icon.js` uses the approved logo without opening a window.
- Package and lockfile versions are 0.2.2; dependency versions are unchanged. The lockfile's stale root 0.1.0 metadata was synchronized.

## Check on the user's project

Read-only scan: 12 AI calls and four source templates, in `agent/game_agent/chat.py` and `planner.py` (default system and user templates in each). Two previously unresolved call paths can now expose their unchanged prompt fields. Remaining constructor choices, injected clients and custom rendering still depend on runtime code; they are not guessed.

The saved system/template overrides observed in the project's settings/personality JSON were empty. No keys or private prompt text were copied into tests or these notes. No files in the user's project were changed, and its code was never run.

Offscreen captures of the real renderer showed all four definitions, editable text, explicit source labels and no page overflow at 1440 and 1280. Captures are git-ignored under `design/shots/recovery/`; `design/capture-recovery.js <project> [width]` uses an in-memory fake bridge, including fake saves.

## Validation

- `npm test`: 1031 tests, 1027 passed, four skipped, zero failed; all 231 corpus cases passed.
- Offscreen UI: 26 passed, zero failed, including source template edit/diff/save/undo and sidebar navigation preserving unsaved text.
- Five sample repos passed their corpus checks.
- Focused cases cover request options, prompt-key writes, unknown keys, aliases, nested containers, readback after editing, source-only definitions, unrelated templates and shared definitions.
- No test called a real API or opened a window. `git diff --check` passed.

## Package and install

- `npm run dist` succeeded: `dist/Recall Setup 0.2.2.exe`.
- The packaged core scanned the user's project: 12 calls, four editable source templates, no parse/read errors. Packaged branding and styles match the source files.
- Recall was closed before installation. The installer ran silently with `/S` and exited 0.
- Installed version 0.2.2 at `C:\Users\User\AppData\Local\Programs\recall`. The installed executable's SHA-256 matches `dist/win-unpacked/Recall.exe`.
- Verified `Uninstall Recall.exe`, Windows Apps entry `Recall 0.2.2`, and Desktop / Start menu shortcuts pointing to the installed executable and its new icon.
- The installed core repeated the same read-only project scan: 12 calls, four source templates, no parse/read errors. Installed logo and workspace CSS match the source.
- No application window was opened during testing or installation. No commit or push was requested or made. Existing local changes to `ai_memory/README.md` and `notes/build-install-2026-10-24.md` were preserved.
