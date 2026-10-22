# JS / TS analyzer notes

Task: js (2026-10-16, resumed 2026-10-17). Owner of `src/core/js/**` and `test/unit/js-*.test.js`.

`analyzeJs(project, catalog, { onProgress, signal })` → `{ calls, issues, filesAnalyzed }` reads every AI-candidate `.js .jsx .mjs .cjs .ts .tsx .mts .cts` file with the TypeScript 6.0.3 compiler API (`ts.createSourceFile`, one ScriptKind per extension; no Program or type checker). It never writes and never runs project code.

## Files

| File | What it does |
|---|---|
| `index.js` | `analyzeJs`, the per-site reading (slots, model, CallSite building, SourceRefs), and the exports for `core/edit.js`. |
| `parse.js` | The loader: `parseJs`, `countJsErrors`, `syntaxErrors`, `isJsFile`, `languageOf`, `kindName`. |
| `workspace.js` | Read-only access through `project.read`, with parse and text caches. `normalizeRel`. |
| `calls.js` | The catalog matchers: methodChain, callee, construct, eventObject, httpHosts (and the HTTP client table), receiver checks, the AI-host warnings. |
| `resolve.js` | The evaluator: expressions to values and segments (every SPEC 5 rule). |
| `shapes.js` | Slot shapes: text, text-or-blocks, messages, text-or-parts, text-or-messages, text-or-list; LangChain message classes and template variables. |
| `scope.js` | Lexical scopes (var hoisting, block scopes, destructuring paths), writes, references, control flow around a statement. |
| `modules.js` | Module resolution (relative, extensions, index files, `.js`→`.ts`, tsconfig/jsconfig `paths`/`baseUrl`/`extends`) and export tables (ESM, CommonJS). |
| `wrappers.js` | Wrapper expansion (up to 4 levels). |
| `naming.js` | `CallSite.enclosing` and function names. |
| `escapes.js` | Exact ECMAScript decoding and encoding of string and template contents. |
| `strings.js` | Literal tokens, LiteralInfo decoding with steps, encoding, re-reading after an edit. |
| `tags.js` | Ports of dedent, ts-dedent, outdent and common-tags, one "family" per published behaviour. |
| `versions.js` | Which release of a tag package the project runs (node_modules, lockfiles, package.json). |
| `reasons.js` | The plain reasons for dynamic pieces. |

## For core/edit.js

All exported from `src/core/js` (index.js). Argument orders follow the Python helpers too, so either works.

- `parseJs(text, fileName)` (or `(fileName, text)`): the extension picks the dialect. Text without its BOM.
- `countJsErrors(sf)`: syntax errors, **including** legacy octal escapes (1487/1488). Compare before/after an edit, not against zero.
- `decodeLiteral(content, literal)` or `(literal, content)` → `{ ok, value }` / `{ ok: false, reason }`. `content` is the source text between `contentStart` and `contentEnd`.
- `encodeContent(value, literal)` or `(literal, value)` → `{ ok: true, content }` / `{ ok: false, code: 'CANNOT_ENCODE', reason, message }`. Every result is checked by decoding it again with every step, so `ok` means exact. Put `Buffer.from(content, 'utf8')` between `contentStart` and `contentEnd`.
- `findLiteralAt(sf, text, byteStart, byteEnd, bom?)` (file bytes, BOM counted when `bom` is true) or `findLiteralAt(sf, start, end)` (UTF-16). Returns `{ node, start, end` (the range asked for), `contentStart, contentEnd` (the token's), `chunk, quote, kind, contentStartByte, contentEndByte }` or null.
- `literalValue({ text, bom, fileName, literal })` or `literalValue(handle, text, literal)` → `{ ok, value, editable, reason?, readonlyReason? }`. Use it on the new text after splicing (with the literal's new `contentEnd`). It checks the token is still the same kind of literal, then decodes with every step.
  - **Several edits in one dedent-style template:** it reads every chunk of that template again from the new text, so two edits that are each fine but together change the common indent are caught. A chunk whose text did not change must still give its old text, otherwise it refuses ("the edit would change other text that dedent reshapes").

### LiteralInfo for JS

SPEC fields plus `js`, which is plain data and survives `core/index.js` (`plainCopy`, depth 8):

- `js.base`: how the content decodes. `'string'` (a `'...'` or `"..."` literal), `'cooked'` (a template chunk), `'raw'` (String.raw, or a tag family that reads `strings.raw`), `'file'` (a text file).
- `js.chunk`: `'whole' | 'head' | 'middle' | 'tail'`.
- `js.sub: true`: the range is part of the token (trimmed edges, text between LangChain variables).
- `js.steps`, applied in order after decoding:
  - `{ t: 'tag', tag, families, form: 'tag'|'call', options, items, at, post, versions, versionSource, chunkOf? }`: a dedent-style tag over the group of pieces (`items` holds every piece's readings, `post` every piece's result);
  - `{ t: 'trim', side }`;
  - `{ t: 'vars', format: 'f-string'|'mustache' }`: LangChain template text (f-string turns `{{` into `{`; a lone brace never decodes).
- `js.source`: the original content of a tagged chunk (for re-indenting new lines).
- `transforms`: the same steps by name: `'dedent'`, `'ts-dedent'`, `'outdent'`, `'stripIndent'`..., `'String.raw'`, `'trim'`, `'template-vars'`.

### Kind 'file' (a text file the code reads)

`decodeLiteral` and `encodeContent` are the identity, so the file's content becomes exactly `newValue`. **Deviation from SPEC 7 ("using the file's newline"):** Node's `readFileSync(p, 'utf8')` and Vite's `?raw` keep `\r\n`, so the runtime value of a CRLF file holds `\r\n`. Converting `\n` to `\r\n` would make the program send something other than `newValue`. To keep a CRLF file's line ends, the editor should send `\r\n` in `newValue` (the value it showed has them). A file with a BOM is read-only (Node keeps the BOM as U+FEFF in the string).

## Decisions

1. **Every `${expr}` is a placeholder**, including in String.raw and dedent-style tags (SPEC 5, corpus convention). The one exception is a parameter that a wrapper or helper expansion bound to a caller's value: the caller's text is shown (that is the point of wrapper expansion).
2. **Tag versions.** Each package changed behaviour between releases. `tags.js` keeps every published behaviour as a family; `versions.js` maps all 77 published releases to one (54 ported, 23 not). `versions.js` picks the versions:
   - an installed `node_modules/<pkg>/package.json`, then a lockfile (npm v1–v3, yarn v1 and berry, pnpm, bun.lock), then the `package.json` range;
   - **no evidence at all → the newest release** (what `npm install <pkg>` gives today), recorded as `versionSource: 'newest'` in the step. This is an assumption about the environment, made only when the scanned folder declares nothing. It matches corpus convention 16 and the second reader's likely reading.
   - All candidate families must agree on the text, otherwise the piece is dynamic ("depends on which version of dedent is installed"). A release whose behaviour is not ported (dedent 0.2.0/0.2.1, outdent < 0.4, common-tags < 1.4, newer than the table) is dynamic.
   - Bun projects (a bun lockfile) also run dedent 1.7.1+'s Bun branch.
3. **One assumption about runtime values**, the same one the Python analyzer makes: inside a dedent-style tag or at a `.trim()` edge, a value the code fills in is taken to be one non-blank line. Text the tag or trim then gives is exact for any such value; a known value that is not (a constant with a line break inside a dedent) makes the template dynamic.
4. **Values certainly strings.** `String(x)`, `x.toString()`, `.join()`, `.trim()`, `.toUpperCase()`... and `fs.readFileSync(p, 'utf8')` give strings even when their text is unknown, so `+` next to them is a concatenation: `fs.readFileSync(p, 'utf8') + q` is `⟦…⟧{{q}}` (corpus convention 15). Any other unknown `+` operand makes the whole sum dynamic (it may be addition).
5. **Promises.** An async helper's result, `fs.promises.readFile` and `import()` are promises; `await` unwraps them. A promise used as text is dynamic ("a Promise the code does not await").
6. **Depth.** SPEC's limit of 12 counts names followed (bindings, imports, helper calls). Expression nesting is separate, with a safety limit of 400; `a + b + c ...` is folded in a loop, so a 300-line concatenation reads fully. The first run counted every nesting level, so 13 concatenated literals or 5 chained constants already came out dynamic.
7. **Options objects that cannot be read as a whole** (a parameter, a function's result) give **one part** labelled with the container (`[*|arg0] {{params}}`, `[*|session] ⟦build()⟧`), not one part per slot. One part per slot showed `{{request}}` under every slot, and a false "saved in the OpenAI dashboard" piece. A parameter container keeps its wrapper link, so callers that pass an object literal are expanded slot by slot.
8. **Objects:** a member is dynamic when code may change *that* member (`X.key = ...`, `X.key.inner = ...`, `delete X.key`), or any member (a computed key, `Object.assign(X, ...)`, a method of X called, X passed to an unknown function or stored under another name). Changing `req.tools` no longer hides `req.instructions`.
   - Spreads: `...(c ? {} : { store })` cannot supply `instructions`, so it does not hide it; `...(c ? { instructions } : {})` makes it "depends on a condition".
9. **Arrays built by `push`:** only pushes that are straight-line statements of the declaring block, before the call. A change after the call that may still run first (the call is in a closure, or the change is in a loop, branch or function) makes the list one dynamic part. Handing the list to an AI SDK call or an HTTP client is a read; to any other function, a possible change.
10. **`p || undefined`, `p ?? null`, `p || ''`** on a parameter are a placeholder of that expression (the value, or nothing).
11. **TypeScript `declare`** (and `.d.ts`) declarations have no value in the code: dynamic, never `undefined`.
12. **CommonJS exports** written anywhere but a plain top-level statement (under an `if`, in a function, a computed key, `Object.assign(module.exports, ...)`) are dynamic. `exports.x` after `module.exports = ...` is not exported, as in Node. The `__esModule` flag of compiled TypeScript is ignored.
13. **Read-only text, with the reason:** a legacy octal escape (strict code rejects it), a file with a syntax error, a JSX attribute (no escapes there), a JSON import, a BOM text file, a number or boolean turned into text, text a tag computes from several literals (call form), trimmed text whose range cannot be narrowed.
14. **AI hosts.** A string literal that spells a catalog HTTP host gives one `possible-call` issue per host and file unless it is accounted for: the URL of a request that was read, an AI SDK client's configuration (`new OpenAI({ baseURL })`, `createOpenAI({ baseURL })`), or a WebSocket URL in a file whose realtime events were read. A WebSocket with no readable event gets its own message.
15. **Aliased imports** (`import { generateText as gen }`, `import { Experimental_Agent as Agent }`, `const { Agent } = require(...)`) are matched by the name they resolve to.
16. **Matcher-level `objectArg`** (`assistants.update(id, {...})`) and **`textRole`** (the role of plain text where messages are allowed, `user` unless the catalog says otherwise) follow the catalog's revised conventions. Frameworks the catalog lists as unsupported are reported by `core/index.js`; the analyzer no longer does it.
17. A message object (`new HumanMessage(...)`) in a list that a call reads is part of that call; if the call cannot read the list, the message is listed as its own call site, so its text stays visible.
18. **File paths:** a path anchored to the file (`__dirname`, `import.meta.dirname`, `new URL('./x', import.meta.url)`) is exact. A path relative to the folder the app runs in (a plain relative string, `process.cwd()`, `path.resolve('x')`) is looked up in the scanned folder and in the file's own folder, as the Python analyzer does for `open()`: if only one exists it is read; if both exist the read is dynamic ("could be one of several..., depending on the folder the app runs in"). An absolute path, or `${__dirname}x` with no separator, is dynamic.

## Deviations from SPEC.md

1. **Text files of kind `file`:** the content is exactly `newValue`, not converted to the file's newline (see above). Exact runtime text wins over line-end style.
2. **The tag version assumption** (decision 2) when the scanned folder declares no version.
3. **`.trim()` family** computed as a transform (`'trim'`), which SPEC's list does not name (corpus convention 17).
4. **Extra LiteralInfo field `js`** (plain data) for edit.js.
5. **Opaque options containers** make one part labelled with the container (decision 7), where SPEC's slot list would give one per slot.

## Testing

- `node --test test/unit/js-*.test.js`: 111 tests, all passing.
  - `js-strings`: every escape against V8 itself (sloppy-mode literals, tagged-template cooked/raw), a 2000-case random differential of template chunks, encoder round trips for both quotes and both newlines, String.raw refusals, the edit.js helpers in both argument orders.
  - `js-tags`: each family of each tag against **known outputs of the real published packages** (KNOWN, about 450 checks), call forms, options, outdent's `${outdent}`, semver and every lockfile format.
  - `js-analyze`, `js-calls`: analyzeJs end to end on in-memory projects with a small local catalog: one test per SPEC 5 rule, plus BOM + CRLF + emoji + CJK byte offsets and columns.
  - `js-edit`: for every literal kind and transform, tricky values are encoded, spliced into the bytes, re-parsed and re-read: the value comes back exactly, no byte outside the content range changes, the error count does not grow, refusals are CANNOT_ENCODE; plus the two-edits-in-one-dedent case, and a real `scanProject` inventory whose every editable text decodes from the file bytes and its `source.literal` (so the literal info survives core's normalisation).
  - `js-parse`: the loader, scopes, module resolution, export tables, names.
- **Ground truth for the tags** (scratchpad, not in the repo): the earlier run downloaded every published version of the four packages (`npm pack`, into the session scratchpad `pkgsrc/`).
  - `probes/harness-all.js` runs **each of the 54 ported releases** against the family `versions.js` maps it to, on random templates (tag form, with values) and strings (call form): 226,000 checks, 0 differences (2026-10-17).
  - `probes/harness-tags.js` (the first run's) also checks the template decoders against V8: 239,363 checks, 0 differences.
  - `js-probes/known-tags.js` produced KNOWN for the unit tests.
- `node test/run-corpus.js`: 148 cases, 148 passed (68 JS cases and the JS projects included).
- jennie (read-only CLI scan, output in the scratchpad): 27 calls in about 1 s. The JS readings were checked against the code by eye. Example: the meeting-notes call in `scripts/check-openai.js` reads, through the `createNotes` wrapper and the `buildNotesRequest` helper, the whole instructions constant and both input templates of `src/main/notes.js`, with every `${}` a placeholder. The remaining "unresolved" ones are prompts the code builds at runtime (`buildSession(...)`, `String(user)` in a loop) or calls that send no prompt (transcriptions without one, a tool-result event, test calls with `{}`).
- Speed: a synthetic 4,000-line file with 12,000 calls takes about 0.2 s.

## Fixed in the resumed run (2026-10-17)

- The 7 JS corpus failures left by the first run: no version declared (dedent_tags, common_tags), AI-host warnings on an SDK base URL and a realtime WebSocket (openai_compatible, openai_realtime_events), matcher-level objectArg (openai_assistants), a string-typed unknown before + (text_file_missing), an aliased construct (vercel_agent_instructions).
- Found by the new tests and the jennie scan:
  - `declare const x` read as the text "undefined";
  - `` `...`.trim() `` on one chunk lost editability (both edges were narrowed twice);
  - 13 concatenated literals, or 5 chained constants, hit the depth limit;
  - an options object from a parameter crashed the model-name lookup, and the call was lost (a read-error issue only);
  - a change to `req.tools` made `req.instructions` dynamic, and so did a spread that could not hold the key;
  - a list or object passed to `this.client.responses.create(...)` counted as possibly changed;
  - async helpers and `fs.promises.readFile` were read as text even when not awaited;
  - CommonJS exports written under an `if` (or with `Object.assign`) were read as plain values or as `undefined`;
  - a push to a list after the call, in code that may run first, was ignored;
  - `${__dirname}x` (no separator) was read as `x` inside the folder;
  - outdent with `${outdent}` not alone on its line;
  - the dedent encoder re-indented chunks around a `${}` with the wrong indent.

## Open points / heads-ups

- **Catalog:** OpenAI realtime `conversation.item.create` with a `function_call_output` item (a tool result, `output`) matches the entry but has no `item.content`, so it becomes an empty call plus an `unresolved-call` issue (jennie `fast-conversation.js:1804`). An `output` slot, or `requiresSlot`, would fit better.
- **Wrappers that are default exports** (`export default function (p) {...}`) keep their own call site; their importers are not expanded yet.
- **Two text segments of one literal in one prompt** (`SYSTEM + SYSTEM`) carry the same SourceRef; an editor should edit that literal once.
- **Node workspaces:** an import of a monorepo package by name (`@acme/prompts`) is treated as a package (dynamic), not followed into the workspace.
