# 09: Playbook for AI agents

How to work in this repo so the owner gets good results fast. These lessons come from the sessions that built Recall (2026-10-15 to 2026-10-22). Times are US Eastern (EDT).

## 1. Session start (about 5 minutes)

1. **Read every file in `ai_memory/`**, starting with `README.md`, then in the reading order its table gives (this file, then 01 to 08, then 10). This is the owner's rule for every session, before planning or building.
2. Read `CLAUDE.md` (rules for agents) at the repo root. Skim `SPEC.md` (the build contract) for the part you will touch, and the note in `notes/` for that piece of work.
3. Set up the shell (Git Bash), every call:

   ```sh
   export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"
   ```

4. Check the state, read-only:
   - `git -C C:/Users/Ahsan/Desktop/recall status -sb` and `git -C C:/Users/Ahsan/Desktop/recall log --oneline -5`. On 2026-10-22 `main` was the single commit `73cb2c5`, pushed.
   - What is installed (`05_build_test_release.md`, section 7). On 2026-10-22 Recall 0.2.1 was a copy in `%LOCALAPPDATA%\Programs\recall`, with no uninstaller.
5. Run `npm test` in the background. Expect 1016 tests (1012 pass, 4 skipped, 0 fail), then 229 of 229 corpus cases. If it differs, find out why before changing anything.
6. **Ask about the last change.** The owner had just received 0.2.1 (the swimlane board), and it was installed under its new name by copying the app folder. Ask whether Recall opens fine and what they think, in one short message.

## 2. Rules

1. **Accuracy first.** A prompt is shown exactly as the program sends it. Never guess; mark what can't be read, with a reason. Never skip a call silently. This is the product's promise ("100% accuracy (this is critical)").
2. **Never write into a scanned project,** except the user's own saved edits into existing files. No caches, reports or temp files there, and no git commands that change anything there.
3. **jennie (`C:\Users\Ahsan\Desktop\jennie`) is strictly read-only.** Another session edits it. Never copy its source, and never put its prompt text in notes, memory or messages.
4. **Never touch other apps' data:** `%APPDATA%\Recaller`, `%APPDATA%\Recaller Code`, or the `C:\Users\Ahsan\Desktop\recaller` repo. Recall's data is `%APPDATA%\Recall` only.
5. **Never show a window** during tests or checks (section 4).
6. **Never commit or push unless the owner asks.** Ask before deleting anything outside your working set.
7. **Never print secrets:** API keys, the stored GitHub credential, tokens. Tests never read a real `ANTHROPIC_API_KEY`.
8. **Don't install anything** (npm packages, `gh`, tools) without asking.
9. **Code style:** plain CommonJS with `'use strict'`, no build step, no TypeScript sources; `src/core/` never imports Electron; two-space indent, single quotes, semicolons; exact dependency pins. New behaviour comes with unit tests or a corpus case with its answer key.
10. **User-facing text** is short, plain sentences and says "Recall".
11. Write a note in `notes/` for each piece of work (what was done, deviations and why, open issues), and update `ai_memory/` when facts change.

## 3. Running parallel agents

Parallel agents built most of Recall. What worked:

1. **One owner per file.** Before starting, give each agent an explicit list of the files it owns. Each note in `notes/` starts with "Owner of ..." for that reason. An agent may read anything, but writes only its own files.
2. **Shared files have one owner too:** `package.json` (setup), `SPEC.md` (the lead), `test/corpus/**` (the corpus owner; adversarial cases have their own owner).
3. **Answer keys are written without reading the analyzers,** so the corpus stays an independent check.
4. **Report across owners with "Heads-ups for other owners"** in the note, not by editing someone else's file.
5. Run `npm test` after merging all agents' work, not only per agent.
6. If agents fail to start for no clear reason, suspect Avast (`06`, section 4).

## 4. Verifying UI work

1. Never use `npm start` to check a change. Use offscreen windows.
2. Run the UI checks: `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js` (24 checks, fake bridge `src/renderer/fixtures/fake-rc.js`, no real API).
3. For screenshots, use an offscreen `BrowserWindow` and `webContents.capturePage()`, as `design/capture.js` does. Save PNGs in `design/shots/` (git-ignored).
4. **Look at the screenshots yourself** with the Read tool before saying the UI is done. Check at the app's 1280x820 and at 1440 wide.
5. Use realistic data: the five sample repos (`test/corpus/samples/`, or `Desktop\Recall samples\`), never toy data.

## 5. Before handing work back

1. `npm test`: everything passes (4 skipped is normal).
2. If the UI changed: the e2e above, plus screenshots you looked at.
3. If the scanner changed: `npm run test:samples`, and a read-only scan of jennie if relevant (`npm run scan -- C:/Users/Ahsan/Desktop/jennie`).
4. Note and memory updated.

## 6. Working with the owner

- **They write fast, with typos, often dictated.** Read for intent. Split a message into numbered items. If a guess is reasonable, state it at the top of your reply and go.
- **They want:** plain words, speed, low token use, and a bold, clean "real developer" look. Not cute, not chat-like, not busy.
- **UI is judged harshly.** Five prototypes were rejected before one was approved. What finally worked:
  1. After two rejections, stop guessing.
  2. Ask **short multiple-choice questions with ASCII previews** of each option (AskUserQuestion with `preview`). Two rounds converged: the "Workflow map" layout, Royal and Nord themes, then "Swimlanes".
  3. Build UI only after they pick.
- **Ask any UI decision this way:** 2 to 4 options, each with a small ASCII sketch, plus your recommendation.
- They like being shown real things and choosing (the design viewer, screenshots).
- They pause and resume often ("pause everything for 1 hour", "put a pause on this till wednesday 1 am EDT"). See section 7.

## 7. Pauses and long work

1. **Keep continuation scripts, plans and backups outside temp.** The scratchpad (`%TEMP%\claude\...`) gets cleaned. Use the repo (`notes/`) or `C:\Users\Ahsan\.claude\projects\...`.
2. When pausing, write down exactly where things stand and the next command to run.
3. After a resume, and especially after a crash, check for damaged files before trusting the tree (the 01:52 crash left NUL-byte files; `06`, section 9).

## 8. Economy

- The owner said "hurry it up i dont want to use many tokens" and "make it faster". Respect it:
  - read what you need, not everything twice (but all of `ai_memory/` at session start is the rule);
  - search with grep before opening big files (`SPEC.md` is about 37 KB, `notes/` has 20 files);
  - run tests in the background and grep the output instead of reading full logs;
  - use parallel agents only when the work is really parallel;
  - don't build alternatives the owner didn't ask for.

## 9. Reporting status

- A few lines, no essays. What is done, what is next, and an ETA for each, for example:

  ```
  Done: step names fixed, npm test green (1016 / 229).
  Next: CrewAI YAML link, about 20 min. Then screenshots for you.
  ```

- Say plainly when something failed or is unverified.
- Name files with their full paths.
