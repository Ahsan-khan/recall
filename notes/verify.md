# Verify notes (the second reader)

Task: verify (2026-10-16). Owner of `src/core/verify.js`, `src/core/compare.js`, `test/unit/verify.test.js`, `test/unit/compare.test.js` and this file.

The SDK calls were checked against the installed `@anthropic-ai/sdk` 0.135.0 (its `.d.ts` and `lib/` source). Tests use fake clients, or the real SDK with a fake `fetch`. Nothing called the real API.

## How other modules use it

```js
const { verifyInventory, applyVerification } = require('./verify');   // from src/core

const result = await verifyInventory(inventory, {
  root,                       // default inventory.root
  apiKey,                     // from Settings (main) or ANTHROPIC_API_KEY (CLI --verify)
  cacheDir,                   // e.g. path.join(app.getPath('userData'), 'verify-cache'); optional
  onProgress, signal,         // progress events and an AbortSignal
  callIds,                    // optional: only the files holding these calls
  concurrency: 4,             // default 4, at most 16
});
inventory = applyVerification(inventory, result);   // a new inventory: verifications, reader issues, counts
```

- **`result`:**
  - `calls`: `[{ id, verification }]`, for every call in the files that were checked. With `callIds`, a file is read as a whole, so its other calls come back too.
  - `issues`: the new `reader-missed` and `reader-extra` issues.
  - `files`: one entry per file, `{ file, state, message, calls, missed }`. `state` is `checked`, `cached`, `error`, `unchecked` or `skipped`.
  - `message`: the one no-key message, or `null`.
  - `aborted`, and `warnings` (for example, a cache folder inside the project).
- **It never throws for one file.** A problem with a file gives that file's calls state `error` with a plain message.
- **`signal` aborts:** the promise still resolves, with `aborted: true`. The request in flight stops ("Stopped before Claude finished reading this file."). Files not started stay `unchecked` ("Stopped before Claude read this file.").
- **Progress:** first `{ phase: 'verifying', done: 0, total }`, then one event per finished file with `file` set, then `{ phase: 'done', done, total }`. With no key, only a `done` event is sent. A listener that throws is ignored.
- **`verification`:**
  - `verified`: `{ state, reader2, checkedAt }`.
  - `mismatch`: `{ state, reader2, diff, message, checkedAt }`. `reader2` is `null` when Claude didn't list the call.
  - `error`: `{ state, message, checkedAt }`.
  - `unchecked`: `{ state, message? }`.
  - `reader2` is `{ line, api, parts: [{ role, slot, pieces: [{ kind: 'text', text } | { kind: 'value', expr }] }], notes, model, cached }`. `model` is the model that answered (with a fallback it can be another model), `notes` are Claude's notes for the whole file, and `cached` is true when the reading came from the cache. `checkedAt` is when Claude read the file, even for a cached reading.
- **`diff`** (for the Compare view):
  - `part` / `readerPart`: the index of that part in `callSite.prompt.parts` / in `reader2.parts`. Either is `null` when that side doesn't have the part.
  - `reason`: one of `text`, `value`, `shape`, `role`, `missing-part`, `extra-part` or `missing-call`.
  - `message`: the plain text, such as "Part 2 (user): the text differs at character 41."
  - `scanner` / `reader2`: `{ role, slot, text }`. `text` is the part rendered with values as `{{expr}}` and dynamic pieces as `⟦reason: expr⟧`. A run that matches is drawn the same way on both sides, so only real differences show.
  - `at`: the UTF-16 index of the first difference. `character`: its 1-based code-point number.
  - `chunks`: `[{ op: 'equal'|'scanner'|'reader2', text }]`. The `equal` and `scanner` chunks rebuild `scanner.text`; the `equal` and `reader2` chunks rebuild `reader2.text`. Emoji are never split.

## The request

- **Call:** `client.beta.messages.stream({ model: 'claude-opus-5-5', max_tokens: 32000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'high', format: { type: 'json_schema', schema: READER_SCHEMA } }, system: READER_SYSTEM, messages: [{ role: 'user', content: bundle }] }, { signal })`, then `await stream.finalMessage()`.
  - No `thinking` and no sampling parameters are sent. A test checks the exact set of keys.
  - A test with the real SDK and a fake `fetch` checks the HTTP request:
    - `POST /v1/messages?beta=true`;
    - header `anthropic-beta: server-side-fallback-2026-07-01`;
    - `fallbacks: "default"` in the body, and no `betas` there.
- **The SDK's types accept `fallbacks: 'default'`** (`BetaFallbacksParam = Array<BetaFallbackParam> | 'default'`). No cast was needed and nothing was dropped.
- **The client:** `new Anthropic({ apiKey, authToken: null })`. `authToken: null` means only the key from Settings is used, never an `ANTHROPIC_AUTH_TOKEN` from the environment. The SDK's default of 2 retries is kept. Its timeout covers only the wait for the response headers, so long streams are fine.
- **Reading the answer:**
  1. `stop_reason` is checked first: `refusal` (its category is named when given), `max_tokens`, `model_context_window_exceeded`, and any stop other than `end_turn` are errors with plain messages.
  2. The text blocks are joined with nothing between them. The SDK's `finalText()` joins with a space, which would corrupt JSON split by a fallback in the middle of the answer: the fallback model continues the same text on the same stream. If the joined text isn't JSON, the text after the last `fallback` block is tried on its own, for a fallback that starts over.
  3. The JSON is checked against `READER_SCHEMA` by a small checker that reads the schema itself (types, required fields, no other fields, the enum), and every `line` must be 1 or more.
  4. The SDK's `parsed_output` is `null` for a raw `json_schema` format (it parses only helper formats), so the module parses the JSON itself.
- **Errors** are told apart by the SDK's classes (an error's `name` is just "Error"). The order is timeout, connection, 401, 403, 404, 429, 400, other statuses and 5xx, then the SDK's own errors, then anything else. An abort gives `unchecked`, not `error`.
- **`READER_SCHEMA`** uses only `type`, `properties`, `required`, `additionalProperties: false`, `items`, `enum` and `description`, which the structured-outputs docs list as supported. The SDK applies its schema transform only inside its helpers, so this schema is sent exactly as written. Pieces carry both `text` and `expr` (every field is required), and the unused one is `''`.
- **`READER_VERSION`** is `1-` plus a hash of the model, max_tokens, betas, effort, `READER_SYSTEM` and `READER_SCHEMA`. Editing the prompt or the schema invalidates the cache by itself.

## The bundle (what Claude reads)

- **The file under review:** in `<file>` blocks. Each line is shown as its line number (padded to 6), a tab, and the line, the way `cat -n` shows lines, which Claude reads reliably.
  - Lines break at LF, CRLF and a lone CR, as in `model.js`, so the numbers match the SourceRef lines.
  - The CR and BOM are never shown. The block's attributes say `line-endings`, `bom` and `ends-with-line-break`, because a text file read at runtime keeps those.
  - A line in a file can't look like a closing tag, because every real line starts with a number.
- **A file of 120 KB or less** (raw bytes) is sent whole. A larger one is sent as regions:
  - each call ±60 lines;
  - each SourceRef in the same file ±10;
  - wrapper (`via`) lines and the lines of scanner issues about calls ±60;
  - regions are merged.
  - A large file with no regions is `skipped` (no request), with a message.
- **Definitions from other files:** in `<context>` blocks, with paths and real line numbers. They come from every SourceRef of every segment and model (each ±10 lines), every `via` entry (±60), and the whole file for `literal.kind: 'file'`.
- **`<first-reader>`:** the scanner's call lines, a call count when one line has several calls, and "a call to ask() from llm.py" for wrapper calls. The scanner's reading itself (its text, roles and slots) is never sent: Claude must read the code independently.
- **Read-only, and it refuses:**
  - a path outside the project, also through a link or junction;
  - a file that changed since the scan (its sha256 differs from `inventory.files`);
  - a file that can't be read;
  - text that isn't valid UTF-8 (decoded with `fatal: true`).

  Each refusal is an `error` for that file, and Claude is not asked.

## The comparison (compare.js)

- **Normalisation, the same on both sides:**
  - the scanner's placeholder and dynamic segments become value pieces;
  - adjacent text pieces merge and empty ones drop;
  - parts left with no pieces drop (an empty `system=""` doesn't count as a part).
- **Text must match exactly.** There is no Unicode or line-ending normalisation.
- **Values match** when their expressions are equal after removing all whitespace and any outer `${}` / `{}`, removed repeatedly (so `{{name}}` is `name`) and only when the braces wrap the whole expression.
- **A dynamic segment** matches one or more value pieces in the same position. It is solved as a small pattern match, so a dynamic segment next to a placeholder still leaves the placeholder its own value.
- **Pairing calls:**
  - a Claude line within ±3 lines of the scanner call's line range (line to endLine) can pair;
  - pairs that agree are taken first, then the closest line, then source order;
  - each call is used once.

## Deviations from SPEC.md, and why

1. **Parts are matched by order and role, read this way:**
   - Conversation parts pair in order: system, developer, user, assistant, tool, function, placeholder, `*`.
   - Named fields pair by role, in order within each role: instructions, template, prompt, description, CrewAI's role, goal and backstory, and so on.
   - Why: the order of separate fields is a convention, not something either reader can misread. The catalog's slot order and "instructions first" disagree for `audio.speech` (input, instructions), and CrewAI fields have no natural order. Conversation order is still strict, so a swapped user and assistant message is a mismatch.
2. **Role aliases.** Roles are compared after folding case and punctuation, and after aliases that follow the catalog's own role names:
   - human, ai, model, chatbot and `MessageRole.*`;
   - fields that hold the system prompt (system_prompt, system_instruction, preamble, global_instruction, state_modifier) → system;
   - contents, input, message, user_prompt → user;
   - additional_instructions → instructions;
   - handoff_description → description;
   - CrewAI's system_template, prompt_template and response_template, and LlamaIndex's context_prompt → template.

   `prompt` is not an alias, because it is a system prompt in LangGraph and a user turn in the Vercel AI SDK. `*` (a message list built at runtime) matches any role. Without the aliases, the same text would be a mismatch over its label alone.
3. **`reader-missed` is stricter than SPEC.** SPEC reports a Claude call only when no scanner call is within ±3 lines. This module reports every Claude call left unpaired: a second AI call on the line next to a found one is exactly what "never silently skip" is about. The exception is a Claude call within ±3 lines of a wrapper line (`via`) that the scanner reports at its call sites. The issue carries Claude's reading (`issue.reader2`), and its message adds "The scanner also flagged this line." when a scanner issue is near it.
4. **A scanner call Claude didn't list** is `mismatch` ("needs a look", `reader: null`, diff reason `missing-call`), plus the informational `reader-extra` issue. SPEC doesn't name the state. It can't be `verified`, and the owner's rule is "must match, or needs a look".
5. **AI files are** the files the prefilter marked `ai: true`, plus every file with a call site (wrapper call sites can be in files the prefilter didn't mark). A marked file where the scanner found nothing is still sent, so Claude can catch a call the scanner missed. This costs one request per such file.
6. **The cache key** holds what SPEC lists (the reader version, the file, its sha256, every definition file's sha256, the call ids), plus the sha256 of the request text. The entry stores Claude's reading, not the verdict, so a scanner change against an unchanged file is compared afresh.
   - Only valid readings are stored. Refusals and errors are retried next time.
   - An entry is written to a temporary file and renamed. A cache folder inside the project, or the project itself, is refused (with a warning), so nothing is ever written there.
7. **No key:** every call is `{ state: 'unchecked' }` with no per-call message, and `result.message` holds the one message SPEC gives. Cached readings are not used without a key, as SPEC says.
8. **`pending`** is never returned. The UI can set it while a check runs.
9. **The scanner's wrapper names** are added to the call-line hints, so Claude knows which `<context>` block to read. This shows structure, not text.

## What this module expects from the analyzers (to check once they exist)

- **`via[i].line`** should be the line of the call inside `via[i].function` that continues the chain: for the last entry, the AI call itself. The coverage rule in deviation 3 compares Claude's line with it (±3). If it is the `def` line instead, it still works for short wrappers. For long ones, Claude's listing of the AI call inside the wrapper becomes an informational `reader-missed` issue.
- **Placeholder `expr`:**
  - a `.format` or `%` field: the argument expression, as SPEC section 5 says and as READER_SYSTEM tells Claude;
  - a template variable: with or without its braces (both normalise the same);
  - a non-text content block: the block's source text.
- **Paths:** one spelling everywhere: `calls[].file`, `files[].path`, `SourceRef.file` and `via[].file`, relative to the root.
- **`files[].sha256`** must be `model.sha256` of the raw bytes. It is how a changed file is detected.

## Checks run

- **Unit tests:** `node --test test/unit/compare.test.js test/unit/verify.test.js` gives 90 tests, 0 failures. The whole unit glob gives 170 tests, 169 passing and 1 skipped (another member's symlink test, EPERM here).
- **The tests:**
  - use temp folders under the OS temp folder and delete them afterwards, even when a test fails;
  - check that nothing in the test project changed;
  - include a junction pointing outside the project, which was created and refused here.
- **Read-only dry run on `C:\Users\Ahsan\Desktop\jennie`,** run from the scratchpad with a fake client and no cache folder:
  - 37 JS files with CRLF line endings were bundled whole (up to about 107,000 characters each);
  - no bundle contained a CR, and the line counts were right;
  - jennie's `git status` was the same before and after, and its `.git/index` was not rewritten (its mtime is still 2026-10-15).
  - No scan was involved, since the analyzers aren't finished, so no prompts were compared.

## Open issues

- **Untested against the real model.** The prompt and schema have only been run against fakes. The first real run should be a manual check on a small project, with the owner's key.
- **`max_tokens` 32000** (as SPEC fixes it) includes thinking tokens at effort `high`. A large file with many long prompts may be cut off, which shows as "Claude's answer was cut off…". Raising it (Opus 5.5 streams up to 128K) is a SPEC decision.
- **The cache is never pruned.** The app could delete entries older than some days.
- **JS line numbers:** the TypeScript compiler counts U+2028 / U+2029 as line breaks, while `model.js` and this module don't. Lines after such a character in a JS file would be off by one. That only weakens pairing (±3), never text comparison.
- **Cost:** one Opus request per AI file whose text, definitions or calls changed.
