# Iris 0.3.0: the rename, and why scans found nothing (2026-10-26)

The owner reported that scanning their codebase "didn't work" ("No prompts found"), asked to fix it and make it better, to build 30 synthetic codebases and make sure the scanner works on each, and to rename the app from Recall to Iris (full rename).

## What was wrong

Found by scanning the owner's Desktop projects read-only with the CLI, then 30 synthetic codebases (five agents wrote 28 from SPEC and `notes/corpus.md` without reading the analyzers; the lead wrote 2).

| # | Problem | Effect | Fix |
|---|---|---|---|
| 1 | The prefilter skipped files whose only AI code is a one-word method on an object imported from AI code (`digest_agent.run_sync(...)`, `agent.generate(...)`, `chain.invoke(...)`) | Prompts missed; a project could show "No prompts found" | `promoteImporters` in `src/core/files.js`: a file that imports (directly or through re-exports) from a candidate file and calls one of the catalog's one-word methods becomes a candidate. The analyzers still decide. |
| 2 | JS: reading a member of a wrapper parameter passed on from a caller in another file (`env.NAME`) mixed one file's positions with another's text | Garbled placeholder text, or the JS reader crashed and the file was not read ("No prompts found") | `src/core/js/resolve.js`: a param value's `node` and `fi` always travel together; `declFi` keeps the declaration's file for deps. Corpus `projects/ts-wrapper-param-member`. |
| 3 | Python: `import urllib.error` then `import urllib.request` counted as two assignments of `urllib` | The owner's FileHop requests were not recognised | `sameImport` in `src/core/python/resolve.js`: identical import bindings are one. |
| 4 | Python: a JSON body built into a local first (`body = json.dumps({...}).encode()`, `data=body`) | Body "built at runtime" | `jsonDumpsArg` follows a local assigned once (`Evaluator.assignedNode`). Corpus `python/urllib_imports_body_var`. |
| 5 | Every lookup of a module-level name walked the syntax tree of every file with setattr/`__dict__`/`.name` | A big project (ComfyUI, 1,144 files) never finished (>15 min) | `attributeSites` in `src/core/python/mutation.js` indexes each file's relevant nodes once, in the same order; `moduleWrites` memoises each object's module. |
| 6 | The call graph for workflows was built over every file even with no AI call | 28 s of a 36 s scan | `skipIdleFunctions` (passed only by `scanProject`): no call graph when a language has no AI call. Big folder: >15 min → about 10 to 19 s. |
| 7 | Python: infinite recursion checking a mutable default argument read through a call back into the same method | "Maximum call stack size exceeded"; the file was not read | `sharedDefault` marks the parameter shared while its check runs. |
| 8 | Code in languages Iris doesn't read (Go, C#, Java, Kotlin, Swift, Rust, Ruby, PHP, Dart, Elixir, notebooks, Vue, Svelte, Astro) | Silent: "No prompts found" | New `src/core/otherlangs.js`: one `unsupported` issue per such file that names an AI API host or imports an AI SDK, at that line. Shown as "Not supported yet" cards. |
| 9 | Python sibling workspace members (`libs/prompts/pyproject.toml` with `shared_prompts/`) | Shared prompt constants "come from the shared_prompts package" | `workspaceRoots` in `src/core/python/project.js`, used only when nothing else resolves, never for catalog SDK names; two members with the same package are ambiguous. |
| 10 | Bedrock `invoke_model(body=json.dumps({...}))` / `InvokeModelCommand({ body: JSON.stringify({...}) })` | Python showed the whole body as one placeholder ("complete" with no text); JS unresolved | Catalog slots `body.system`, `body.messages`, `body.prompt`, `body.inputText`; slot paths step into `json.dumps(X)` / `JSON.stringify(X)`. |
| 11 | An unreadable request body gave one dynamic part per field the API could take | Four identical "built at runtime" parts | `oneUnknownPart` in `src/core/python/index.js`: one part under the shared slot (`[*|body]`). |
| 12 | `Agent[Guest](...)` (OpenAI Agents SDK generic) | Agent missed | `matchCall` reads the class under a subscript. |
| 13 | LlamaIndex `ChatPromptTemplate(message_templates=[ChatMessage(...)])` | `{query_str}` shown as text | LlamaIndex ChatMessages in a template's list are templates (LangChain message objects still aren't). |
| 14 | LlamaIndex chat engine on an index from a project helper (`load_index()`) | Wrapper call missed | While tracing a client, a call on an unreadable receiver keeps its method chain. |
| 15 | Claude Agent SDK `options.systemPrompt` as a string | Extra "options built at runtime" part | JS slot steps into a string, number or boolean are absent. |

## Decisions (gray areas the agents raised)

- A value written in `${...}` / an f-string field is a placeholder even when its root holds a call result (`${contact.fullName}` after `contact = await getContact(id)`). This matches the approved `samples/recipe-studio` key and SPEC 5's "every `${expr}` is a placeholder". Keys flipped to `complete`.
- `instructor.from_openai(OpenAI())` then `client.chat.completions.create(response_model=...)` is `instructor.create` (the more specific entry), not `openai.chat.completions.create`.
- Twilio-style `messages.create` with no prompt argument stays a `possible-call` issue (the existing unit test pins this; never skip silently).

## Rename to Iris

- Product name, app id `com.akhan.iris`, package `iris`, installer `Iris Setup <version>.exe`, shortcuts, CLI and every user-facing message. `RECALL_DATA_DIR` is now `IRIS_DATA_DIR`. `src/renderer/brand/recall.png` is now `iris.png` (same image; it has no text). Version 0.3.0.
- Data folder `%APPDATA%\Iris`. On the first start, `carryOldData` in `src/main/main.js` copies `settings.json` (+ `.bak`), `Local State` (it holds the key that unlocks the saved API key on Windows) and `verify-cache` from `%APPDATA%\Recall`, once, only if the new folder doesn't exist. The old folder is left as it was. Not done for `IRIS_DATA_DIR` runs.
- `npm run samples` now builds `Desktop\Iris samples` (marker `.git/iris-sample`; the old `recall-sample` marker still counts).
- Unchanged on purpose: the repo folder `C:\Users\Ahsan\Desktop\recall`, the GitHub repo name, history in `notes/`, `ai_memory/`, `docs/research.md` and `design/research/`.

## Tests

- New: `test/corpus/synthetic/` (30 codebases; keys may use `contains`, a list of exact fragments, added to `test/run-corpus.js`), `python/urllib_imports_body_var`, `projects/ts-wrapper-param-member`, `test/unit/otherlangs.test.js`, `test/unit/scan-robustness.test.js`, two data carry-over tests in `test/unit/main-main.test.js`.
- Results (2026-10-26): unit 1047 tests, 1043 pass, 4 skipped, 0 fail; corpus 263 of 263; offscreen UI 26 passed.

## Open

- Notebooks, Vue/Svelte/Astro and other languages are flagged, not read. Reading `.ipynb` code cells and `<script>` blocks exactly (with editing) is the natural next step.
- No installer was built and nothing was installed: the installed app is still Recall 0.2.2 in `%LOCALAPPDATA%\Programs\recall`.
- Scans of big folders now read more files (promotion), so the ComfyUI folder takes about 19 s instead of 10 s.
- Logo: replaced on 2026-10-27 by the Iris flower the owner chose (`design/assets/iris-flower.svg`, see `design/assets/README.md`).
- Installer: `distIris Setup 0.3.0.exe` built on 2026-10-27 with the new logo; the owner installs it.
