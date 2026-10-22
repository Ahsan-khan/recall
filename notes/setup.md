# Setup notes

Task: setup (2026-10-16). Owner of `package.json`, `package-lock.json`, `README.md`, `scripts/run-electron.js`, `src/renderer/fonts/` and this file.

Everything below was checked by running throwaway probes from the scratchpad against `recall/node_modules`, in plain Node 24.22.0 and inside Electron 44.4.5 (main process, a `worker_threads` Worker, and a `utilityProcess`). No window was shown and no network call was made.

## What was done

1. `package.json`: name `recall`, productName `Recall`, version `0.1.0`, `private`, main `src/main/main.js`, scripts `start`, `test` and `scan`. I also added `description`, `author` and `build.appId` = `com.akhan.recall` (SPEC §0). electron-builder is not installed; packaging comes later.
2. Installed with exact pins (`--save-exact`). Lockfile v3.

   | Package | Pinned | Notes |
   |---|---|---|
   | `electron` (dev) | 44.4.5 | Reused the cached `%LOCALAPPDATA%\electron\Cache\…\electron-v44.4.5-win32-x64.zip` (extracted in 1.5 s, no download). Bundles Node 24.21.0, Chrome 152.0.7977.130. |
   | `typescript` | 6.0.3 | Newest 6.x. npm `latest` is 7.0.2, the Go port without the JS compiler API, so it was not used. Last 5.x is 5.9.3. |
   | `web-tree-sitter` | 0.27.1 | Latest. Runtime ABI range 13–15. |
   | `tree-sitter-python` | 0.25.0 | Latest. Its bundled `tree-sitter-python.wasm` loads in web-tree-sitter 0.27.1: ABI 15, metadata 0.25.0. No fallback grammar package was needed. |
   | `@anthropic-ai/sdk` | 0.135.0 | Latest (published 2026-10-15). Brings `@opentelemetry/api`, `standardwebhooks` and `json-schema-to-ts` (all pure JS). `zod` is an optional peer and is not installed. |

3. Probes: tree-sitter, TypeScript and SDK (results below).
4. `scripts/run-electron.js`: adapted from Recaller's (details below).
5. Fonts: every `.woff2` and `*-LICENSE.txt` copied from the Recaller app's `src/renderer/fonts`, checksums identical.
6. Folders `src/core/python`, `src/core/js`, `src/main`, `src/cli`, `test/unit`, `test/corpus` (each with a `.gitkeep`), plus `src/renderer` (holds `fonts/`) and `notes/`.

## Deviations, and why

1. **`npm test` uses a glob:** `node --test "test/unit/**/*.test.js" && node test/run-corpus.js`, instead of `node --test test/unit && …`.
   - On Node 22 and later (this PC has 24.22.0), `node --test <folder>` no longer searches the folder. It tries to load `test/unit` as a module and fails with `Cannot find module …\test\unit`, even when test files exist. I checked this.
   - The glob form is the one Recaller uses. It:
     - finds `*.test.js` in subfolders;
     - does not run helper files;
     - works through npm's default cmd.exe shell;
     - prints `tests 0` and exits 0 when there are no tests yet.
   - Name unit test files `*.test.js`.
2. **Installed with `--ignore-scripts`.**
   - The only install script in the tree is `tree-sitter-python`'s `node-gyp-build`. It test-loads a native addon (`prebuilds/<platform>/tree-sitter-python.node`) that we never use; we only read the `.wasm`.
   - Electron 44 has no install script any more (see the Electron section).
   - A later plain `npm install` or `npm ci` will run that script. It finds the bundled win32-x64 / darwin-arm64 prebuild, so it should succeed without a compiler.
3. **All Recaller fonts were copied,** as the task said. SPEC uses only Geist, Geist Mono and Instrument Sans. Inter, Manrope, Onest, Plus Jakarta Sans, Sora and Space Grotesk are unused and can be dropped before packaging.
4. SPEC §1 says deviations go in `NOTES.md`. The task assigned this file to setup, so they are here (and in the setup report).

No deviation was needed for `fallbacks`. The SDK's types accept `fallbacks: 'default'` (see the SDK section).

## Python: web-tree-sitter loader (verified; copy as is)

```js
'use strict';

const fs = require('node:fs');
const { Parser, Language } = require('web-tree-sitter');

let pythonLanguage = null;

/**
 * Loads the web-tree-sitter runtime and the Python grammar, once per process or worker.
 * @returns {Promise<import('web-tree-sitter').Language>}
 */
function loadPython() {
  if (!pythonLanguage) {
    pythonLanguage = (async () => {
      const runtime = fs.readFileSync(require.resolve('web-tree-sitter/web-tree-sitter.wasm'));
      await Parser.init({ wasmBinary: runtime });
      const grammar = fs.readFileSync(require.resolve('tree-sitter-python/tree-sitter-python.wasm'));
      return Language.load(grammar);
    })();
  }
  return pythonLanguage;
}

/**
 * Parses Python source text (BOM already removed). Node startIndex/endIndex and
 * startPosition/endPosition.column are UTF-16 code units into `text`; rows are 0-based.
 * The caller must call tree.delete() when finished with the tree.
 * @param {string} text
 * @returns {Promise<import('web-tree-sitter').Tree>}
 */
async function parsePython(text) {
  const language = await loadPython();
  const parser = new Parser();
  try {
    parser.setLanguage(language);
    const tree = parser.parse(text);
    if (!tree) throw new Error('tree-sitter returned no tree');
    return tree;
  } finally {
    parser.delete();
  }
}

/**
 * Counts ERROR and MISSING nodes (the "parser error count" for edit checks).
 * @param {import('web-tree-sitter').Node} node
 * @returns {number}
 */
function countPythonErrors(node) {
  let count = node.isError || node.isMissing ? 1 : 0;
  for (let i = 0; i < node.childCount; i++) count += countPythonErrors(node.child(i));
  return count;
}
```

- `require('web-tree-sitter')` picks the CommonJS build (`web-tree-sitter.cjs`) through the package's `exports` map.
- `Parser.init({ wasmBinary })` hands the runtime bytes over directly, so no file-locating logic runs. The default `Parser.init()` also works in plain Node.
- `Language.load` also accepts a path string. Bytes are used because they work the same in Node, Electron main, workers, utility processes and (later) an asar.
- A second `Parser.init()` call is harmless in 0.27.1: earlier `Language` and `Tree` objects keep working. It is memoised anyway.
- Deleting the parser right after `parse()` is fine. The tree stays valid; this was verified in all four contexts.
- Speed: 20 parses of a 225,000-character file took 756 ms in total. Memory stays flat with `tree.delete()`.

### Index units: UTF-16, not UTF-8 (verified)

- **`startIndex`/`endIndex` are UTF-16 code units into the JS string passed to `parse()`.**
  - On a sample with emoji and CJK, `src.slice(startIndex, endIndex) === node.text` held for all 15 string nodes.
  - Slicing the UTF-8 Buffer matched only the 3 strings before the first emoji.
  - Example: the string `"implicit"` after `"😀😀"` has startIndex 183. Its UTF-8 byte offset is 193.
- **Columns are UTF-16 code units too, 0-based; rows are 0-based.** On `e = "😀😀" "implicit"`, the column is 11. The UTF-8 byte column would be 15 and the code-point column 9.
- The d.ts says "Parse a slice of UTF8 text". That is wrong: the binding writes the input with `stringToUTF16` and converts back in C.
- So every SourceRef offset needs `utf16ToUtf8Offset(text, i)`, plus 3 when the file has a BOM (the text excludes the BOM; SPEC §2).

### Node shapes in tree-sitter-python 0.25.0

- `string` = `string_start` + (`string_content` | `interpolation`)* + `string_end`.
  - `string_start` holds the prefix and the opening quote(s), with the prefix's case kept: `"`, `f"`, `rb'`, `"""`, `f'''`, `R"`, `Rb"`, `F"`, `fR"`, `u"`, `t"`.
  - **An empty literal (`""`, `""""""`) and `f"{a}"` have no `string_content` node.** Take the content range from `string_start.endIndex` to `string_end.startIndex`, not from `string_content` nodes.
- `escape_sequence` nodes are **children of `string_content`**, in plain strings and f-strings alike.
  - They cover `\n`, `\t`, `\"`, `\xhh`, octal `\101`, `é`, `\U0001F600`, `\N{EM DASH}`, and a backslash-newline continuation (one node).
  - An unknown escape (`\q`) is **not** an escape node; it is just content.
- Raw strings (`r`, `R`, `rb`, `rf`, `fR`…) have **no** `escape_sequence` nodes. `\"` stays inside the content.
- f-string `{{` / `}}` are `escape_interpolation` nodes inside `string_content`.
- `interpolation` has the fields `expression`, `type_conversion` (`!r`) and `format_specifier`.
  - `format_specifier` starts at the colon (`:>10`, `:{w}.{p}`).
  - In `{n=}`, the `=` is inside the interpolation's text.
- Implicit concatenation is a `concatenated_string` with `string` children.
- A bytes literal is a `string` with `b` in `string_start`. Check the prefix.
- **t-strings (PEP 750, `t"…"`) parse exactly like f-strings, with `t"` in `string_start`.** At runtime they are `Template` objects, not `str`, so never treat one as prompt text.
- PEP 701 (Python 3.12) forms all parse with 0 errors:
  - nested same quotes, `f"{d["key"]}"`;
  - nested f-strings, `f"{f"{n}"}"`;
  - multi-line expressions;
  - a backslash in an expression, `f"{"\n".join(a)}"`;
  - a comment in an expression.
- A raw newline inside a one-line `f"…"` gives `hasError`, as Python would.
- A leading U+FEFF parses with no error (it is skipped). SPEC strips the BOM before parsing anyway.
- **CRLF:** `string_content` keeps `\r\n` exactly as in the source, so the analyzer must normalise CRLF to LF in Python values (SPEC §5).
- Errors: use `rootNode.hasError`, or count `isError || isMissing`. `def f(:` gives 1 MISSING `)`.

## JS/TS: TypeScript compiler API loader (verified; copy as is)

```js
'use strict';

const ts = require('typescript');

const SCRIPT_KINDS = {
  '.js': ts.ScriptKind.JS, '.jsx': ts.ScriptKind.JSX, '.mjs': ts.ScriptKind.JS, '.cjs': ts.ScriptKind.JS,
  '.ts': ts.ScriptKind.TS, '.tsx': ts.ScriptKind.TSX, '.mts': ts.ScriptKind.TS, '.cts': ts.ScriptKind.TS,
};

/**
 * Parses JS/TS source text (BOM already removed). node.getStart(sf), node.getEnd() and
 * sf.getLineAndCharacterOfPosition() are UTF-16 code units into `text`; lines are 0-based.
 * @param {string} fileName  its extension picks the dialect (.js .jsx .mjs .cjs .ts .tsx .mts .cts)
 * @param {string} text
 * @returns {import('typescript').SourceFile}
 */
function parseJs(fileName, text) {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, SCRIPT_KINDS[ext]);
}

/**
 * Syntax error count for edit checks. parseDiagnostics is internal (not in typescript.d.ts)
 * but present in the pinned 6.0.3.
 * @param {import('typescript').SourceFile} sf
 * @returns {number}
 */
function countJsErrors(sf) {
  return sf.parseDiagnostics.length;
}
```

- `ts.version` is `6.0.3`. `createSourceFile`, `createProgram` and `createLanguageService` are all present.
- **Positions are UTF-16 code units.**
  - `node.getStart(sf)` excludes leading trivia; `node.pos` includes it. `node.getEnd()` is the end.
  - `sf.getLineAndCharacterOfPosition(p)` gives a 0-based line and a 0-based UTF-16 character.
- **Literal content ranges** (verified):

  | Node | Spans | Content range |
  |---|---|---|
  | `StringLiteral` | the quotes and what is between them | `[getStart() + 1, getEnd() - 1]` |
  | `NoSubstitutionTemplateLiteral` | backtick to backtick | `[getStart() + 1, getEnd() - 1]` |
  | `TemplateHead` | the backtick to after `${` | `[getStart() + 1, getEnd() - 2]` |
  | `TemplateMiddle` | `}` to after `${` | `[getStart() + 1, getEnd() - 2]` |
  | `TemplateTail` | `}` to after the backtick | `[getStart() + 1, getEnd() - 1]` |

  A `TemplateSpan` holds `.expression` and `.literal` (a `TemplateMiddle` or `TemplateTail`).
- `.text` is the cooked value; `.rawText` is the raw value.
  - Examples: `\${not}` is cooked to `${not}`, `` \` `` to `` ` ``, and `\u{1F600}` to `😀`.
  - For `String.raw`, use `rawText`: the head's cooked text is `raw d `, its raw text `raw \d `.
- **CRLF in templates:** the cooked `.text` normalises CRLF to LF, but **`.rawText` keeps `\r\n`** (TS 6.0.3).
  - ECMAScript's raw value (what `String.raw` returns) also normalises CRLF and CR to LF.
  - So for `String.raw`, normalise `rawText` yourself.
- **Legacy octal and `\8`:**
  - TS cooks `'\101'` to `A`, `'\8'` to `8` and `'\01'` to `\u0001`.
  - It reports parse diagnostics 1487 / 1488 in **both** `.js` and `.ts`. `'\0'` on its own gets no diagnostic.
  - Mark such literals not editable (SPEC §5).
- **Syntax errors:** use `sf.parseDiagnostics.length`.
  - It is internal and not in `typescript.d.ts`, but present at runtime. The public alternative is `program.getSyntacticDiagnostics(sf)`.
  - Diagnostics 1487 / 1488 count here too, so compare counts before and after an edit, not against zero.
- **Script kinds:**
  - Use the local map above. `ts.getScriptKindFromFileName` exists but is internal.
  - JSX parses with 0 diagnostics in `.js`, `.jsx`, `.mjs`, `.cjs` and `.tsx`. It gives diagnostics in `.ts`, `.mts` and `.cts`, as TypeScript itself does.
- `ts.SyntaxKind[n]` can return a marker alias (for example `FirstTemplateToken`). For debug names, build a map that keeps the first name for each value.
- **tsconfig:**
  - `ts.parseConfigFileTextToJson('tsconfig.json', text)` handles comments and trailing commas.
  - `ts.parseJsonConfigFileContent(json, host, dir)` returns `options.baseUrl` (absolute) and `options.paths`, with no deprecation error from that call in 6.0.3.
  - I did not check what a full `ts.Program` reports for options that TS 6 deprecates.

## Anthropic SDK (verified with a fake fetch; no network)

```js
const { Anthropic } = require('@anthropic-ai/sdk');   // same object as require('@anthropic-ai/sdk').default

const client = new Anthropic({ apiKey });             // tests: new Anthropic({ apiKey: 'test', fetch: fakeFetch, maxRetries: 0 })
const stream = client.beta.messages.stream({          // returns a BetaMessageStream synchronously; the request starts now
  model: 'claude-opus-5-5', max_tokens: 32000,
  betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
  output_config: { effort: 'high', format: { type: 'json_schema', schema: READER_SCHEMA } },
  system: READER_SYSTEM, messages: [{ role: 'user', content: bundle }],
}, { signal });
const message = await stream.finalMessage();          // rejects with typed errors
if (message.stop_reason === 'refusal') { /* state 'error'; message.stop_details = { type, category, explanation } */ }
const textBlock = message.content.find((b) => b.type === 'text');   // content[0] is a thinking block on Opus 5.5
const reading = JSON.parse(textBlock.text);           // parsed_output is null here: parse it yourself
```

- **The request this sends** (captured):
  - `POST https://api.anthropic.com/v1/messages?beta=true`;
  - header `anthropic-beta: server-side-fallback-2026-07-01`, plus `x-api-key` and `anthropic-version: 2023-06-01`;
  - body keys `model, max_tokens, fallbacks, output_config, system, messages, stream`;
  - `fallbacks: "default"`, `stream: true`, and no `betas` in the body.
- **Types accept every field, so no cast is needed:**
  - `BetaFallbacksParam = Array<BetaFallbackParam> | 'default'`;
  - `BetaOutputConfig { effort?: 'low'|'medium'|'high'|'xhigh'|'max', format?: BetaJSONOutputFormat }`;
  - `BetaJSONOutputFormat { type: 'json_schema', schema }`;
  - the `AnthropicBeta` union includes `'server-side-fallback-2026-07-01'`.
- **Where the types live:**
  - `node_modules/@anthropic-ai/sdk/resources/beta/messages/messages.d.ts`: `fallbacks` (about line 6980), `BetaOutputConfig` (about 4562), `BetaJSONOutputFormat` (about 4006) and `stream()` (line 58);
  - `node_modules/@anthropic-ai/sdk/lib/BetaMessageStream.d.ts`: `finalMessage()`, `finalText()`, `abort()`, `done()`;
  - `node_modules/@anthropic-ai/sdk/resources/beta/beta.d.ts`: `AnthropicBeta`.
- **Errors:**
  - An HTTP 400 rejects with `Anthropic.BadRequestError`, which is `instanceof Anthropic.APIError` and has `.status` 400.
  - An abort through `signal` rejects with `Anthropic.APIUserAbortError`.
  - The error classes are named exports (checked: `APIError`, `BadRequestError`, `AuthenticationError`, `RateLimitError`, `APIConnectionError`, `APIConnectionTimeoutError`, `APIUserAbortError`, `InternalServerError`). `Anthropic.APIError` and `Anthropic.BadRequestError` are also statics on the class, and they are the same objects.
- **Defaults:** `maxRetries` is 2, so set it to 0 in tests. Timeouts are in milliseconds.
- **A fake stream for tests:** pass `fetch` in the client options and return SSE.

  ```js
  const sse = (events) => new Response(new ReadableStream({ start(c) {
    c.enqueue(new TextEncoder().encode(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')));
    c.close();
  } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  // events, in order:
  // { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens, output_tokens } } }
  // { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }
  // { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }
  // { type: 'content_block_stop', index: 0 }
  // { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }
  // { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '{"calls":[]}' } }
  // { type: 'content_block_stop', index: 1 }
  // { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens } }
  //   (for a refusal: stop_reason 'refusal' plus stop_details: { type: 'refusal', category, explanation })
  // { type: 'message_stop' }
  ```

## Electron and `scripts/run-electron.js`

- **Electron 44 has no postinstall.**
  - `require('electron')` downloads the binary on first use when `dist/` is missing (it spawns `install.js`).
  - `node node_modules/electron/install.js` does the same ahead of time. Here it reused the cache.
  - Recaller's lockfile entry is the same (no `hasInstallScript`).
- **`run-electron.js` keeps Recaller's behaviour**: it removes `ELECTRON_RUN_AS_NODE`, sets cwd to `recall/`, and passes the arguments through. It adds:
  - removing every case-spelling of `ELECTRON_RUN_AS_NODE` (Windows variable names are case-insensitive);
  - exiting 1 when Electron is killed by a signal (Recaller's exited 0);
  - plain messages when the binary is missing or fails to start.
- Verified with a windowless probe: `ELECTRON_RUN_AS_NODE` was absent in the child and `process.type` was `browser`.
- **For throwaway Electron scripts,** call `app.setPath('userData', <scratch dir>)` before `ready`. Otherwise Chromium writes a profile to `%APPDATA%\Electron`.

## Fonts

Recaller's `@font-face` rules (in that app's `src/renderer/styles.css`):

- lines 1–23: Geist latin and latin-ext, with unicode ranges, and Geist Mono;
- lines 49–56: Instrument Sans.

All three are Latin-only subsets, so CJK and emoji in prompts fall back to system fonts. Give each font stack fallbacks; Recaller's mono stack is `"Geist Mono", "Cascadia Mono", Consolas, ui-monospace, monospace`. `GEIST-LICENSE.txt` (OFL, The Geist Project Authors) covers Geist Mono too.

## Heads-ups for other members

1. **Offsets:** both parsers give UTF-16 positions, while SPEC wants UTF-8 bytes. Calling `Buffer.byteLength(text.slice(0, i))` for every node is O(n²) over a file. Build a prefix table, or convert in one sorted pass.
2. **Invalid UTF-8:** if a file's bytes aren't valid UTF-8, decoding inserts U+FFFD and every byte offset after that point is wrong. Decode with `new TextDecoder('utf-8', { fatal: true })`, and turn a failure into a `read-error` issue with no edits allowed.
3. **Columns:** both engines count UTF-16 units (an emoji counts as 2). SPEC says "columns count characters, as an editor shows them", so `model.js` should decide whether to convert to code points.
4. **Packaging:** `tree-sitter-python` is a runtime dependency only for its `.wasm`, but it ships a `binding.gyp`. electron-builder's native rebuild would try to compile it. At packaging time, set `"npmRebuild": false`, or copy the `.wasm` into the app and drop the package.
5. **`npm test`** fails until `test/run-corpus.js` exists (another member's file). The unit half already passes with 0 tests.
6. **Python `\N{name}`** is a normal `escape_sequence` node. SPEC says to mark it dynamic unless the name can be resolved exactly.

## Packaging and install (2026-10-21)

- `npm run icon` renders `build/icon.png`, Recaller's green tile with a `{ }` mark, in a hidden window.
- `npm run dist` builds `dist/Recall Setup <version>.exe`, a one-click per-user NSIS installer with desktop and Start menu shortcuts. `npm run pack` builds only `dist/win-unpacked/`. electron-builder is pinned to 26.15.3, the same version as Recaller.
- Settings:
  - `asar: false`, because the scan runs in a worker thread that reads the tree-sitter wasm files;
  - `npmRebuild: false`, because tree-sitter-python's native addon is never used;
  - fixtures, tests, source maps and tree-sitter-python's C sources are left out.
- The app installs to `%LOCALAPPDATA%\Programs\recall\`. Its data lives in `%APPDATA%\Recall`.
- The installer is unsigned, so Avast/SmartScreen may block it the first time. Allow it, or add an exception for `dist\`.
- The build sometimes fails partway on this PC (it can even try Wine). Delete `dist/win-unpacked*` and build again.
- **Startup fix:** `main.js` used `!module.parent` to decide whether to start. A packaged app loads its entry script with a parent module, so the installed app ran with no window. It now uses `require.main === module`.
