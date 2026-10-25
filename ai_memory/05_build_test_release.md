# 05: Build, test and release

How to set up, run, test, build and install Recall. Everything here was checked against the repo on 2026-10-22 (version 0.2.1, commit `73cb2c5`). Times are US Eastern (EDT).

On this PC, Node is not on PATH. In Git Bash, start every command with:

```sh
export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"
cd /c/Users/Ahsan/Desktop/recall
```

See `06_environment_and_gotchas.md` for why, and for the other PC quirks.

## 1. Setup

1. Install Node 24 (this PC has v24.22.0 as a per-user install in `C:\Users\Ahsan\AppData\Local\Programs\nodejs`). Node 22 is the minimum: `npm test` uses `node --test` with globs.
2. In the repo, run `npm install` (or `npm ci` for the exact lockfile). `node_modules/` already exists on this PC, so a new session normally does not need this. Ask the owner before installing anything.
3. The first `require('electron')` downloads the Electron binary if `node_modules/electron/dist/` is missing. Electron 44 has no install script.

### Dependencies (all pinned exactly)

| Package | Version | Why this one |
|---|---|---|
| `electron` (dev) | 44.4.5 | The app shell. Bundles Node 24.21.0 and Chrome 152. |
| `electron-builder` (dev) | 26.15.3 | Builds the installer. Same version as the Recaller app. |
| `typescript` | 6.0.3 | The JS/TS parser (compiler API). **Not 7.x**: TypeScript 7 is the Go port and has no JavaScript API. |
| `web-tree-sitter` | 0.27.1 | The Python parser runtime (WebAssembly, no native code). |
| `tree-sitter-python` | 0.25.0 | Used only for its bundled `tree-sitter-python.wasm`. Its native addon is never loaded. |
| `@anthropic-ai/sdk` | 0.135.0 | The second reader (Claude, `claude-opus-5-5`). |

Notes:

- The original install used `--ignore-scripts`. The only install script is `tree-sitter-python`'s `node-gyp-build`, which test-loads a native addon Recall never uses. A plain `npm install` runs it; it finds a bundled prebuild, so no compiler is needed.
- Both parsers report UTF-16 positions. The full parser findings are in `notes/setup.md`.
- Rule from `CLAUDE.md`: pin every dependency exactly, and do not add one without a clear need.

## 2. npm scripts

From `package.json`:

| Script | Command | What it does |
|---|---|---|
| `npm start` | `node scripts/run-electron.js .` | Opens the app. It shows a window, so run it only when the owner asks. |
| `npm test` | `node --test "test/unit/**/*.test.js" "src/main/tests/*.test.js" "src/renderer/fixtures/*.test.js" && node test/run-corpus.js` | Unit, main-process and renderer tests, then the whole corpus (including adversarial cases and the samples). |
| `npm run test:samples` | `node test/run-corpus.js --samples` | Only the five sample repos in `test/corpus/samples/`. Add a name to filter, for example `npm run test:samples -- helpdesk-ai`. |
| `npm run scan -- <folder>` | `node src/cli/scan.js` | The CLI. Options: `--json`, `--verify` (needs `ANTHROPIC_API_KEY`), `--out <file>` (must be outside the scanned folder), `--cache-dir <dir>`, `--help`. It never writes into the scanned folder. |
| `npm run icon` | `node scripts/run-electron.js scripts/make-icon.js` | Redraws `build/icon.png` in a hidden window. |
| `npm run pack` | `electron-builder --win --dir --x64` | Builds only the unpacked app, `dist/win-unpacked/`. |
| `npm run dist` | `electron-builder --win nsis --x64` | Builds the installer, `dist/Recall Setup <version>.exe`. |
| `npm run samples` | `node scripts/make-sample-repos.js` | Rebuilds the five sample git repos in `C:\Users\Ahsan\Desktop\Recall samples\`. |
| `npm run designs` | `node scripts/run-electron.js design/viewer.js` | Opens the old design prototypes in a viewer window. Shows a window: only when the owner asks. |

The corpus runner also takes filters: `node test/run-corpus.js adversarial/js` runs one folder.

## 3. Test suites

Current counts (rerun on 2026-10-22 at about 02:10 EDT: `npm test` exit 0 in about 23 s for the unit part, and `ui.e2e.js` 24 passed, 0 failed):

| Suite | Where | How to run | Count |
|---|---|---|---|
| Unit tests (core, CLI, main) | `test/unit/*.test.js` (37 files) | part of `npm test` | together with the two rows below: **1016 tests, 1012 pass, 0 fail, 4 skipped** |
| Main-process tests | `src/main/tests/save-checks.test.js` | part of `npm test` | (included above) |
| Renderer tests | `src/renderer/fixtures/renderer.test.js`, `map.test.js` | part of `npm test` | (included above) |
| Corpus | `test/corpus/python/` (70), `test/corpus/js/` (70), `test/corpus/projects/` (11) | `node test/run-corpus.js` (end of `npm test`) | all **229 of 229** corpus cases pass, counting the two rows below |
| Adversarial corpus | `test/corpus/adversarial/python/` (41: 33 files + 8 projects), `test/corpus/adversarial/js/` (32: 26 files + 6 projects) | same runner | (included above) |
| Samples | `test/corpus/samples/` (5 repos) | same runner, or `npm run test:samples` | (included above) |
| UI end-to-end | `src/renderer/fixtures/ui.e2e.js` | `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js` | **24 offscreen checks**. Not part of `npm test`. |

Rules:

- No test shows a window, and no test calls a real API. UI tests use offscreen windows and the fake bridge `src/renderer/fixtures/fake-rc.js`. Claude is faked with an injected `fetch` that returns SSE (recipe in `notes/setup.md`, "Anthropic SDK").
- Run `npm test` before handing work back. If you touched the UI, run the e2e too.
- Run long suites in the background and grep the output for `fail` and the totals.
- `test/unit/flows.test.js` scans each sample and checks its workflows against the answer key. It pins the two known misses (see section 5).

## 4. The corpus answer-key format

Full rules: `notes/corpus.md`. In short:

1. A single-file case is `<case>.<ext>` plus `<case>.expected.json`. A project case is a folder with `expected.json` at its root.
2. Every case file starts with a header comment: `Case:` (or `Project:`), `Tests:`, and `Expected:` (why the answer is right).
3. `expected.json` looks like this:

   ```json
   { "calls": [ { "line": 12, "api": "anthropic.messages.create", "status": "complete", "render": "<renderPrompt output>" } ],
     "issues": [ { "line": 6, "kind": "unsupported" } ] }
   ```

4. In projects, every call and issue also has `"file"`, relative to the project root, with forward slashes.
5. The call list is complete. An extra call from the scanner is a false prompt, and a missing one is a missed prompt. Both fail.
6. `line` is the 1-based line of the call's first token (`client` in `await client.messages.create(`, `new` in `new Agent({`).
7. `render` is SPEC 2's `renderPrompt`: each part is `[role|slot]`, a newline and its segments; parts are joined with `\n---\n`. Text is the runtime value, a placeholder is `{{expr}}`, and a dynamic piece is `⟦reason: expr⟧`. The reason is always `*` (any reason passes).
8. `status` is `complete`, `partial` or `unresolved`.
9. Keys are written by hand from `SPEC.md`, without reading the analyzers. Keep it that way: the corpus is the independent check.
10. Files with exact line endings (CRLF, LF, lone CR) and BOMs are part of the corpus. That is why `.gitattributes` has `* -text`.

New scanner behaviour comes with a corpus case and its answer key.

## 5. Sample repos

Five realistic, made-up product repos that send prompts to AI models. Their sources and answer keys are in `test/corpus/samples/<name>/`. Details: `notes/samples.md`.

| Sample | Stack | Calls | Workflows | Standalone |
|---|---|---|---|---|
| `helpdesk-ai` | Python, FastAPI; OpenAI, Claude, LangChain | 16 | 3 | 2 |
| `recipe-studio` | TypeScript, Next.js; Vercel AI SDK | 7 | 2 | 2 |
| `research-agents` | Python; LangGraph, LiteLLM, Gemini, CrewAI, Pydantic AI, LlamaIndex | 23 | 3 | 2 |
| `sales-copilot` | TypeScript monorepo; Claude, OpenAI, Gemini | 16 | 2 | 4 |
| `voice-concierge` | CommonJS; OpenAI Realtime, Responses, audio, LangChain | 16 | 2 | 3 |

- **Answer key:** each sample's `expected.json` has the corpus project format plus `product`, `flows` (name, description, entry, ordered steps) and `standalone`. Every step points at a listed call by file and line.
- **Workflow detection:** 10 of the 12 hand-made workflows are detected exactly. The two misses are honest and pinned in `test/unit/flows.test.js`: recipe-studio's "Meal planner chat" (the order is set by an AI tool call) and voice-concierge's "Live call" (set by Realtime events and timers).
- **`npm run samples`** rebuilds `C:\Users\Ahsan\Desktop\Recall samples\<name>\`:
  1. one git repo per sample, without `expected.json`, plus `README.txt`;
  2. identity "Recall samples" <samples@example.invalid>, `core.autocrlf false`;
  3. three commits with fixed dates, so the hashes are the same every run;
  4. it replaces only folders that contain `.git/recall-sample`.
- In a sample repo, `git diff` shows what a Recall edit changed, and `git checkout .` undoes it.
- An older copy, `C:\Users\Ahsan\Desktop\Recaller Code samples\`, still exists. The owner chose to keep it for now. Don't delete it without asking.

## 6. Building the installer

1. Run `npm test` first.
2. Bump `version` in `package.json` if this is a new release.
3. Run `npm run dist`. Output: `dist/Recall Setup <version>.exe` (about 15 MB of payload in `recall-<version>-x64.nsis.7z`), plus `dist/win-unpacked/`.

electron-builder settings (the `build` block of `package.json`):

| Setting | Value | Why |
|---|---|---|
| `appId` | `com.akhan.recall` | |
| `productName` | `Recall` | |
| `asar` | `false` | The scan runs in a worker thread that reads the tree-sitter `.wasm` files from disk. |
| `npmRebuild` | `false` | Otherwise it tries to compile `tree-sitter-python`'s native addon, which is never used. |
| `files` | `src/**/*`, `build/icon.png`, `package.json`, minus `src/renderer/fixtures/**`, `src/main/tests/**`, `**/*.map`, tree-sitter-python's C sources (`src`, `bindings`, `prebuilds`, `queries`, `binding.gyp`, `grammar.js`) and `web-tree-sitter/debug` | Keeps tests, fixtures and native sources out of the app. |
| `win.target` | `nsis` | |
| `nsis` | one-click, per-user, desktop and Start menu shortcuts named "Recall", `deleteAppDataOnUninstall: false` | User data survives an uninstall. |

**Flaky build workaround.** electron-builder 26.15.3 sometimes fails partway on this PC, and once it even tried to use Wine. Then:

1. delete `dist/win-unpacked*`;
2. run `npm run dist` again.

**Packaged entry point.** `src/main/main.js` must decide whether to start with `require.main === module`, never `!module.parent`. A packaged app loads its entry with a parent module, so `!module.parent` gave an installed app with no window (the 0.1.0 bug).

## 7. Installing on this PC

- The installer installs to `%LOCALAPPDATA%\Programs\recall\`. Data lives in `%APPDATA%\Recall` (settings and the Claude check's cache).
- The installer is unsigned. **Avast blocks newly built installers that a script starts** ("Access is denied"), and SmartScreen may warn.

Methods, in order of preference:

1. **The owner runs the installer.** Ask them to double-click `C:\Users\Ahsan\Desktop\recall\dist\Recall Setup <version>.exe` and allow it in Avast/SmartScreen (or add an exception for `dist\`). This is the clean way.
2. **In-place update (used once, 2026-10-22 00:06, with the owner's OK: "Update in place (Recommended)").** When an older build of the same app is already installed and the scripted installer is blocked:
   1. make sure the app is closed;
   2. build `dist/win-unpacked/` (`npm run pack` or `npm run dist`);
   3. copy everything in `dist/win-unpacked/` over the installed folder.
   This was done for the old "Recaller Code" 0.2.1 in `%LOCALAPPDATA%\Programs\recaller-code` (its 0.2.0 files were backed up to `%LOCALAPPDATA%\recaller-code-backups\app-0.2.0`; Windows' Apps list still says 0.2.0). Ask the owner first every time.
3. **Manual install** (when nothing is installed yet and the installer is blocked): copy `dist/win-unpacked/` to `%LOCALAPPDATA%\Programs\recall\` and point shortcuts at `Recall.exe` there. There is no uninstaller and no Apps-list entry then. Ask the owner first. **This is how Recall 0.2.1 was installed on 2026-10-22 at about 02:04.**

Check what is installed (read-only):

```sh
ls "$LOCALAPPDATA/Programs/recall" "$LOCALAPPDATA/Programs/recaller-code"
grep '"version"' "$LOCALAPPDATA/Programs/recall/resources/app/package.json"
```

(`asar` is off, so `resources/app/package.json` is a plain file.)

**State on 2026-10-22, about 02:10 EDT (checked on disk):**
- `%LOCALAPPDATA%\Programs\recall\` holds Recall 0.2.1 (`resources/app/package.json` says 0.2.1), copied in at about 02:04. There is no `Uninstall Recall.exe` and no Apps-list entry, so it was the manual method (3), not the installer.
- `Recall.lnk` shortcuts exist on the Desktop and in the Start menu, pointing at `%LOCALAPPDATA%\Programs\recall\Recall.exe`. `%APPDATA%\Recall` exists, so it has run.
- `dist\` now holds only `win-unpacked\` and `builder-debug.yml` (both 02:04). A writer of these notes saw an installer `Recall Setup 0.2.1.exe` there at about 02:01; it is gone now. Run `npm run dist` to make a new one.
- **Why there is no installer (2026-10-22): `npm run dist` currently FAILS on this PC**, with `⨯ spawn UNKNOWN failedTask=build`. `DEBUG=electron-builder` showed the failing step:
  - electron-builder runs the freshly built `dist\Recall Setup 0.2.1.exe` to generate the uninstaller (`executing file=...\Recall Setup 0.2.1.exe`), and Avast blocks that new unsigned exe from starting. It's the same block that earlier gave "Access is denied" when a script launched an installer.
  - signtool, 7za and makensis all run fine; only executing the new setup exe fails.
  - The "Recaller Code" installers built from the old folder on 2026-10-21 got past this step, so Avast's verdict changed, or it treats the new name or path differently.
- **The fix:** either add an Avast exception for `C:\Users\Ahsan\Desktop\recall\dist\` (Avast > Menu > Settings > General > Exceptions; ask the owner, since it is their antivirus), or sign the installer. Until then, use `npx electron-builder --win --dir --x64` + method 3. The exact install commands used:
  1. robocopy `dist\win-unpacked` to `%LOCALAPPDATA%\Programs\recall` with /MIR;
  2. make `Recall.lnk` on the Desktop and in the Start menu (`[Environment]::GetFolderPath('Programs')`) with PowerShell's `WScript.Shell` `CreateShortcut`, with TargetPath `Recall.exe`, WorkingDirectory set to the install folder, and IconLocation `Recall.exe,0`.

  Launching `Recall.exe` itself was not blocked.
- The old "Recaller Code" 0.2.1 is still installed in `%LOCALAPPDATA%\Programs\recaller-code` (data in `%APPDATA%\Recaller Code`).
- Ask the owner whether Recall opens fine, whether they want a proper install (they run `npm run dist`'s installer themselves, which adds an uninstaller), and whether to uninstall Recaller Code.

## 8. Releasing

- There are no GitHub Releases yet. The repo is the private https://github.com/Ahsan-khan/recall, branch `main`.
- Never commit or push unless the owner asks. If they ask, see the Avast git workaround in `06_environment_and_gotchas.md`.
- `gh` is not installed.

## 9. Versions so far

| Version | Date | What |
|---|---|---|
| 0.1.0 | built 2026-10-16 to 10-17, installed 2026-10-21 | First build, as "Recaller Code": scanner (Python, JS/TS), list UI, in-place edits with a diff, Claude as the second reader. The installed app didn't open (the `!module.parent` bug, fixed). |
| 0.2.0 | 2026-10-21 | The approved d5-map design built into the app: the workflow map, Royal (default) and Nord themes, and workflow detection in the core (`src/core/flows.js`). |
| 0.2.1 | built 2026-10-21, copied over Recaller Code 2026-10-22 00:06 | Workflows shown as a swimlane board (the owner's choice). On 2026-10-22 renamed to **Recall**, made standalone, pushed as the first commit `73cb2c5`, and copied into `%LOCALAPPDATA%\Programs\recall` at about 02:04. |
