# Iris

Iris is a desktop app that finds every prompt your code sends to an AI model. It shows them as a board of workflows, lets you edit a prompt in place in the real source file, and double-checks each one with Claude.

It was called Recall until v0.2.2, and Recaller Code until v0.2.1.

## What it does

- **Finds the prompts.** It scans a Python or JavaScript/TypeScript project without running it, and lists every call to an AI provider: OpenAI, Anthropic, Gemini, LangChain, LangGraph, CrewAI, LiteLLM, Pydantic AI, the Vercel AI SDK, the OpenAI Realtime API and others. It shows each prompt exactly as the program sends it.
- **Shows the workflows.** Each workflow is a lane on a swimlane board, and its steps line up in shared STEP 1, STEP 2… columns. Standalone prompts get their own lane, and prompts that only appear in tests go in an "In tests" group.
- **Keeps source templates visible.** Python prompt definitions are listed even when runtime settings or helper functions prevent an exact reading of a call. They are clearly labelled as source definitions, and can be edited with the same file checks. Runtime choices stay marked.
- **Edits in place.** Change a prompt's text, review the diff, and Save. The edit goes into the original source file, or into the text file the code loads it from. Before writing, Iris checks that the file hasn't changed and that the new code still says exactly what you typed.
- **Double-checks with Claude.** A second reader (Claude, with your own Anthropic API key) reads each file again and flags any place where it disagrees with the scanner.
- **Never guesses.** A prompt built at runtime, or text Iris can't read exactly, is marked with the reason. It is never filled in by a guess, and a call is never skipped silently.

## What it never does

- It never creates files in a project it scans: no prompt files, mapping files, reports or caches.
- It never runs your code, and never runs git commands that change anything.
- The only writes to your project are your own saved edits.

## Status

Version 0.3.0. It is built and tested on Windows (x64). The default Stone theme uses cream, burgundy and coloured workflow accents, with a new AI-prompt return-arrow logo. The sidebar switches between workflows, all prompts and source templates. Royal and Nord remain available. Settings and the Claude check's cache are stored in `%APPDATA%\Iris`.

## Run, test and build

Iris needs Node 22 or later. Run these commands in this folder:

```sh
npm install          # or: npm ci, for the exact versions in package-lock.json
npm start            # open the app
npm test             # unit tests, then the corpus check
npm run test:samples # only the five sample repos in test/corpus/samples
node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js   # UI checks in offscreen windows
npm run dist         # build the Windows installer: dist/Iris Setup <version>.exe
```

- No test opens a window on screen or calls a real API.
- Always start Electron through `node scripts/run-electron.js <app or script>`, as `npm start` does. Some terminals, including VS Code's, set `ELECTRON_RUN_AS_NODE=1`, which makes Electron start as plain Node. The script removes that variable.
- `npm run pack` builds an unpacked app in `dist/win-unpacked/`. `npm run icon` redraws `build/icon.png`.

## Command line

```sh
npm run scan -- <folder> [--json] [--verify] [--out <file>] [--cache-dir <dir>]
```

- With no options, it prints a summary of the folder's prompts.
- `--json` prints the whole inventory as JSON instead.
- `--out <file>` also writes the inventory JSON to a file. The file must be outside the scanned folder.
- `--verify` runs the Claude check too, and needs `ANTHROPIC_API_KEY`.
- `npm run scan -- --help` lists every option.

## Sample repos

```sh
npm run samples
```

This builds five small, made-up product repos in `Desktop\Iris samples` from `test/corpus/samples`: helpdesk-ai, recipe-studio, research-agents, sales-copilot and voice-concierge. Each one is its own git repo, so `git diff` shows what an edit changed, and `git checkout .` undoes it. Running the command again rebuilds them. It only replaces folders it made itself, which it marks with `.git/recall-sample`.

## Project layout

Prompt Observatory is a separate local Qwen worker that researches new prompt patterns,
challenges methods and saves synthetic test/evidence records for other agents. Current
accepted findings guide Iris's AI discovery. See [setup and architecture](docs/prompt-observatory.md).
Run `npm run research -- --help` for its queue, worker, audit and export commands.

```
src/core/       the scanner, editor and second reader (plain Node; used by the app, the CLI and the tests)
  python/  js/  the Python (tree-sitter) and JavaScript/TypeScript (TypeScript compiler) analysers
src/main/       Electron main process and preload
src/renderer/   the UI (swimlane board, prompt editor), its fonts, and fixtures for the UI tests
src/cli/        the command-line scanner
test/           unit tests (test/unit), the corpus and its answer keys (test/corpus), run-corpus.js
scripts/        run-electron.js, make-sample-repos.js, make-icon.js
build/          the app icon
design/         design prototypes and research (npm run designs opens the prototypes)
docs/           research.md, the first product research
notes/          engineering notes, one per piece of work
SPEC.md         the build contract
CLAUDE.md       rules for AI agents working in this repo
```

## Dependencies

Every version is pinned exactly in `package.json`.

| Package | Version | Why |
|---|---|---|
| `electron` (dev) | 44.4.5 | The desktop shell. |
| `electron-builder` (dev) | 26.15.3 | Builds the Windows installer. |
| `typescript` | 6.0.3 | Parses JavaScript and TypeScript. 7.x, the Go port, has no JavaScript compiler API. |
| `web-tree-sitter` | 0.27.1 | A WASM parser runtime for Python: no native modules and no Python install. |
| `tree-sitter-python` | 0.25.0 | Only its bundled `tree-sitter-python.wasm` is used. |
| `@anthropic-ai/sdk` | 0.135.0 | The second reader (Claude). |

The bundled fonts are in `src/renderer/fonts/`, each with its licence file.
