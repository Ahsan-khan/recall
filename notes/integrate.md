# Integrate notes

Task: integrate (2026-10-17). Owner of `src/core/**`, `src/cli/**` and `test/**` except `test/corpus/**` (the answer key, which I did not change), and of this file.

## State at the end

- **`npm test`:** 833 unit tests, 829 pass, 0 fail, 4 skipped (the authors' symlink and POSIX-mode tests); corpus 148 of 148. The runner now also checks the exact UTF-8 byte offsets (`textSources`) of the 7 exact-byte cases.
- **The CLI on every corpus project** gives the answer key's readings (checked by eye, and by the runner).
- **jennie** (read-only, CLI, output only in the scratchpad): 95 source files, 21 AI files, 27 call sites (11 complete, 16 unresolved), 13 issues. Every AI call in jennie's code is listed (the hand-made comparison is below).
- **Scan time on jennie:** 1.0 to 1.1 s in a fresh process (listing 0.09 s, reading 0.08 s, analyzing 0.85 to 0.95 s), 0.75 s when warm; the CLI's wall time with Node start-up is about 1.2 s. Before this task's changes it was 1.2 s cold, so the new rules cost nothing measurable. Memory: about 190 MB RSS for one scan.
- **A synthetic project** (scratchpad, deleted after): 1201 files with 600 Python and TS wrappers and their callers, 1500 call sites, in about 1.5 s.

At the start of this task the suite was already green (800 unit tests, 796 pass, 4 skipped; corpus 148/148). The work was reading the outputs on real and realistic code, and fixing what read wrong.

## What I changed, and why

Each change has its own tests (file names in brackets).

### Python analyzer

1. **A parameter inside a field makes a wrapper** (`python-wrapper-fields.test.js`). The Python analyzer followed wrapper and helper parameters only when they were used directly (`content=q`, `"Q: " + q`). In an f-string (`f"Q: {q}"`), a `.format` field, a `%` field or a `.replace()` value, the parameter was a plain placeholder with no link to its function. So the most common Python wrapper, `def summarize(text): ... f"Summarize:\n{text}"`, was never expanded: its callers were not read, and only the wrapper's own call site was listed (SPEC 5 says each readable call of the wrapper is its own call site). The JS analyzer already expanded the same code. Now:
   - a field whose expression is rooted at a parameter (`{q}`, `{q.name}`, `{q["k"]}`, `{q.strip()}`) carries that parameter, so the function is a wrapper candidate;
   - at a call that gives the parameter a value, a field that inserts the value as it is (`{q}` with no `!r`, `:spec` or `=`; a `.format` field with no conversion, attribute or spec; a bare `%s`) reads the caller's text, exactly as `+` already did (str() of a str is the str itself). The text is the caller's literal, editable there;
   - a field that converts or formats the value (`{q!r}`, `{q:>5}`, `%r`) keeps its placeholder at every call;
   - a value the scanner cannot read at the call keeps the field placeholder (the JS analyzer does the same inside `${}`);
   - module constants in f-strings stay placeholders, as the corpus expects (`langchain_fstring_template`).
2. **An unreadable value keeps its parameter link** (same test file). `textwrap.dedent(f"""...{text}...""")` is unreadable while `text` is unknown (the value can change the margin), so it became one dynamic piece and the link to `text` was lost: again no expansion. Dynamic values made by a transform, a `.format`/`%`/template split or `.replace()` over a parameter now keep the parameters (`params` on the dynamic atom), and `paramFunctions` reads them. At a call that passes literal text, dedent is computed exactly; with a runtime value it stays dynamic. Probe: `summarize("A short note.")` now reads `Summarize the following text:\nA short note.`.
3. **String methods on an unreadable value keep its reason.** `textwrap.dedent(f"...").strip()` and `os.environ["X"].strip()` showed "built by a function call". Now they keep the real reason (and parameters).
4. **Safety:** the parameter check evaluates the field only when its root name is a parameter, with the caller's depth and cycle guard. A first version used a fresh context; `def f(x): return f"{f(x)}"` then overflowed the stack (caught per slot, but wrong). Tested.

### JS analyzer

5. **Class members are never taken to be absent** (`js-class-members.test.js`). `this.system` read as an **empty** message (no segments, status complete) when the class body did not give it a value:
   - a TypeScript parameter property, `constructor(private system = 'Default.')`;
   - a field declared without a value, or not declared at all;
   - members set by `Object.assign(this, opts)` (jennie uses this pattern).

   The program sends whatever the object holds, so an empty reading was wrong. Now: parameter properties and members `Object.assign` / `Object.defineProperty` / `this[expr] =` can set are "set when the object is created"; a member the class body never sets is "not set in the class body, so it is known only when the app runs". `this['key'] = ...` with a literal key now counts as a write of that key. Literal field initialisers are still read (SPEC 5), and methods still resolve.
6. **An AI host used as SDK configuration through `||`, `??` or `?:`** (`js-host-config.test.js`). jennie's `new OpenAI({ baseURL: baseURL || OPENAI_URL })` left `OPENAI_URL = 'https://api.openai.com/v1'` unaccounted, so `src/main/openai.js:13` got a false `possible-call`. The client-config check now follows the branches. A host given to a non-AI package is still reported.
7. **WebSocket wording:** the `possible-call` message said a file "connects to" the host; jennie's `main.js` only returns the address. It now says "Names a WebSocket address on api.openai.com, but Recall found no realtime event in this file that it can read."
8. **LangChain template text with no brace yet records the `template-vars` step** (`js-template-vars-edit.test.js`). The edit member's heads-up: `['ai', 'Label:']` or the head of `` `Answer in ${LANGUAGE}: {question}` `` had no vars step, so typing `{y}` there would add a LangChain variable; edit.js refused such saves. Now the brace is written as `{{y}}` and the save goes through. Text files used as templates keep their exact bytes (no step), as before.

### Catalog

9. **The Realtime `conversation.item.create` event reads a tool result** (`realtime-tool-output.test.js`). A `function_call_output` item has `output`, not `content`. Python's `requiresSlot` dropped such events without a word; JS listed them as an empty call plus an `unresolved-call` issue (jennie `fast-conversation.js:1883`). Both entries now have the slot `{ arg: 'item.output', role: 'tool', shape: 'text' }`: jennie shows `[tool|item.output] ⟦built by a function call: String(output ?? '')⟧`, and a literal output is editable text. `tool` is a role compare.js and the renderer already know ("Tool result").

### core/index.js

10. **`sharedBy` links every reading of one literal** (`index-integrate.test.js`). The key was file + token range + content range, so a literal read whole by one call and in parts by another (`.format` fields, `%`, LangChain variables, a trimmed edge) was not linked, and editing it gave no "Also used by" warning (the edit member's heads-up). SPEC 2 defines it as "same file + byte range"; the key is now the file and the literal token's byte range. Several chunks of one f-string within one call change nothing, since sharedBy lists other calls only.
11. **The `unresolved-call` message names the prompt arguments** the catalog reads: "...but none of its prompt arguments (prompt) could be found or read." (`index-integrate.test.js`).

### test/run-corpus.js

12. **`textSources` is compared** (`run-corpus.test.js`): each non-empty text segment's `literal.contentStart`/`contentEnd`, in render order. The corpus owner asked for it; it tests SPEC 2's byte offsets with emoji, CJK, CRLF, a lone CR and BOMs. All 7 cases pass.

## Checks of the changes beyond the unit tests

- **Edit stress over the corpus** (the edit member's throwaway script, on temp copies only): 1968 edits tried, 1943 written and confirmed by a rescan (the edited prompt reads the new text, every other prompt reads the same), 23 `CANNOT_ENCODE` exactly where the encoders refuse, 2 justified refusals (non-ASCII into text files Python opens without `encoding=`), 0 problems. The edit member's last run had 1941 written and 4 refusals: the 2 LangChain refusals are now saves (item 8).
- **Inventories stay plain data:** on 16 probe and corpus folders, JSON round trips are equal, `structuredClone` works, and no analyzer internals (`param`, `params`, nodes, ops) reach the inventory.
- **The same stress over my probe folders** (wrappers with f-strings, dedent, helpers, tool outputs, class members): 284 edits tried, 281 written and confirmed by a rescan, 3 `CANNOT_ENCODE` where the dedent inverse cannot place the margin of a line that continues into a caller's value (that text was not editable at all before), 0 problems.
- **jennie rescanned after each change:** only the intended differences: the tool-output part, one false `possible-call` fewer, and the new wording of the WebSocket and `unresolved-call` messages.

## jennie: the SPEC 9 real-project check

Read-only. I read jennie's AI code myself (`src/main/openai.js`, `conversation.js`, `notes.js`, `meeting-ai.js`, `meetings.js`, `fast-conversation.js`, `realtime-link.js`, `voice-out.js`, `main.js`, `voice/llm.py`, `scripts/check-openai.js` and the tests), and listed every place that sends text to a model, before comparing. jennie was being edited by another session meanwhile, so some line numbers moved by one between scans. `.git/index` was last written at 22:22 on 2026-10-16, before this session's scans; the CLI wrote only to the scratchpad.

| Where (code) | API | What the program sends | Scanner |
|---|---|---|---|
| `voice/llm.py:58` `pick_app` | Anthropic `beta.messages.create` | system: `self.system` (set in `__init__` from `SYSTEM_PROMPT.format(apps=...)`); user: `command` | listed; system dynamic ("set on the object when the code runs", SPEC 5), user `{{command}}`. Callers use `self.interpreter.pick_app(...)` (not followed). |
| `src/main/openai.js:184` `transcribe` | transcriptions | no prompt (keywords only, on purpose) | listed, no prompt part, `unresolved-call` naming `prompt` |
| `openai.js:227`, `:228` `respond` | Responses create / stream | instructions and input from the parameters | listed with `{{instructions}}`, `{{input}}`. Called from `conversation.js:302` through an injected client (`openai.respond(params)`), which a static reader cannot connect; `conversation.js` is an AI file, so the second reader reads it. |
| `openai.js:253` `speak` | speech | input `text`, instructions `style \|\| undefined` | listed with both placeholders; no caller in the project |
| `openai.js:276` `speakPcm` | speech | the same | listed; callers in `voice-out.js` use an injected client |
| `openai.js:321` `searchWeb` | Responses | instructions `SEARCH_INSTRUCTIONS` (exact text), input `query` | listed; the instructions text is exact and editable |
| `meeting-ai.js:31` `transcribeClip` | transcriptions | `prompt` only when set (`...(prompt ? { prompt: String(prompt) } : {})`) | listed at each caller: `meetings.js:311` (via `transcribe`, the prompt comes from `buildPrompt(...)` at runtime: dynamic), `scripts/check-openai.js:97` (dynamic, from `clip(fields)`), 8 test calls (literal prompts read exactly, absent ones with no part) |
| `meeting-ai.js:49` `createNotes` | Responses | the request `notes.js` builds | `scripts/check-openai.js:116` reads the whole request through `buildNotesRequest`: the instructions constant exactly, both input templates with every `${}` a placeholder. `meetings.js:1410` is an arrow passed as `create` to `writeNotes`, so it shows `{{request}}` (callbacks are not followed). 2 test calls send requests with no prompt. |
| `fast-conversation.js:536` | Realtime `session.update` | `buildSession(...)` (instructions built with conditions) | listed, dynamic ("built by a function call") |
| `fast-conversation.js:592`, `:595` | Realtime `conversation.item.create` | history text, in a loop | listed, dynamic (`String(user)`, `String(assistant)`) |
| `fast-conversation.js:1506` | Realtime `response.create` | instructions `` `${s.base}\n\n${note}` `` | listed: `{{s.base}}`, the blank line, `{{note}}` |
| `fast-conversation.js:1883` | Realtime `conversation.item.create` (tool result) | `String(output ?? '')` | listed as a `tool` part (new) |
| `test/realtime-link.test.js:46` | Realtime `session.update` | instructions `'x'` | listed, exact |
| `test/openai-stream.test.js` | `svc.respond`, `svc.speakPcm('Hello.', ...)`, `svc.searchWeb('leafs score last night')` | the test inputs | not listed as separate wrapper calls: `svc` comes from a helper (`services()` returns `{ svc }`). The wrappers' own call sites are listed, so nothing is silent. |

Result: every call site in my list is in the scanner's output, and every scanner call site is a real AI call (the test ones go to fakes, but the code is the same). No call is skipped silently. What the scanner cannot connect (the chat instructions in `conversation.js`, the notes request through `writeNotes`, the realtime session instructions) is listed at its call site as placeholders or dynamic pieces, and its files are `ai: true` for the second reader.

Informational issues left on jennie, all accurate: `possible-call` for the realtime address named in `main.js` and `realtime-link.js` (the events are sent from `fast-conversation.js`), and for `api.openai.com` URLs in two test assertions; `unresolved-call` for the calls that send no prompt.

The Recaller app (then the parent folder, `../src`, read-only, output to the scratchpad): 29 files, no prompt calls; one accurate `possible-call` for `transcribe.js`, which posts a multipart (not JSON) transcription request with a prompt.

## Deviations from SPEC.md, and why

1. **Wrapper call sites read the caller's text inside f-string, `.format`, `%` and `.replace` fields** that insert the value unchanged. SPEC 5 says each `{expr}` is a placeholder, and also that at a wrapper call "P's argument at that call [is] evaluated by these same rules". The JS analyzer already showed the caller's text in `${}`; Python now does the same. Outside wrapper and helper calls, fields stay placeholders.
2. **The catalog's `item.output` slot (role `tool`)** for Realtime tool results: beyond SPEC 3's list, so nothing the code sends is dropped.
3. **JS class members not set in the class body are dynamic,** never absent. SPEC 5 only says class attributes assigned a literal in the class body are read; it does not say what the rest is.
4. My notes are here, not in `NOTES.md`, as the task said.

## Open issues

- **A call with no prompt argument is `unresolved`**, and the renderer then says "Built while your app runs: none of its text is written in the code". For a transcription call that simply sends no prompt (9 of jennie's 16 unresolved calls), that sentence is not true. SPEC 2's two definitions overlap here (no dynamic segment, and no readable text). Changing the status or the sentence is an owner / UI decision (`src/renderer` is not mine); the issue message now names the missing arguments.
- **jennie's main chat prompt** (`conversation.js` `instructions()` and `request()`) reaches the API through an injected client (`openai.respond(params)`). A static reader cannot connect it without types; the second reader is the safety net. Same for `voice-out.js` → `speakPcm` and the `writeNotes(create)` callback.
- **Python `self.X` set in `__init__`** (jennie `voice/llm.py` `self.system`) stays dynamic, as SPEC 5 and the corpus `class_attributes` case require. The Python member's guarded rule would read it; that needs a SPEC change and a corpus update.
- **Not in the corpus yet** (corpus owner): Python wrappers whose parameter sits in an f-string, `.format`, `%` or a dedent; JS parameter properties and `Object.assign(this, ...)`; Realtime tool outputs; a literal read whole and in parts by two calls (`sharedBy`).
- **The dedent inverse** refuses (`CANNOT_ENCODE`) an edit of a chunk whose last line continues into a caller's substituted value. Safe, but such text cannot be saved from that reading.
- **JS:** unnamed default-export wrappers and monorepo package imports are still not followed (JS member's notes).
- **main.js** (app-main): `buildSourceIndex` marks a join separator read-only when any reading is (edit member's heads-up); not my file.

## Tests

`npm test` (= `node --test "test/unit/**/*.test.js" && node test/run-corpus.js`): 833 tests, 829 pass, 0 fail, 4 skipped; 148 corpus cases, 148 passed. New files: `test/unit/python-wrapper-fields.test.js` (13), `js-class-members.test.js` (5), `js-host-config.test.js` (4), `realtime-tool-output.test.js` (4), `run-corpus.test.js` (3), `index-integrate.test.js` (2), `js-template-vars-edit.test.js` (2): 33 tests.

Throwaway scripts (scratchpad, not in the repo): `probes/timing.js` (phase timings), `probes/textsources.js`, `probes/edit-wrap.js`, `probes/stress-dirs.js`, `probes/perf-gen.js`, and the probe folders `probe-*`.
