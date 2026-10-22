# app-review notes

Task: app-review (2026-10-17). Review only: no file in the app was changed. Owner of this file only.

## How the review was done

- **Read:** SPEC.md, the research brief's scanner sections, `src/main/{main,preload,scan-host}.js`, the page half and the status/wording helpers of `src/renderer/app.js`, `map.js`'s contract and status rule, `index.html`, and the notes of app-main, app-ui, app-map and integrate.
- **A direct core scan:** `scanProject('test/corpus/projects')` through `src/core/index.js` gave 21 calls in 46 files (19 AI files) and 1 issue.
- **The real app, offscreen:** the real `main.js` started in Electron 44.4.5 through `scripts/run-electron.js`. Real preload, IPC, scan-host workers and core were used.
  - Only three things were replaced:
    - `BrowserWindow`: forced `show: false` and `offscreen: true`, with `show()` and `focus()` turned off, so no window was ever on screen;
    - the folder picker: it answered with the test folder;
    - `shell.openExternal`: it only logged.
  - The data folder was a scratch folder (`RECALL_DATA_DIR`), deleted afterwards.
  - `ANTHROPIC_API_KEY` was unset. `ANTHROPIC_BASE_URL` pointed to 127.0.0.1.
- **Saves and the second reader** ran on a scratch copy of `test/corpus/projects`, never on the corpus.
  - The second reader answered from a fake streaming Messages endpoint on 127.0.0.1, which gave back the scanner's own reading, with one file changed on purpose.
  - No request left the computer.
- **The corpus was hashed** before and after the runs: it was unchanged, with no temp files.
- **Tests run:**
  - main: 80 tests, 79 pass, 1 skipped;
  - `src/renderer/fixtures/renderer.test.js`: 48 pass;
  - the map member's `scratchpad/map/map.test.js`: 28 pass.

Scripts are in `scratchpad/app-review/` (`capture.js`, `flows.js`, `flows2.js`, `flows3.js`, `scan-direct.js`). The 57 PNGs are in `scratchpad/rc-shots/app-review/`, and I viewed every one.

## What holds

- **The bridge matches SPEC 8.** `window.rc` has exactly the SPEC calls plus `platform`. Each extra reply field is additive and noted in app-main's notes.
  - Main refused each of these with a plain message:
    - a `readSource` with `..` or an absolute path;
    - a scan of a folder that wasn't opened;
    - an unknown setting;
    - a forged `saveEdits` source (`UNKNOWN_SOURCE`).
- **Security holds:**
  - `contextIsolation`, `sandbox` and `nodeIntegration: false` are set (confirmed on the real window);
  - the page has no `require`, `process` or `Buffer`;
  - CSP `connect-src 'none'` blocked `fetch`, and a `file:` image outside the app was blocked;
  - `settings.json` holds only `{ enc }`, and `getSettings` never returns the key.
- **The second reader works end to end:**
  - the request carried model `claude-opus-5-5`, `fallbacks: 'default'` and the `anthropic-beta: server-side-fallback-2026-07-01` header, with no `thinking`;
  - verified, mismatch with Compare, built at runtime (grey), reader-missed with Claude's reading, the error (529) wording and Stop all showed correctly in the List view and on the map.
- **A Python save with quotes, a backslash, braces and an emoji** changed only that string's line and left no temp file.

## Findings

These are reported in the structured reply; the summary is here for the team.

1. **High: a text-file prompt can silently undo a change made on disk after the scan.**
   - Text files the code reads aren't in `inventory.files`, so the page sends the hash `readSource` returned, which is the file as it is now.
   - edit.js refuses only when the file's length changed.
   - Repro on the copy:
     - scan;
     - change `prompts/system.txt` "help desk" → "HELP DESK" (same length);
     - open Answer question: the document still shows "help desk", with no warning;
     - type and Save: "Saved into …", and the file says "help desk" again.
2. **Medium: saving one prompt resets every other prompt to "Not checked yet".** It also drops earlier "Claude found a possible prompt" issues.
   - The reason: the save's rescan replaces the inventory, and only the edited prompt and the prompts sharing its text are checked again.
   - Seen: 21 verified → save → 21 not checked.
3. **Medium: "Built while your app runs: none of its text is written in the code"** is shown for every unresolved prompt.
   - Shown in the List header; the map tooltip says the same.
   - It is untrue when the scanner just couldn't follow the code. Example: "comes from the acme_bot package", where the text is in `acme_bot/prompts.py`.
   - integrate's notes give another: a transcription call that sends no prompt at all.
4. **Medium: opening a folder above a Python project loses Python wrapper callers.**
   - `python/project.js` tries absolute imports only from the opened folder, its top-level `src/`, and a non-package script folder.
   - So `features/summaries.py`'s `from llm.client import complete` fails, and jobs.py's 4 prompts are not listed. Only the wrapper "Complete" `{{system}}/{{prompt}}` is listed.
   - In the same way, `py-src-layout`'s `demo.py` prompt becomes an unresolved `bot.py` call.
5. **Medium: renderer and map tests are not in `npm test`.** The map's 28 tests exist only in the scratchpad.
6. **Low:**
   - the Save key button stays enabled after saving (the field is empty), and a refused key is wiped;
   - "Checking with Claude: 0 of 0 files" shows when a check starts;
   - every wrapper hop is labelled "The AI call inside the wrapper", and the header names only the first wrapper;
   - possible-call rows are indistinguishable (six rows of "A possible AI call · core/catalog.js:1112");
   - the summary's "built partly at runtime" chip has a grey dot that no unchecked row shows;
   - a toast covers the footer note, and an old "Saved into…" note survives a later Scan;
   - CSP keeps `style-src 'unsafe-inline'`, which nothing needs;
   - folder names break mid-word at 640 px;
   - the Map view opens with the panel docked, and issues can't be opened from the map;
   - module-level CrewAI calls are named "Crew" / "Crew (2)".

## Deviations from SPEC.md

None in the app (review only). Two notes about the test setup:

- The scan of the parent folder `test/corpus/projects` doesn't give each project's `expected.json`. Finding 4 is the reason: those files assume each project is opened on its own. To check that a difference came from the opened folder, I also scanned the projects one by one.
- The "Scanning" screen was captured on a read-only scan of `recall/src`, because the corpus scan finishes before a capture. Nothing was written there.
