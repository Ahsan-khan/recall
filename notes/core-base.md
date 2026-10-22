# core-base notes

Task: core-base (2026-10-16, resumed 2026-10-17 after the owner's pause). Owner of `src/core/model.js`, `src/core/files.js`, `src/core/catalog.js`, `src/core/index.js`, `src/cli/scan.js`, `test/run-corpus.js` and `test/unit/{model,files,catalog}.test.js`.

## What the resumed run changed (2026-10-17)

- **Python coding declarations now follow CPython exactly** (see "Listing and reading"). The old rule read line 2 even after a code line, accepted `utf8` with a BOM (CPython refuses to run that file) and treated every non-UTF-16/32 encoding as ASCII-safe (`utf-7` and `unicode_escape` are not).
- **git is started by absolute path, never from the project.** On Windows a bare `git` is looked up in the current folder before PATH, so a `git.exe` planted in a project could have run when the CLI was started from inside it. git's working folder is now its own folder.
- **The walk reads OneDrive-style files.** Windows lists every reparse point as a link; lstat decides, so only real links and junctions are skipped.
- **`isInside` treats `..cache/x` as inside the root.** It used to refuse any name starting with two dots.
- **`files[].ai` is broader:** any strong or SPEC-level prefilter signal, not only strong ones, so the second reader also reads files that build a prompt for a client passed in from elsewhere (see "`files[].ai`").
- **index.js** completes `api` fields from the catalog the scan used (a test catalog), not always the module's.
- **CLI:** an `--out` that cannot be written gives a plain message and exit code 1, instead of an unhandled rejection.
- **Catalog:** Managed Agents `system.message` and `user.define_outcome` events; OpenAI `live.create` and (JS) `live.sessions.accept`; stored-prompt slots on Realtime sessions, `calls.accept` and `response.create`; `response.create` input items; the legacy completions `suffix`. All checked in the SDK sources (below).
- **Tests:** the corpus runner had none; it now has its own block in `files.test.js`. 334 tests in my three files: 333 pass, 1 skipped (a symbolic link needs admin rights).

## What each file does

- **`model.js`**
  - The SPEC 2 typedefs, verbatim.
  - The SPEC 2 functions: `renderPrompt`, `humanizeName`, `labelForExpr`, `utf16ToUtf8Offset`, `utf8ToUtf16Offset`, `makeCallId`, `sha256`.
  - Extras:
    - `createOffsetMap(text, { bom })`, with `byteOffset(i)`, `index(b)`, `position(i)` and `span(start, end)`. It turns parser UTF-16 indexes into SourceRef bytes and positions. The JS analyzer already uses it.
    - `promptStatus`, `renderSegment`, `lineColumnAt`, `codePointCount`, and the constant lists (`ISSUE_KINDS`, `SEGMENT_TYPES`...).
- **`files.js`**
  - Listing (git found by `findGitProgram`, or a walk), the skip rules, and exact reading, with the PEP 263 rules (`pythonEncodingProblem`).
  - `openProject()` builds the SPEC 4.4 `project` object.
  - The prefilter: `buildPrefilter(catalog)` (`isCandidate`, `isAiFile`, `isStrong`, `reasons`) and `isAiCandidate(text, language)`.
- **`catalog.js`**
  - 91 Python and 85 JS entries.
  - Tables: `http` (HTTP clients), `httpPaths` and `httpPathsWeak`, `unsupported` (frameworks), `configFiles` (CrewAI YAML), `remoteSources` (prompt registries), `blockTypes`, `roleAliases`, `genericPackages`, `promptKeywords` and `shapes`.
  - Helpers: `entriesFor`, `matchersOf`, `specificity`, `importMatches` and `cloneCatalog`. They are non-enumerable, so the data stays plain JSON.
  - The file header documents every field and the matching precedence.
- **`index.js`**
  - `scanProject`, `computeStats`, `mergeVerification`, plus internals that are exported for tests.
  - `applyEdits` and `verifyInventory` are lazy getters: each is `undefined` while its module is missing.
- **`cli/scan.js`**
  - `node src/cli/scan.js <dir> [--json] [--verify] [--out <file>] [--cache-dir <dir>]`.
  - Exit codes: 0 done, 1 the scan failed or `--out` couldn't be written, 2 a usage problem or a refused `--out`, 130 Ctrl+C.
- **`test/run-corpus.js`**
  - `node test/run-corpus.js [filter...]`. Its header describes the expected.json format.

## Decisions

### Offsets, lines, columns (model.js)

- **Columns count Unicode code points:** an emoji is 1 column, a tab is 1. Lines break at LF, CRLF and a lone CR. `endColumn` is the column just after the last character.
- **Bad offsets throw a `RangeError`** instead of guessing. That covers an index that splits a surrogate pair, a byte offset inside a multi-byte character, and offsets 1–2 inside a BOM (byte 0 of a BOM file maps to index 0).
- **Speed:** the converters are O(1) on ASCII text. Otherwise they use a checkpoint table every 64 code units, cached for the last 8 texts, so there is no O(n²).

### `promptStatus` (and index.js recomputes it for every call)

- `complete`: no dynamic segment. A prompt made only of placeholders counts as complete.
- `unresolved`: no segments at all, or no text segment with any characters while something is dynamic.
- `partial`: anything else.

The analyzers' own status is replaced, so every language reports status the same way.

### Ids and names

- **Ids:** the ordinal counts from 0 in sorted order (file, line, column, end line, API, via chain, render, qualname), per file + enclosing qualname + api id.
- **Names:**
  - the analyzer's `name` if it gave one;
  - otherwise the humanized enclosing function, method or class;
  - otherwise, at module level, the file stem. For `index`, `main`, `__init__`, `__main__`, `mod` and `app` files it is the folder name instead.
  - A name repeated in one file gets " (2)", " (3)".

### `sharedBy`

The key is file + `start` + `end` + `literal.contentStart` + `literal.contentEnd`. Each f-string chunk is its own key. The list is sorted, holds the other calls only, and is left out when empty.

### `files[].ai`

`ai` is true when any of these holds:

- the prefilter saw a **strong or weak** signal (`isAiFile`):
  - strong: an AI package import, an AI API host or an AI API path;
  - weak: what SPEC 4.3 lists (catalog method-chain tails, distinctive function and class names such as `generateText` or `ChatPromptTemplate`, event types such as `session.update`, the prompt keywords), plus chat-message roles (`role: "system"`) and LangChain message tuples;
  - *not* the generic tier alone: an import of a `genericPackages` module (`agents`, `boto3`) or an app-route path (`api/chat`). Those files are still candidates, so the analyzers read them.
- it holds a call site;
- a wrapper chain passes through it;
- the analyzer reported `possible-call` or `unresolved-call` there.

verify.js reads exactly the `ai` files, plus the files that have calls.

**Changed on 2026-10-17.** `ai` used to need a *strong* signal. jennie showed why that was too narrow: `src/main/conversation.js` and `src/main/notes.js` build the instructions and role/content messages and send them through a client passed in (`openai.respond(params)`). They have no import and no call site the parser connects, so the second reader never read them, and a prompt the parser can't follow went unchecked. Now they're `ai` and Claude reads them. On jennie that's 21 AI files instead of 15: these two, and four test files with prompt-shaped mocks. Cost: one more request per such file, cached while it doesn't change.

### Merging analyzer output safely

- **Only SPEC fields are kept.** Sources and segments are copied as plain data (no parser nodes, functions or class instances), so the inventory always survives JSON and the worker boundary. Extra *plain* fields inside `literal` (for edit.js) are kept.
- **Text without `literal` info is never editable,** whatever the analyzer said.
- **An unknown segment becomes a dynamic piece:** "the scanner could not describe this piece".
- **A call without a file, line or API** becomes a `read-error` issue.
- **Exact duplicate calls are dropped:** same place, API, via and render.
- **An `unresolved-call` issue is added for any call with no prompt part,** unless the analyzer already reported one on that line. Nothing appears without a reason.
- **Analyzers are loaded lazily, at scan time.**
  - A missing analyzer gives one `unsupported` issue per AI-candidate file of its languages: "The Python reader is not installed…".
  - An analyzer that throws gives `read-error` issues for those files.
  - An abort is passed through, never turned into issues.
- **Analyzers get a fresh copy of the catalog** (`cloneCatalog()`, helpers included), so they can't change each other's data.

### Listing and reading (files.js)

- **git:** `git --no-optional-locks -c core.fsmonitor=false -c core.untrackedCache=false -c core.quotePath=false -C root ls-files -co --exclude-standard -z`, with `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and similar removed from the environment.
  - `core.fsmonitor=false` matters: a project's `.git/config` can name an fsmonitor command, which git would *run*.
  - **The program is found by `findGitProgram`:** the first `git.exe` (`git` elsewhere) in an *absolute* PATH folder that is not inside the scanned folder, started by its full path with its own folder as the working folder. Windows looks in the current folder before PATH for a bare name, so plain `git` run from inside a project could start a planted `git.exe` (and a working folder inside the project could load a planted DLL). No git found → the walk.
  - A second read-only `git ls-files -s -z` finds submodules (mode 160000). Submodules and untracked nested repositories (`dir/` entries) are listed by their own git, or walked.
  - The always-skip folders apply to git's output too.
  - If git fails or lists nothing (for example, a folder that is ignored entirely), the folder is walked.
- **Links:** the walk follows no symbolic links or junctions. Every read checks that the file's *real* path is inside the root's real path, so a junction inside the project that leads outside can't be read (or later edited). This is tested with a junction, which needs no admin rights.
  - Windows lists *every* reparse point as a link in a directory listing (OneDrive placeholders, deduplicated files). For those entries the walk asks lstat, which reports only real symbolic links and junctions as links; anything else is read as a file or folder. Tested with a fake file system, since a test can't make a OneDrive file.
- **Text:** read with `TextDecoder('utf-8', { fatal: true })`, BOM removed and flagged. Invalid UTF-8 becomes a `read-error`.
- **Python coding declarations (PEP 263), exactly as CPython 3.12 reads them.** Each rule was checked by compiling the same bytes with CPython 3.12.15 (the uv-managed one on this PC, run with `-I -B` from my scratchpad), and a differential run of 286 inputs found no case where we accept a file whose text Python would read differently.
  - The declaration counts on line 1, or on line 2 only when line 1 is blank or a comment. The comment must be alone on its line, `coding` is case-sensitive, the first `coding[:=]name` wins. A lone CR ends a line; U+2028 doesn't.
  - Names are normalised like CPython's `get_normal_name` (first 12 characters, lower case, `_` as `-`).
  - With a BOM, only a name that normalises to `utf-8` is accepted. Anything else (even `utf8`) makes CPython refuse to run the file, so it's a `read-error` that says so.
  - Without a BOM: every UTF-8 name Python knows is fine (`utf8`, `u8`, `cp65001`, `utf_8_sig`...).
  - Any other encoding is fine only on a pure-ASCII file, and only if it keeps ASCII as it is. That list (`PY_ASCII_CODECS`, module → aliases) was generated from CPython 3.12.15's codec registry: every byte 0–127 decodes to itself and the codec keeps no state. Left out on purpose: `utf-7`, `hz`, `iso2022_*`, `unicode_escape`, `raw_unicode_escape` (they change some ASCII sequences), `idna`, `punycode`, `charmap`, `undefined`, `mbcs`/`oem` (they depend on the machine), the EBCDIC pages, `cp864`, `shift_jis_2004` and `shift_jisx0213`.
  - Everything else, including names Python doesn't know (it refuses to run those files), is a `read-error`.
- **Line ending:** the more common of CRLF and LF, the first one seen on a tie, LF when there is no line break.
- **`project.read(rel)`:**
  - It serves scanned files from memory.
  - Any other file inside the root (prompt `.md` files, YAML) is read from disk once, synchronously, and cached.
  - It refuses paths outside the root, folders, missing files, files over 2 MB and non-UTF-8 text, with a `ReadError` and a `code`.
  - Its result also has `path` and `size`.
- **`project.grep`:** a string is a regex source; an invalid one is searched as plain text. A global RegExp is cloned, so `lastIndex` never leaks between files.
- **Extras:** `project.exists(rel)`, and `openProject()` also returns `allPaths`, `skipped` and `readErrors`.

### The prefilter (SPEC 4.3)

Patterns are built from the catalog and the tables.

- **Strong signals:**
  - imports of catalog and unsupported-framework packages, including Python `from google import genai`, multi-line `from x import (...)`, `import a, b`, JS `from`, `require()`, `import()` and side-effect imports;
  - API hosts;
  - API paths (`v1/messages`, `chat/completions`, `:generateContent`...).
- **Weak signals** (with strong ones, they make `files[].ai`):
  - the last two tokens of every method chain (across newlines, `?.`, `!.` and `\` continuations);
  - distinctive callee and class names;
  - event-type strings;
  - prompt keywords (`system_prompt=`, `instructions:`...);
  - `role: "system"`-style message objects and LangChain tuples.
- **Generic signals** (a candidate only, not `ai` on their own):
  - `api/chat` and `api/generate`, which apps use for their own routes;
  - imports of `genericPackages`.
- **A bug I fixed:** joining many patterns into one alternation breaks backreferences (a `\1` points into another pattern and matches empty). The patterns use none. A regression test checks that `from 'openai-helpers'` is not an `openai` import.

### The catalog

- **Variants live in `alsoMatch`, as matcher objects** (`{ methodChain }`, `{ callee }`, `{ construct }`). The Python analyzer also accepts arrays and strings.
- **Precedence:** the matcher with more tokens wins, then the entry whose package is imported, then catalog order. The Python analyzer scores `10 + chain length`, which agrees. Tests check the cases that matter:
  - `beta.threads.messages.create` is OpenAI's, not Anthropic's `messages.create`;
  - `chat.completions.create` is never legacy `completions.create`;
  - `.invoke` only matches on a chat model built in the code.
- **Slot paths:**
  - A path is dotted, and may start with a position (`'0.messages'`).
  - `[*]` steps into every item of a list (`requests[*].params.messages`, `questions[*].instructions`).
  - In JS, named slots read the options object at `objectArg` (default 0; it may sit on one matcher, as on `assistants.update(id, {...})`). Every non-zero `objectArg` was checked against openai-node's `api.md`.
- **Shapes:** the SPEC's four, plus:
  - `text-or-messages`: a string or messages (Responses `input`, LangChain `.invoke`, AI SDK `prompt`);
  - `text-or-list`: a string or a list of strings, one part each (Pydantic AI `system_prompt`, Mastra `instructions`, Claude Agent SDK `systemPrompt`, legacy `prompt` lists).
- **Fields that follow the analyzers:**
  - `textRole` is `'user'` (that's what both analyzers do);
  - `templateVars` is `'braces'`, `'mustache'` or `'jinja2'` (the Python analyzer marks jinja2 dynamic);
  - single-message slots name a concrete fallback role next to `roleArg`.
- **Ids:** where the SPEC doesn't fix an id, I used the names the corpus authors had already converged on, so analyzers that emit `entry.id` match the corpus:
  - `openai.http`, `anthropic.http`, `google.http`;
  - `google.genai.*` and `google.generativeai.*`;
  - `openai.agents.*`;
  - `pydantic_ai.*`;
  - `llamaindex.system_prompt` (JS `llamaindex.systemPrompt`);
  - `vercel.generateText` (with `streamText`), `vercel.generateObject` (with `streamObject`), `vercel.Agent`;
  - `openai.realtime.session.update`, `openai.realtime.response.create`, `openai.realtime.conversation.item.create`: one entry each, matching both the event object and the Python connection helper;
  - assistants `update` is a variant of `openai.beta.assistants.create`.

  All 204 expected calls in the corpus now name an id of their language. `run-corpus` says so when an expectation names an id the catalog doesn't have.
- **Verified against the real SDKs (Oct 2026):**
  - from source: openai-python and openai-node `api.md`, `helpers.md` and param types; google python-genai and js-genai READMEs; the Interactions API doc; the OpenAI Agents SDK source; LlamaIndex.TS source; the Anthropic SDK (`node_modules` and the claude-api skill);
  - from docs: LangChain v1 agents, LangGraph `createReactAgent`, LlamaIndex prompts and agents, CrewAI agents and tasks, Pydantic AI agents, AI SDK `generateText` and `ToolLoopAgent`, Mastra `Agent`, Google ADK, the Claude Agent SDK (Python README, TS reference), and the Ollama, Mistral and Cohere READMEs.
  - Each entry's `docs` field says where.
  - **Re-checked on 2026-10-17:**
    - openai-python `api.md` and its section files (`resources/live/api.md`, `resources/realtime/api.md`) and the param types: `decisions.create` (`questions[*].instructions`, `input`), `beta.agents.*`, `live.create(session={model, instructions, input})`, `live.sessions.accept(session_id, session={...})` (`fork` carries no prompt), `realtime.calls.accept` (top-level `instructions`, `model`, `prompt`), `client_secrets.create(session={instructions, prompt, model})`, Realtime `response.create` params (`instructions`, `prompt`, `input`), legacy `completions.create` (`prompt`, `suffix`).
    - openai-node `resources/live/api.md`: `live.create({...})` and `live.sessions.accept(sessionID, {...})`.
    - `@anthropic-ai/sdk` 0.135.0 in `node_modules`: `beta.agents.create` (`system`), and the events a client sends (`BetaManagedAgentsEventParams`): `user.message` (content), `system.message` (system content blocks) and `user.define_outcome` (`description`, `rubric` as text `content` or an uploaded `file_id`).
    - The AI SDK `generateText` reference now lists `instructions` (not `system`) for the system text; both stay in the slots for older versions.
- **Coverage beyond SPEC 3** (all generic, through the same slot rules):
  - OpenAI: images, videos, audio translations, threads, runs, conversations, decisions, beta agents, realtime client secrets, calls and live sessions (`live.create`, `live.sessions.accept`); stored prompts (`prompt`, `session.prompt`, `response.prompt`: marked dynamic, "a prompt saved in the OpenAI dashboard"); Realtime `response.input` items; the completions `suffix`; the Agents SDK `Runner.run*` (the input text), `SandboxAgent` and `RealtimeAgent`.
  - Anthropic: `tool_runner`/`toolRunner`, `with_raw_response`, message batches (`requests[*].params`), Managed Agents `beta.agents.create`/`update` (`system`), and the session events `user.message`, `system.message` and `user.define_outcome` (a rubric in an uploaded file is dynamic).
  - The Claude Agent SDK.
  - Gemini: caches, live, the Interactions API, images and videos.
  - Google ADK.
  - LiteLLM: `responses` and `text_completion`.
  - Instructor.
  - Ollama, Mistral, Cohere and Bedrock Converse.
  - OpenAI-compatible hosts (Groq, OpenRouter, DeepSeek, Together, xAI, Mistral, Azure...) and Ollama's REST API.
- **Frameworks recognised but not read** (DSPy, Haystack, AutoGen, Semantic Kernel, Microsoft Agent Framework, Agno, smolagents, Mirascope, BAML, Guidance, Outlines, Marvin; Genkit, Ax, ModelFusion in JS) are in the `unsupported` table, not flagged on entries. index.js reports one `unsupported` issue per importing file, at the import line. It skips a file when the analyzer already reported an `unsupported` issue that names the framework.

### CLI

- **Default output:** a header, then one block per call (`[n] status[ · verification]  file:line  api.id  name`, `via ...` when wrapped, the render indented 4 spaces), then the issues.
- **Exit codes:** 0 done; 1 the scan failed, or `--out` could not be written (a plain message, nothing printed to stdout); 2 a usage problem or an `--out` inside the folder; 130 Ctrl+C.
- **Control characters** in prompt text are shown as Unicode control pictures (␍ for CR, ␀...), so a terminal can't hide them. `--json` keeps the exact text.
- **`--out`** is refused (exit 2) when the path is inside the scanned folder, links followed, and nothing is written. Missing folders outside the project are created.
- **`--verify`:**
  - it reads `ANTHROPIC_API_KEY`;
  - its cache is `<appData>/Recall/verify-cache`, the same folder main.js uses, so the CLI and the app share it;
  - `--cache-dir` overrides the cache folder;
  - without a key it says so and leaves the prompts unchecked;
  - a cache folder inside the project is never used.

### The corpus runner

- **Cases:** `<case>.<ext>` + `<case>.expected.json` (also `<case>.<ext>.expected.json`, for two sources with one stem), and any folder with `expected.json` at its root. Sources without an expectation are listed as notes; they don't fail.
- **Strict in both directions:**
  - every expected call must be found, and every actual call expected;
  - issues are matched one to one by line + kind (+ file);
  - a missing `"issues"` means none are expected.
- **Optional checks:** `file`, `column`, `name`, `model`, `kind` (api.kind) and `via`. `render` may be an array of lines.
- **Determinism:** each case is scanned twice in its temp folder, and the two inventories must be equal apart from `scannedAt`, `durationMs` and `root` (SPEC 4.6).
- **Diffs:** a line diff (LCS) with control characters, tabs and trailing spaces made visible, plus the first differing character as JSON. `⟦*: expr⟧` matches any reason, and is masked out of the diff.
- **Tests** (in `files.test.js`): the wildcard (any reason, same expression only, regex characters literal), case discovery (both expectation spellings, project folders at any depth, a missing or ambiguous source, orphans), zero cases (an empty or missing corpus folder), a failing run (exit 1, readable problems, the count line, the corpus never written), one-to-one call and issue pairing, and the visible line diff.

## Deviations from SPEC.md, and why

1. **Minified detection is for JS and TS only.** Python is never minified, and a short `prompts.py` with long one-line prompts would pass the "average line over 500" rule and be skipped.
2. **Skipped files that look AI-related are listed as `unsupported` issues.** That covers files over 2 MB and minified or `*.min.js` files. To decide, they are read once: up to 64 MB, prefilter only, never analyzed. Above 64 MB a file is reported without being read. SPEC says skip; the hard rule says never skip an AI call silently.
3. **git listing falls back to a walk when git lists nothing,** for a folder ignored by its parent repository. Submodules and nested repositories are listed too.
4. **index.js recomputes `prompt.status`** from the segments with `model.promptStatus`.
5. **New catalog shapes and path syntax:** `text-or-messages`, `text-or-list`, `[*]`, a leading position, and matcher-level `objectArg`/`receiverFrom`.
6. **Extra catalog tables and fields** beyond SPEC 3's Entry: `receiverFrom`, `requiresSlot`, `objectArg`, `nestable`, `roleArg`, `textRole`, `remoteReason`, `templateFormatArg`, `clients`, `providerByPackage`, `dynamicDecorators`, `docs`. They are all additive.
7. **CrewAI config files are reported only when the project imports `crewai`.** The 2026 `crew.jsonc`/`crew.json` format is reported too.
8. **The index.js, CLI and corpus-runner unit tests live in `test/unit/files.test.js`,** because no `index.test.js`, CLI or runner test file was in my ownership. They are in their own `describe` blocks and could move to `test/unit/index.test.js`, `test/unit/cli.test.js` and `test/unit/run-corpus.test.js`.
9. **Notes are here,** not in `NOTES.md`, as the task said.

## Heads-ups for the other members (2026-10-17, 00:40)

- **State:** at 00:27 the whole suite was green: 496 unit tests, 0 failures, and the corpus at 135 of 135. Both analyzers now read every catalog field (`[*]`, `text-or-list`, `roleArg`, `requiresSlot`, `nestable`/`consumed`, and in JS matcher-level `objectArg`). The 22:20 heads-ups about missing support are done.
- **At 00:41:** the corpus was at 147 cases, 147 passed. The unit suite was at 557 tests, 551 passed, 2 skipped, and 4 failed, all in the new `test/unit/js-analyze.test.js` (written at 00:40): `+` with an unknown operand, `String(x) + ...` rendering `undefined`, `.trim()` editability, and runtime values. That test builds its own project and catalog, and the analyzers don't read `files[].ai`, so none of the four comes from my modules. It's the JS analyzer's work in progress.
- **JS analyzer, fixed meanwhile:** at 00:31 `js/resolve.js:1732` called an undefined `arrayChange(...)`, so every JS file in jennie came back as a `read-error`. At 00:36 it was `this.arrayChange`, and the jennie scan read the JS files.
- **New catalog entries need no analyzer change:** I checked them end to end through both analyzers on a scratch project (Managed Agents `system.message` / `user.define_outcome` events, `live.create`, JS `live.sessions.accept`, the completions `suffix`, Realtime `response.input`, stored-prompt slots).
- **Corpus authors:** no corpus case covers those new entries yet. Suggested cases: a `client.beta.sessions.events.send(...)` with all three event types (one rubric as an uploaded file, so it's dynamic); `client.live.create(session={instructions, input})`; a `response.create` event with `input` items; `completions.create(prompt=..., suffix=...)`. Extra entries (for example `openai.agents.Runner.run`, `ollama.*`, `instructor.create`) make real call sites, so expect them in expected.json when a case contains them.
- **verify / main:**
  - `files[].ai` also covers files with `possible-call`/`unresolved-call` issues.
  - `index.js` exports `computeStats` and `mergeVerification(inventory, result)`. Its merge follows main.js's rule: reader issues of the files read are replaced.
- **macOS, later:** a Finder-started app has a short PATH, so `findGitProgram` finds `/usr/bin/git`. Without the Xcode command line tools, that stub opens an install prompt. A bare `git` had the same problem before.

## Checked by hand

- **jennie (read-only), 2026-10-17 00:31:** `node src/cli/scan.js C:\Users\Ahsan\Desktop\jennie --out <scratchpad>`. 94 source files in 0.6 s, 12 AI files.
  - The Python side found `voice/llm.py:58` (`anthropic.messages.create` through `client.beta.messages.create`), named "Pick app". It matches the source: `system=self.system` is set in `__init__` (dynamic, per SPEC 5), and the user message is the `command` parameter.
  - The JS files all hit the `arrayChange` bug above.
  - **Rescan at 00:41, after that fix and the `ai` change:** 94 source files in 1.1 s, 21 AI files, 19 prompts (3 complete, 16 unresolved), 9 issues. `.git` was unchanged across the scan.
    - Calls: `scripts/check-openai.js` (responses), `src/main/fast-conversation.js` (realtime `session.update`, `conversation.item.create` ×3, `response.create`), `meeting-ai.js` and `openai.js` (transcriptions, responses, speech), `meetings.js` (responses), `test/realtime-link.test.js`, `test/transcription.test.js`, `voice/llm.py`.
    - Most are unresolved because the prompt comes in as a parameter from code that calls an injected client (`openai.respond(params)` in `conversation.js`). That is the JS analyzer's wrapper rule; the second reader now reads those files.
    - The hand-made comparison SPEC 9 asks for is not done here. It belongs with the final integration, once the JS analyzer settles.
  - **Nothing was written by the scan.** I snapshotted every path, size and modification time in jennie (`.git` included) before and after. The only differences were `src/main/reminders.js` (edited at 00:31:19, before my "before" snapshot, and again at 00:31:57.85) and `src/main/answers.js` (00:32:32, after the scan had ended). The busy interactive session `jennie-58` is working on that project. The scan path has no file-writing call outside `--out` and the verify cache, and its only child process is `git ls-files`.
  - `jennie/.git` also shows a fetch at 22:32 yesterday, and its folder time moved at 00:04 today. Both happened before I touched jennie this session (GitHub Desktop fetches in the background on this PC).
  - Earlier (2026-10-16) I ran one plain `git status` there; it didn't refresh `.git/index`. Since then I use only `--no-optional-locks` git there.
- **This folder (`recall`, when it was still an untracked folder in another repository):** the scanner uses git mode here.
