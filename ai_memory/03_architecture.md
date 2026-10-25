# 03: Architecture (how Recall works inside)

Status as of **2026-10-22**, version **0.2.1**. Written from the code in `C:\Users\Ahsan\Desktop\recall\src`.

`SPEC.md` is the build contract. Sections 2 to 7 (inventory, catalog, scanning, reading, verification, editing) still match the code. **Section 8's renderer part is out of date:** it describes the old List and Map views in deep green. The real UI is the swimlane board in Royal and Nord (see `04_ui.md`). There is no `src/renderer/map.js`; its job moved to `mapmodel.js`.

## Stack

- Electron 44.4.5, Node 24, plain CommonJS JavaScript with `'use strict'`. No bundler, no TypeScript sources, no build step.
- Exact-pinned dependencies (`package.json`):
  - `@anthropic-ai/sdk` 0.135.0, for the second reader;
  - `web-tree-sitter` 0.27.1 with `tree-sitter-python` 0.25.0 (WASM), for Python;
  - `typescript` 6.0.3 (the compiler API only), for JS and TS;
  - dev: `electron` 44.4.5, `electron-builder` 26.15.3.
- `src/core/` never imports Electron. The same core runs in the app, the CLI and the tests.

## Process model

| Process | File | What it does |
| --- | --- | --- |
| Electron main | `src/main/main.js` | The window, the `window.rc` IPC handlers, settings, recent projects, the API key, and a check on every argument the page sends. Holds the last scan of each open project (`projects` map). |
| Preload | `src/main/preload.js` | Sandboxed. Exposes `window.rc` with `contextBridge` and forwards calls. It checks nothing itself; main checks everything. |
| Renderer | `src/renderer/index.html`, `app.js`, `logic.js`, `mapmodel.js`, `styles.css` | The page. Sandboxed, `contextIsolation`, no Node, no modules, CSP `connect-src 'none'`. Classic scripts only. |
| Scan host workers | `src/main/scan-host.js` | One fresh `worker_threads` Worker per job, so the window never freezes. Jobs: `scan`, `save` (apply edits, then scan again) and `verify`. The same file is both the host (loaded by main) and the worker (loaded again with `workerData.rcCoreJob`). |

Key facts about main:
- App name `Recall`, app id `com.akhan.recall`.
- `userData` is pinned to `%APPDATA%\Recall` (`path.join(app.getPath('appData'), 'Recall')`). In an unpackaged dev run, `RECALL_DATA_DIR` can redirect it. Settings are in `userData\settings.json`; Claude's cache is in `userData\verify-cache`.
- Single-instance lock. The window opens at 1280x820 (or the saved bounds), with a hidden title bar and an overlay (`TITLE_BAR` in `main.js`).
- The API key is encrypted with `safeStorage` and stored as `{ enc }`. It never reaches the page. In an unpackaged run, `ANTHROPIC_API_KEY` from the environment is used too (`keySource: 'env'`).
- Settings fields: `apiKey`, `verifyOnScan` (null means "on when a key is set"), `view`, `theme` (`'royal'` or `'nord'`; null means Royal), `recentProjects` (up to 12), window `bounds`.
- Only trusted senders count: the main window's top frame, loaded from a `file:` URL (`isTrustedSender`).
- A `root` must be a folder the owner opened with the picker, or a recent project (`approved` map). Otherwise: `NOT_ALLOWED`.

### The `window.rc` bridge (from `preload.js`)

| Function | Returns |
| --- | --- |
| `openProject()` | `{ ok: true, root, name }`, or `{ ok: false, canceled: true }`, or `{ ok: false, code, message }` |
| `recentProjects()` | `[{ root, name, lastScan, missing }]` |
| `scan(root)` | `Promise<Inventory>`; progress through `onScanProgress(fn)` |
| `cancelScan()` | Stops the scan, the scan after a save (never the write itself) and Claude's check |
| `onScanProgress(fn)` | `fn({ phase, done, total, file?, root, job: 'scan' or 'save' })`; returns an unsubscribe function |
| `verify(root, callIds?)` | `{ calls: [{ id, verification }], issues, stats, message? }` |
| `onVerifyProgress(fn)` | `fn({ phase, done, total, file?, root })` |
| `readSource(root, file, startLine, endLine)` | `{ lines, startLine, endLine, totalLines, lineStarts, lineEnds, sha256, size, bom, invalidUtf8 }` |
| `saveEdits(root, file, edits, expectedSha256)` | `{ ok: true, sha256, changed, inventory?, message? }` or `{ ok: false, code, message }` |
| `getSettings()` | `{ hasKey, keySource, verifyOnScan, view, theme?, keyProblem? }` (never the key) |
| `setSettings(patch)` | Same as `getSettings()`. Allowed keys: `apiKey`, `verifyOnScan`, `view`, `theme` |
| `platform` | `process.platform` |

Calls reject with a plain `Error` message that can be shown as is. `openProject` and `saveEdits` never reject; they resolve with `{ ok: false, code, message }`.

## Module map

### `src/core/` (plain Node)

| File | Purpose |
| --- | --- |
| `index.js` | `scanProject()`: list, read, run both analyzers, merge into one deterministic Inventory, add flows. Re-exports `applyEdits` and `verifyInventory`. |
| `model.js` | Inventory typedefs, `makeCallId`, `renderPrompt`, `humanizeName`, `labelForExpr`, UTF-8/UTF-16 offset helpers, `sha256`, the allowed enum values. |
| `files.js` | Listing (`git ls-files` or a walk), skip rules, reading exact bytes plus text, the AI-candidate prefilter. |
| `catalog.js` | The catalog of AI APIs as data: how to match each call and where its prompt slots are. Checked against SDK docs in 2026-10. |
| `flows.js` | `buildFlows()`: works out the workflows, the standalone calls and the test calls. `isTestFile()`. |
| `verify.js` | The second reader: one Claude request per AI file, the cache, the states. |
| `compare.js` | Pure comparison of the scanner's reading and Claude's reading. |
| `edit.js` | `applyEdits()`: encode, splice, check, atomic write. |

### `src/core/python/`

| File | Purpose |
| --- | --- |
| `index.js` | `analyzePython(project, catalog, opts)`: finds AI calls, reads slots, follows wrappers up to 4 levels, reports what it can't read. |
| `parse.js` | Loads web-tree-sitter and the Python grammar; parse cache. |
| `project.js` | Parsed modules for one scan, import resolution (root, `src/`, packages), read-only text files. |
| `scopes.js` | Scopes and bindings: where a binding takes effect and whether it is unconditional. |
| `resolve.js` | The evaluator: Python expression to abstract value, following SPEC 5. |
| `values.js` | "Val": evaluated text as atoms (text, placeholder, dynamic) with source ranges. |
| `segments.js` | Val atoms to SPEC segments with SourceRef and LiteralInfo. |
| `shapes.js` | Catalog slot shapes to prompt parts. |
| `strings.js` | Exact literal decoding and encoding, ported from CPython 3.12. |
| `literals.js` | Reads tree-sitter `string` nodes into exact literal structure. |
| `fields.js` | `.format`, `%`, framework `{var}` and `str.replace` field scanners. |
| `textops.js` | `textwrap.dedent`, `inspect.cleandoc`, strip family, ported from CPython (old and new versions). |
| `mutation.js` | Decides if a list or dict can change between creation and the AI call. |
| `functions.js` | The function list and call graph for `flows.js`, including LangGraph and CrewAI order. |
| `offsets.js` | UTF-16 index to UTF-8 byte offset, 1-based lines and columns. |
| `edithelpers.js` | Re-checks an edited literal after re-parsing (used by `edit.js`). |
| `unicode-names.js` | Exact `\N{...}` names (CPython 3.12, Unicode 15.0.0) for common blocks. |
| `util.js` | Small shared helpers. |

### `src/core/js/`

| File | Purpose |
| --- | --- |
| `index.js` | `analyzeJs(project, catalog, opts)` for `.js .jsx .mjs .cjs .ts .tsx .mts .cts`. |
| `parse.js` | TypeScript compiler API loader; the extension picks the dialect. |
| `workspace.js` | Read-only project access with parse and read caches. |
| `calls.js` | Finds the catalog's calls: method chains, callees, constructs, event objects, HTTP. |
| `modules.js` | Module resolution: relative paths, index files, `.js` to `.ts`, `tsconfig.json`/`jsconfig.json` `paths` and `baseUrl`, ESM and CommonJS exports. |
| `scope.js` | Lexical scopes and every write of a binding (no type checker). |
| `resolve.js` | The JS/TS evaluator: expression to exact segments or "unknown" with a reason. |
| `shapes.js` | Slot shapes to prompt parts. |
| `strings.js`, `escapes.js` | Exact ECMAScript literal and template decode and encode. |
| `tags.js` | Exact ports of `dedent`, `ts-dedent`, `outdent`, `common-tags`. |
| `versions.js` | Which version of a tag package the project runs (node_modules, then lockfile). |
| `wrappers.js` | Wrapper functions: callers of F become call sites (O(n²), see the backlog). |
| `functions.js` | The function list and call graph for `flows.js`. |
| `naming.js` | Function names and the enclosing scope of a call. |
| `reasons.js` | The short plain reasons for dynamic and read-only pieces. |

### `src/main/`

| File | Purpose |
| --- | --- |
| `main.js` | Window, IPC, settings, key, recents, trust and save checks. |
| `preload.js` | The `window.rc` bridge. |
| `scan-host.js` | Worker jobs (`scan`, `save`, `verify`), cancel (3 s grace, then terminate), throttled progress (80 ms), and `inventory.textFiles` hashes. |
| `tests/save-checks.test.js` | Saves start from the scan, and keep checks that can't have changed. |

### `src/renderer/`

| File | Purpose |
| --- | --- |
| `index.html`, `styles.css` | The page and both themes (`html[data-theme]`). Fonts in `fonts/` (Geist, Geist Mono). |
| `app.js` | The UI: board, prompt panel, editing, Review diff, compare, jump, Settings, keys. |
| `logic.js` (`window.RCLogic`) | Pure helpers: role labels, the edit model, encoders that mirror `edit.js`, compare rules, save batches. |
| `mapmodel.js` (`window.RCMapModel`) | Pure: lanes from `inventory.flows`, card states, tooltips, stats, Review diff hunks, key moves (`boardMove`). |
| `fixtures/` | Test-only (not packaged): fake bridge, sample project and inventory, UI harness and tests. See `04_ui.md`. |

### `src/cli/scan.js`

The command-line scanner. See "The CLI" below.

## The inventory (the data model)

The full typedefs are in `SPEC.md` section 2 and `src/core/model.js`. In short:

- **Offsets** are UTF-8 byte offsets into the raw file bytes, BOM included. Lines and columns are 1-based; columns count characters.
- **Inventory:** `{ version: 1, root, scannedAt, durationMs, stats, files, calls, issues, flows, standalone, testCalls }`. The scan host also adds `textFiles` (`[{ path, sha256 }]` for text files the code reads whole).
- **`stats`:** files, aiFiles, calls, complete, partial, unresolved, verified, mismatch, unchecked, issues.
- **CallSite:** `id` (first 16 hex of sha1 of file, enclosing qualname, api id and ordinal), file, line, column, endLine, language, `api { id, provider, kind: sdk|framework|http|event|wrapper, label }`, `via` (wrapper chain, outermost first), `model`, `enclosing`, `name` (human label), `prompt`, `verification`.
- **Prompt:** `parts` in the order the model receives them, and `status`: `complete` (no dynamic piece), `partial`, or `unresolved` (no readable text).
- **PromptPart:** `slot` (where it came from: `system`, `messages[1].content`, `config.system_instruction`, `arg0`...), `role`, `segments`.
- **Segment:** one of
  - `text`: `value` is the runtime string; `source` with `literal` info; `editable`; `readonlyReason`; `sharedBy` (other calls using the same bytes);
  - `placeholder`: `expr`, `label`, `origin` (fstring, template, format, percent, param, concat, template-var);
  - `dynamic`: `expr`, `reason`.
- **LiteralInfo:** lang, kind (`string`, `fstring-chunk`, `template-chunk`, `file`), prefix, quote, contentStart, contentEnd, transforms, newline.
- **Verification:** `state` (`verified`, `mismatch`, `pending`, `unchecked`, `error`), `reader2`, `diff`, `message`, `checkedAt`.
- **Issue kinds:** `parse-error`, `unresolved-call`, `possible-call`, `unsupported`, `reader-missed`, `reader-extra`, `read-error`.
- **Flow:** `{ id, name, entry: { file, function, line }, source: 'calls'|'langgraph'|'crewai', steps: [{ name, function, file, line, callIds }] }`.
- **`standalone`:** ids of AI calls outside test files and outside every workflow.
- **`testCalls`:** ids of AI calls in test files: under `tests/`, `test/`, `__tests__/` or `spec/`, or named `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`.
- **`renderPrompt(prompt)`** is the canonical string the tests compare: `[<role>|<slot>]` per part, text as is, placeholders as `{{expr}}`, dynamic pieces as `⟦reason: expr⟧`, parts joined with `\n---\n`.

## Key flows

### Scan (`scanProject` in `src/core/index.js`)

1. The page calls `rc.scan(root)`. Main checks that `root` is approved, then `CoreHost` starts a fresh Worker with the `scan` job.
2. **List files.** In a git work tree: `git -C root ls-files -co --exclude-standard -z` (read-only). Otherwise a walk.
   - Always skipped: `node_modules`, `.git`, `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `dist`, `build`, `out`, `.next`, `.nuxt`, `coverage`, `.turbo`, `.cache`, `vendor`.
   - Also skipped: `*.min.js`, files whose average line is over 500 characters, files over 2 MB.
   - Extensions: `.py .pyi .js .jsx .mjs .cjs .ts .tsx .mts .cts`.
3. **Read** each file as a Buffer. The text is UTF-8 with any BOM left out of the text but counted in offsets.
4. **Prefilter** (broad on purpose): a catalog package import, a catalog HTTP host, a catalog method-chain token, or `system_prompt` / `systemPrompt` / `instructions` as a key.
5. **Analyze:** `analyzePython` and `analyzeJs` get the `project` object (`root, files, read, list, language, isCandidate, grep`). Each returns `calls`, `issues` and `functions`.
6. **Merge** (`buildInventory`): normalize, assign ids and names, fill `sharedBy`, sort by file and line, dedupe, set `verification.state = 'unchecked'`, add issues for unreadable files, skipped files, unsupported frameworks (DSPy and others) and CrewAI `config/*.yaml`.
7. **Flows:** `buildFlows(inventory, functions)` adds `flows`, `standalone` and `testCalls`.
8. The worker lists `textFiles` hashes, sends progress (`listing`, `reading`, `analyzing`, `done`) at most every 80 ms, and returns the Inventory. Main stores it as the project's last scan and updates recents.
9. One bad file never stops a scan: it becomes an issue. The same files always give the same inventory, apart from `scannedAt` and `durationMs`.
10. If Claude's check is on and a key is set, the page then calls `rc.verify(root)`.

### Reading Python (`src/core/python/`)

1. `parse.js` parses each candidate with tree-sitter. Positions come back as UTF-16 indexes; `offsets.js` converts them to UTF-8 bytes.
2. The catalog finds call sites (method chains on any receiver, import-resolved callees, constructs, event dicts, `requests`/`httpx`/`aiohttp` posts to AI hosts).
3. For each slot, `resolve.js` evaluates the argument by SPEC 5's rules (see "Slot resolution" below).
4. `strings.js` decodes literals exactly: all CPython escapes, `\N{name}` only when the name is in `unicode-names.js` (otherwise dynamic), raw strings, CRLF to LF in values, f-string `{{ }}`, nested quotes (3.12).
5. `textops.js` applies dedent, cleandoc and strip exactly. When CPython versions disagree on a text, it is reported as version-dependent.
6. `mutation.js` decides if a message list built by appends is safe to read.
7. Wrappers: when a slot uses parameter P of function F, each call of F becomes its own call site (`api.kind: 'wrapper'`, `via`), up to 4 levels.
8. `functions.js` lists every function and its calls for `flows.js`.

### Reading JS and TS (`src/core/js/`)

1. `parse.js` parses with the TypeScript compiler API. `workspace.js` caches reads and parses.
2. `calls.js` matches the catalog: method chains, callees and `new X()` resolved through imports from the entry's packages, event objects, and `fetch`/`axios` to AI hosts.
3. `modules.js` resolves imports: relative paths, index files, `.js` to `.ts`, `tsconfig.json` `paths`/`baseUrl` (with `extends`), re-exports, `export default`, `module.exports`, `exports.X`.
4. `scope.js` finds the declaration of each name and every write to it.
5. `resolve.js` evaluates the slot. `escapes.js` and `strings.js` decode literals and templates exactly (CR and CRLF become LF in template values; `String.raw` keeps the raw text; legacy octal is not editable).
6. `tags.js` runs exact ports of `dedent`, `ts-dedent`, `outdent` and `common-tags`. `versions.js` picks the right behaviour from the installed version or the lockfile. An unknown tag is dynamic.
7. `wrappers.js` and `functions.js` work as in Python.

### Catalog matching (`src/core/catalog.js`)

1. The catalog is data: `{ version: 1, python: Entry[], javascript: Entry[] }`.
2. Each entry has `id`, `provider`, `kind`, `label`, `packages`, exactly one `match` (`methodChain`, `callee`, `construct`, `eventObject` or `httpHosts`), optional `alsoMatch`, `slots`, `modelArg` and `requiresPackage`.
3. A generic method chain counts only when the package is imported (`requiresPackage`).
4. Each slot names where the prompt is (`system`, `messages`, `arg 0`, `config.system_instruction`, `session.instructions`, `body.messages`...), its role and its shape: `text`, `text-or-blocks`, `messages` or `text-or-parts`.
5. Covered: Anthropic, OpenAI (chat, responses, completions, audio, assistants, Realtime events, Agents SDK), Google genai and the legacy SDK, LiteLLM, LangChain/LangGraph, LlamaIndex, CrewAI, Pydantic AI, Vercel AI SDK, Mastra, and raw HTTP to `api.openai.com`, `api.anthropic.com` and `generativelanguage.googleapis.com`. The full list is in `SPEC.md` section 3.
6. A new SDK version means editing entries, not code.

### Slot resolution (both analyzers)

1. **A string literal** gives one text segment with its runtime value and exact `literal` info. Python bytes literals are dynamic ("bytes, not text").
2. **f-strings and template literals:** each chunk is a text segment with its own byte range; each `{expr}` / `${expr}` is a placeholder (the expression kept exactly, with `!r`, `:fmt` or `=`).
3. **Concatenation** (`+`, Python adjacency, `concat()`) joins segments in order.
4. **join** over a literal list interleaves the elements with the separator, which is its own editable text. A non-literal list is dynamic.
5. **`.format()` and `%`:** literal parts are editable text; fields are placeholders labelled by their argument.
6. **Transforms** (dedent, cleandoc, strip, tag functions) are computed exactly and recorded in `literal.transforms`. The text is editable only if the inverse is exact; otherwise `editable: false` with a `readonlyReason`.
7. **Names** resolve to one unconditional binding: in the function before the use, at module level (never reassigned), a class attribute assigned a literal in the class body, a literal-key member of an object or dict, or an import from a project file. Straight-line `+=` with literals is allowed. Anything conditional or reassigned is dynamic ("assigned in more than one place"). Depth limit 12, with a cycle guard.
8. **Parameters** are placeholders (`origin: 'param'`) and make the function a wrapper candidate (step 7 of reading Python).
9. **Simple helpers** (one returned expression, no branches) are evaluated with the arguments filled in. Other function calls are dynamic ("built by a function call").
10. **A call's result** is a placeholder only when written inside the template's own `${...}` or `{...}`. Reached any other way, it is dynamic.
11. **Text files the code reads** (`open().read()`, `Path().read_text()`, `fs.readFileSync(path.join(__dirname, ...))`, Vite `?raw`) give one text segment of the whole file (`literal.kind: 'file'`) when the path resolves inside the project. Otherwise dynamic ("read from a file Recall can't locate").
12. **Message lists:** a literal list gives one part per item; a list built by appends in straight-line code gives parts in that order; anything else is one dynamic part.
13. **Everything else** (conditionals, loops, comprehensions, `os.environ`, network, unknown calls) is dynamic with a short plain reason.

### Workflow detection (`src/core/flows.js`)

Input: every analyzer's `functions`: `{ id, file, name, qualname, line, endLine, calls: [{ calleeId, calleeName, line, column, branch? }], promptRefs?, frameworkOrder? }`.

1. Calls in test files go to `testCalls` and are left out of everything else.
2. Each function gets its items in source order: AI call sites at its call positions, calls to other project functions, and prompt objects it uses by name (`promptRefs`). An AI call that isn't a call expression (an event dict) belongs to the innermost function around its line.
3. A **step function** is the innermost function holding an AI call. A **wrapper call site** is a step of its own, so three `runStep(...)` calls are three steps.
4. Functions are visited callee-first, so the lowest workflow is found first.
5. For each function:
   - If it has a **LangGraph** order (`add_node`, `add_edge`, `add_sequence`, listed conditional targets) or a **CrewAI** order (`Crew(tasks=[...])`, `@CrewBase` task order), that order defines the steps (`source: 'langgraph'` or `'crewai'`). CrewAI members are not steps by where they are created.
   - Otherwise its body defines them (`source: 'calls'`): its own AI calls, wrapper call sites, and calls to a helper that reaches exactly one step function through at most one function with no AI call.
6. A function is a **workflow** when it has two or more such steps. A step function is used once per workflow; an AI call already in a workflow is never claimed again (each call is in at most one workflow). A function already marked as a workflow is not a step of a higher one, so a `main()` that calls two workflows doesn't merge them.
7. **Alternatives cancel the workflow.** Every call carries `branch` labels (`<statement>:<arm>`). If two steps sit in different arms of the same if, try or match, there is no workflow. After an `if` whose arms end in return or raise, a later call is an alternative to those arms (`<statement>:after:0.2`).
8. **Names:** the workflow is the humanized entry function ("run_report" becomes "Run report"). A step is named after its function, its wrapper or its framework label. Repeated names are numbered: "Run step", "Run step (2)".
9. **Lifting:** when a function only builds a graph or crew, and exactly one non-test function calls it, and that caller makes no AI call and is no workflow, the workflow's entry and name move to the caller.
10. Flows are sorted by entry file, then line. Every non-test call not in a flow goes to `standalone`.
11. **Nothing is guessed.** Event handlers, tool callbacks, timers, a helper that leads to two step functions, or LangGraph routing the code doesn't list (`Command(goto=...)`, `Send`) leave prompts standalone or stop the order there.
12. Result on the samples: 10 of 12 hand-made workflows match exactly. The two misses are ordered at runtime (an AI tool call; Realtime events and timers). `test/unit/flows.test.js` pins this.

### Verification with Claude (`src/core/verify.js`, `src/core/compare.js`)

1. The page calls `rc.verify(root, callIds?)`. Main uses the stored scan and the key, and runs the `verify` job in a Worker. Without a key, every call is `unchecked`, with the message "Add your Anthropic API key in Settings to turn on the second reader."
2. **One request per AI file**, 4 at a time (at most 16). The bundle holds:
   - the whole file if it is 120 KB or less; otherwise the regions around each call and wrapper, padded by 60 lines (a large file with no calls is `skipped`);
   - the parts of other files the scanner used, padded by 10 lines, with paths and line numbers;
   - the lines where the scanner found calls.
   Before sending, the file is re-read. If it changed since the scan, is outside the project, or isn't valid UTF-8, the result is `error` with a plain message.
3. **The request**, through `@anthropic-ai/sdk`:
   ```js
   client.beta.messages.stream({
     model: 'claude-opus-5-5', max_tokens: 32000,
     betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
     output_config: { effort: 'high', format: { type: 'json_schema', schema: READER_SCHEMA } },
     system: READER_SYSTEM, messages: [{ role: 'user', content: bundle }],
   })
   ```
   then `await stream.finalMessage()`. No `thinking` and no sampling parameters are sent.
4. **The answer:** `stop_reason` is checked first. `refusal` gives `error` with a plain message naming the category; `max_tokens` gives `error` ("cut off"). Then the JSON is parsed and checked against the schema. Claude lists every place that sends text to a model, with parts as `{ role, slot, pieces: [{ kind: 'text', text } | { kind: 'value', expr }] }`.
5. **The comparison** (`compareFile`):
   - Both readings become parts of pieces. Placeholders and dynamic segments become value pieces. Adjacent text merges; empty pieces and parts drop.
   - Conversation parts (system, user, assistant...) pair in order and their roles must match (with aliases; `*` matches any). Named fields (instructions, template, CrewAI role, goal...) pair by role.
   - Text must be equal character for character. Values match when equal after removing whitespace and outer `{}` / `${}`. A scanner dynamic segment matches one or more of Claude's values in the same place.
   - Calls pair when within 3 lines (`LINE_WINDOW`).
6. **States per call:**
   - `verified`: both readings agree;
   - `mismatch`: they differ (with `diff`, `message` and `reader2`), or Claude didn't list the call (plus a `reader-extra` issue);
   - `error`: refusal, cut off, bad JSON, network, file changed;
   - `unchecked`: no key, or stopped before Claude read the file;
   - `pending`: shown by the page while a check runs.
   A call Claude lists with no scanner call nearby becomes a `reader-missed` issue ("a possible prompt the scanner didn't read"), unless the scanner already flagged that place.
7. **The cache:** one JSON file per request in `%APPDATA%\Recall\verify-cache`, never in the project. The key covers `READER_VERSION` (a hash of the model, max tokens, betas, effort, system prompt and schema), the file and its sha256, every definition file's sha256, the call ids and the request text. An unchanged file is not sent again. A cache folder inside the project is refused.
8. Main scrubs the key out of any error message before it reaches the page.
9. After a save, calls whose request inputs didn't change keep `verified` or `mismatch` (`carryVerification` in `main.js`).
10. Tests always use an injected fake client. They never call the real API or read a real key.

### Compare (what the owner sees)

1. A `mismatch` card shows "needs a look · compare" in the panel header.
2. "compare" opens "Compare the two readings": the scanner's reading and Claude's side by side, part by part, with the differing characters marked (`compareParts` in `logic.js`, which mirrors `compare.js`).
3. "Back to the prompt" returns to the panel.

### Edit and save

1. The owner types into text segments in the prompt panel. `logic.js` keeps each change keyed by its source bytes (`pieceKey`).
2. "Review diff" shows the exact git-style hunks Save will write (`mapmodel.js`). For dedent, cleandoc or strip literals it shows the runtime text instead of exact code.
3. Save (button or Ctrl+S): `saveBatches` groups changes by file and sends one `rc.saveEdits(root, file, edits, expectedSha256)` per file, with the scan's sha256.
4. **Main checks** (`saveEdits` in `main.js`), each a refusal that writes nothing:
   - `NOT_ALLOWED`: an untrusted sender or a folder not opened by the owner;
   - `NOT_SCANNED`: no stored scan of this project;
   - `UNKNOWN_SOURCE`: the source is not one the last scan found;
   - `NOT_EDITABLE`: the scan marked that text read-only (its reason is shown);
   - input errors: nothing to save, too many changes, too long, a broken character (`isWellFormed`), a change for a different file, an invalid range, two different new values for one place;
   - `FILE_CHANGED`: the sha256 differs from the scan (for a whole text file, the `textFiles` hash);
   - `OUTSIDE_PROJECT`, `NOT_FOUND`, `LINKED_FILE`, `NOT_A_FILE`: the path leaves the project, is gone, is a link or is not a file.
   - With no real change, it returns `{ ok: true, unchanged: true }` without a job.
5. **The save job** runs `applyEdits` (`src/core/edit.js`) in a Worker:
   1. Check inputs (`INVALID_INPUT`): root and file present, inside the project after links, not a symlink, not a hard link, a real file, sha256 given.
   2. Read the bytes. A different sha256 is `FILE_CHANGED`. A read-only file is `READ_ONLY`.
   3. Check each edit still matches the scan (`STALE`) and has a literal Recall can edit (`NOT_EDITABLE`).
   4. Encode each new value for its literal (Python plain, triple, raw, f-string; JS strings and templates; transforms; whole files with their newline and BOM). Anything the literal can't hold exactly is `CANNOT_ENCODE`.
   5. Splice from the highest offset down.
   6. Check before writing: bytes outside the edited ranges unchanged; re-parse with no new errors; each literal still the same kind, with its quotes in place, decoding to exactly its new value; then both analyzers read the project as on disk and with the new bytes. Every edited text must read back as its new value and stay editable, and every other prompt text must read as before. Any failure is `VERIFY_FAILED` (or `STALE`).
   7. **Atomic write:** a temp file `.<name>.rc-tmp-<random>` in the same folder, with the file's mode, renamed over the original. It is deleted on any failure. Write errors (`EACCES`, `EBUSY`, `ENOSPC`...) become `WRITE_FAILED` or `READ_ONLY`.
   8. Return `{ ok: true, sha256, changed }`. The worker then scans the project again.
6. **Main finishes** (`finishSave`): with the new inventory, it carries over checks, stores it and returns it. If the write finished but the rescan didn't, it returns `ok: true` with "Saved. … Scan again to see the changes." If the worker died mid-save, it returns `SAVE_UNKNOWN` and forgets the scan. Other main-side codes: `SAVE_FAILED`, `BUSY`, `CORE_MISSING`, `CORE_BROKEN`, `BAD_JOB`, `WORKER_START`, `WORKER_FAILED`, `CANCELLED`, `TOO_BIG` (readSource), `KEY_NOT_SAVED` (settings).
7. The page shows "Saved into <file>" with Undo. **Undo** is a second save that writes the old text back into the same places.
8. No git commands and no new files, ever.

### The CLI (`src/cli/scan.js`)

1. Run `npm run scan -- <folder> [--json] [--verify] [--out <file>] [--cache-dir <dir>]` (or `node src/cli/scan.js ...`).
2. It calls `scanProject` and prints one block per prompt, then the issues. `--json` prints the Inventory.
3. `--out <file>` writes the Inventory JSON. If the path is inside the scanned folder (links followed), it refuses: "Refusing to write …: it is inside the scanned folder, and Recall never writes into a project."
4. `--verify` uses `ANTHROPIC_API_KEY` from the environment. Without it, the prompts stay unchecked, with a message. A `--cache-dir` inside the scanned folder makes it run without a cache.
5. The exit code is set through `process.exitCode`.

## Accuracy rules (never break these)

1. **Text** is shown only when it equals, character for character, what the program sends at runtime (escapes resolved, CRLF normalised where the language does, transforms applied exactly).
2. **A placeholder** is a value the code fills in that is written in the prompt itself: an f-string or template expression, a `.format` or `%` field, a parameter, a framework template variable. It is shown as `{expr}`.
3. **A dynamic piece** is anything the scanner can't read statically. It is shown with a short plain reason ("built by a function call", "built in a loop", "assigned in more than one place", "read from a file Recall can't locate", "named Unicode escape", "bytes, not text"...).
4. **Never guess.** Not a value, not a workflow order. Unreadable means marked, with the reason.
5. **Never skip an AI call silently.** Anything recognised but not read becomes an issue (`possible-call`, `unresolved-call`, `unsupported`, `parse-error`).
6. **Two readers must agree** for "verified". The honest meaning of "100%", agreed with the owner on 2026-10-16: what's shown is exactly in the file, no AI call is silently skipped, and anything unreadable is flagged with a reason.
7. **Never write into the scanned project** except the owner's own Save into an existing file. No caches, reports or temp files there (the save's temp file lives only for the rename). Read-only git (`git ls-files`) only. Never run the user's code.
8. Runtime-built prompts are marked, not captured. "Capture later" (recording real prompts from test runs) is a pending owner decision.
