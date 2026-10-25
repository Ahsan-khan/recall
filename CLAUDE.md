# Rules for AI agents in this repo

Recall finds the prompts in a project's code, shows them as a swimlane board, and edits them in place. `SPEC.md` is the build contract; `notes/` holds one note per piece of work.

## First rule

- **Read every file in ai_memory/ (start with ai_memory/README.md) before planning or building.**

## Running things

- **Node may not be on PATH.** On this PC Node is a per-user install in `C:/Users/Ahsan/AppData/Local/Programs/nodejs`. In Git Bash, start with `export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"`.
- **Start Electron only through `node scripts/run-electron.js <app or script>`.** Some terminals (VS Code's among them) set `ELECTRON_RUN_AS_NODE=1`, which makes Electron start as plain Node. The script removes it.
- **Never show a window during tests.** UI checks use offscreen windows (`src/renderer/fixtures/ui.e2e.js`, `design/capture.js`). Don't run `npm start` or `npm run designs` unless the owner asks.
- **Tests never call real APIs.** Use the fake bridge (`src/renderer/fixtures/fake-rc.js`) and injected clients. Never read a real `ANTHROPIC_API_KEY` in a test.
- **Run `npm test` before handing work back.** If you touched the UI, run `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js` too.

## Product rules

- **Accuracy first.** A prompt is shown exactly as the program sends it, character for character. Never guess: anything that can't be read exactly is marked, with the reason. Never skip a call silently.
- **Never write into a scanned project,** except the user's own saved edits into existing files. No caches, reports or temp files there, and no git commands that change anything.
- **Data lives in `%APPDATA%\Recall` only.** Never touch other apps' data folders.
- User-facing text is short, plain sentences, and names the product "Recall".

## Code style

- Plain CommonJS JavaScript with `'use strict'`, no build step and no TypeScript sources. `src/core/` must not import Electron.
- Two-space indent, single quotes, semicolons. Type with JSDoc where it helps.
- Pin every dependency exactly; don't add one without a clear need.
- New behaviour comes with tests in `test/unit/` (or the corpus in `test/corpus/` for scanner cases, each with its answer key).
