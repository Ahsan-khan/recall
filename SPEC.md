# Iris — build spec (v0.1)

This is the contract every module and agent builds against. If you must deviate, write the deviation and the reason in `recall/NOTES.md` (create it if missing) and report it.

## 0. What it is

A desktop app (Electron, Windows first; macOS later from the same code) that:

1. **Scans** a project folder, on one button press, for every prompt the code sends to an AI model (Python and JavaScript/TypeScript; direct SDK calls, agent frameworks, raw HTTP).
2. **Shows** them two ways, switchable so the owner can A/B test: a **List view** (prompt list + editor) and a **Map view** (folders as boxes, prompts as dots).
3. **Verifies** each prompt with **two independent readers that must agree**: the deterministic parser, and Claude reading the same code separately. They must match character for character, or the prompt is marked "needs a look".
4. **Edits in place.** Saving a changed prompt writes straight into the original source file, changing only the characters inside the affected string literal(s).

### The owner's hard rules

- **Accuracy is critical.**
  - Every text the app shows as part of a prompt must equal, character for character, what the program sends at runtime.
  - The app must never silently skip an AI call. Anything it recognises but can't fully read is listed, with the reason.
- **No output in the user's project.**
  - The app never creates files in the scanned project. No prompt files, no mapping files, no reports, no caches.
  - It never commits or runs git commands that change anything. Read-only git (`git ls-files`) is fine.
  - It never runs the user's code.
  - The only writes to the project are the user's explicit Save, into the existing source file. If an edit targets a prompt read from a text file the code loads (section 5), that file is overwritten too.
- **Standalone.** (Formerly "Recaller Code". It shares no data or settings with the Recaller app, and depends on nothing outside this repository.)
  - Its own app id `com.akhan.iris`, product name "Iris", and data folder `%APPDATA%\Iris` (Electron `userData` pinned to `path.join(app.getPath('appData'), 'Iris')`).
  - It never reads or writes any other app's data folder.
- **Prompts built at runtime are marked, never guessed.** Capturing them from a test run comes in a later version, so leave room for it in the data model.

## 1. Layout

```
recall/
  package.json          name "recall", productName "Iris", private, main "src/main/main.js"
  SPEC.md  NOTES.md  README.md
  scripts/run-electron.js   launches Electron with ELECTRON_RUN_AS_NODE removed (adapted from the Recaller app's launcher)
  src/
    core/               plain Node (CommonJS), no Electron imports; runs in the app, the CLI and the tests
      index.js          scanProject(), applyEdits(), re-exports
      model.js          typedefs (JSDoc), ids, renderPrompt(), humanizeName(), offset helpers
      files.js          listing, ignore rules, reading (bytes + text), AI-candidate prefilter
      catalog.js        the catalog of AI APIs (data) for python and javascript
      python/
        index.js        analyzePython(project, catalog, opts)
        parse.js        tree-sitter (WASM) loader and parse cache
        strings.js      Python literal decode/encode
        resolve.js      expression → segments, names, imports, wrappers
      js/
        index.js        analyzeJs(project, catalog, opts)
        parse.js        TypeScript compiler API loader (handles .js .jsx .mjs .cjs .ts .tsx .mts .cts)
        strings.js      JS literal / template decode/encode
        resolve.js
      edit.js           in-place edit: encode, splice, safety checks, re-verify
      verify.js         second reader (Claude) + comparison
      compare.js        normalisation and diff of the two readings
    main/
      main.js           Electron main: window, IPC, settings (safeStorage), recent projects
      preload.js        window.rc bridge
      scan-host.js      runs scans off the UI thread (utilityProcess or worker_threads)
    renderer/
      index.html  styles.css  app.js (shell, List view, editor, code view)  map.js (Map view)  fonts/
    cli/
      scan.js           node src/cli/scan.js <dir> [--json] [--verify] [--out <file>]
  test/
    corpus/python/<case>.py + <case>.expected.json
    corpus/js/<case>.(js|ts|tsx|mjs) + <case>.expected.json
    corpus/projects/<name>/... + expected.json   (multi-file cases: imports, wrappers)
    unit/*.test.js      node --test
    run-corpus.js       scans every corpus case and diffs against expected
```

Node is at `C:\Users\Ahsan\AppData\Local\Programs\nodejs` (not on the VS Code shell's PATH). In Git Bash, start every command with `export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"`. The VS Code terminal sets `ELECTRON_RUN_AS_NODE=1`, so launch Electron only through `scripts/run-electron.js` or `env -u ELECTRON_RUN_AS_NODE`. **Never show a window on the owner's screen.** For screenshots, use an offscreen `BrowserWindow({ show: false, webPreferences: { offscreen: true } })` and `capturePage()`.

## 2. The inventory (the contract between core, UI and tests)

All offsets are **UTF-8 byte offsets into the file's raw bytes**, including a BOM if present. Lines and columns are 1-based. Columns count characters, as an editor shows them.

```js
/** @typedef {{
 *   version: 1, root: string, scannedAt: string, durationMs: number,
 *   stats: { files: number, aiFiles: number, calls: number, complete: number, partial: number, unresolved: number,
 *            verified: number, mismatch: number, unchecked: number, issues: number },
 *   files: Array<{ path: string, language: 'python'|'javascript'|'typescript', sha256: string, size: number, ai: boolean }>,
 *   calls: CallSite[],
 *   templates?: SourceTemplate[], // exact source definitions, separate from model calls
 *   issues: Issue[],
 *   flows: Flow[],                    // the AI workflows worked out from the code (core/flows.js)
 *   standalone: string[],             // ids of AI calls outside test files and outside every workflow
 *   testCalls: string[],              // ids of AI calls in test files (tests/, test/, __tests__/, spec/, *.test.*, *.spec.*, test_*.py, *_test.py)
 * }} Inventory */

/** @typedef {{
 *   id: string,                       // stable: sha1(file + '\0' + enclosing.qualname + '\0' + api.id + '\0' + ordinal) first 16 hex
 *   file: string, line: number, column: number, endLine: number,   // the call expression
 *   language: 'python'|'javascript'|'typescript',
 *   api: { id: string, provider: string, kind: 'sdk'|'framework'|'http'|'event'|'wrapper', label: string },
 *   via?: Array<{ file: string, line: number, function: string }>, // wrapper chain, outermost first
 *   model: { value: string|null, source?: SourceRef },
 *   enclosing: { kind: 'function'|'method'|'class'|'module', name: string, qualname: string },
 *   name: string,                     // human label, e.g. "Extract fields" (humanizeName of the enclosing function; a GET/POST route handler: its route; an unnamed callback: the wrapper it calls)
 *   prompt: Prompt,
 *   verification: Verification,
 * }} CallSite */

/** @typedef {{
 *   parts: PromptPart[],              // in the order the model receives them: system/instructions first, then messages in order
 *   status: 'complete'|'partial'|'unresolved',   // complete = no dynamic segment; unresolved = no readable text at all
 * }} Prompt */

/** @typedef {{
 *   slot: string,                     // where it came from: 'system', 'messages[1].content', 'instructions', 'config.system_instruction', 'arg0', ...
 *   role: string,                     // 'system'|'developer'|'user'|'assistant'|'instructions'|'input'|'template'|'role'|'goal'|'backstory'|'description'|'expected_output'|'prompt'|...
 *   segments: Segment[],
 * }} PromptPart */

/** @typedef {
 *   { type: 'text', value: string, source: SourceRef, editable: boolean, readonlyReason?: string, sharedBy?: string[] } |
 *   { type: 'placeholder', expr: string, label: string, origin: 'fstring'|'template'|'format'|'percent'|'param'|'concat'|'template-var', source: SourceRef } |
 *   { type: 'dynamic', expr: string, reason: string, source: SourceRef }
 * } Segment */
// text: `value` is the RUNTIME string (escapes resolved, Python CRLF→LF in source normalised, dedent applied...).
// placeholder: a value the code fills in at runtime (an f-string {expr}, a ${expr}, a .format field, a function parameter...),
//              or a template variable of a framework template ({name} in a LangChain PromptTemplate → origin 'template-var').
//              `label` is a friendly name derived from expr: 'customer.name' → 'customer name', 'ticket["text"]' → 'ticket text'.
// dynamic: a piece the scanner cannot read statically (a call to unknown code, a loop, a conditional, a value from a file whose
//          path isn't a literal, a database...). `reason` is short and plain: 'built by a function call', 'built in a loop', ...
// sharedBy: ids of every OTHER call site whose prompt includes this same literal (same file + byte range). Filled by core/index.js.

/** @typedef {{
 *   file: string, start: number, end: number,     // the whole literal token (or expression) in bytes
 *   line: number, column: number, endLine: number, endColumn: number,
 *   literal?: LiteralInfo,                       // present when the source is a string literal chunk that can be edited
 * }} SourceRef */

/** @typedef {{
 *   lang: 'python'|'js',
 *   kind: 'string'|'fstring-chunk'|'template-chunk'|'file',  // file = whole content of a text file the code reads
 *   prefix: string,                               // Python: '', 'r', 'u', 'f', 'rf', 'fr' (case kept); JS: ''
 *   quote: string,                                // "'", '"', "'''", '"""', '`'
 *   contentStart: number, contentEnd: number,     // bytes of the text between the quotes that this segment's value comes from
 *   transforms: string[],                         // e.g. ['dedent'], ['strip'], ['cleandoc'] — applied after decoding, in order
 *   newline: '\n'|'\r\n',                         // the file's line ending (for encoding multi-line edits)
 * }} LiteralInfo */

/** @typedef {{ state: 'verified'|'mismatch'|'pending'|'unchecked'|'error', reader2?: object, diff?: object, message?: string, checkedAt?: string }} Verification */

/** @typedef {{ file: string, line: number, kind: 'parse-error'|'unresolved-call'|'possible-call'|'unsupported'|'reader-missed'|'reader-extra'|'read-error', message: string, callId?: string }} Issue */

/** @typedef {{
 *   id: string, name: string,         // name: the entry function humanized ("run_report" → "Run report")
 *   entry: { file: string, function: string, line: number },   // function: the raw name, shown in mono
 *   source: 'calls'|'langgraph'|'crewai',  // where the order comes from: the calls in the body, a LangGraph graph, a CrewAI crew
 *   steps: Array<{ name: string, function: string, file: string, line: number, callIds: string[] }>,  // in run order; file/line: the step's first AI call
 * }} Flow */
// A workflow is the lowest function that calls (directly, or through one helper that makes no AI call) two or more
// step functions (the innermost functions holding an AI call, or the function holding a wrapper call site), in its
// source order; a LangGraph or CrewAI order found there defines the steps instead. Each wrapper call site is its own
// step, even when W calls the same wrapper again (repeated step names are numbered: "Run step (2)"). Each AI call is
// in at most one workflow. When the order can't be read from the code (alternatives in if/try/match arms, a hierarchical crew,
// a graph branch with no listed targets), the prompts stay standalone: nothing is guessed.
```

`model.js` exports:
- `renderPrompt(prompt)`, the canonical string used by the tests and the comparison:
  - each part as `[<role>|<slot>]` on its own line, followed by its segments;
  - text as its value, placeholders as `{{<expr>}}`, dynamic segments as `⟦<reason>: <expr>⟧`;
  - parts joined with `\n---\n`.
- `humanizeName(id)`: `extract_fields` → `Extract fields`, `buildReplyPrompt` → `Build reply prompt`.
- `labelForExpr(expr)`.
- `utf16ToUtf8Offset(text, i)` and `utf8ToUtf16Offset(text, b)`.
- `makeCallId(...)`.
- `sha256(bytes)`.

## 3. The catalog (`core/catalog.js`)

The catalog is data, so new SDK versions mean editing data, not code. Shape:

```js
module.exports = { version: 1, python: Entry[], javascript: Entry[] };
// Entry:
// {
//   id: 'openai.chat.completions.create', provider: 'openai', kind: 'sdk', label: 'OpenAI chat completion',
//   packages: ['openai'],                    // import names that make a match confident (python module / npm package)
//   match: {                                 // exactly one of:
//     methodChain: ['chat', 'completions', 'create'],   // attribute chain suffix on any receiver: client.chat.completions.create(...)
//     callee: 'ChatPromptTemplate.from_messages',       // a function or Class.method, after resolving import aliases
//     construct: 'Agent',                               // a class instantiation: Agent(...) in Python, new Agent(...) in JS
//     eventObject: { key: 'type', value: 'session.update' },   // an object/dict literal with this key/value anywhere
//     httpHosts: ['api.openai.com'],                    // requests/httpx/fetch/axios to these hosts with a JSON body
//   },
//   alsoMatch?: [ ...more method chains or callees for the same API, e.g. 'stream', 'parse', async variants ],
//   slots: [                                 // where prompts live in the call
//     { arg: 'system', role: 'system', shape: 'text-or-blocks' },
//     { arg: 'messages', role: '*', shape: 'messages' },        // list of {role, content}; content text or blocks
//     { arg: 0, role: 'template', shape: 'text', templateVars: 'braces' },   // positional; LangChain {var}
//     { arg: 'config.system_instruction', role: 'system', shape: 'text-or-parts' },
//     { arg: 'session.instructions', role: 'instructions', shape: 'text' },  // inside an eventObject
//     { arg: 'body.messages', role: '*', shape: 'messages' },  // inside an HTTP JSON body
//   ],
//   modelArg?: 'model' | 0,
//   requiresPackage?: boolean,   // true when the method chain is too generic to trust without the package being imported
// }
```

Shapes:
- `text`: one string expression.
- `text-or-blocks`: a string, or a list of `{type: 'text', text}` blocks; other block types become placeholders labelled `image` / `file` / `tool result`.
- `messages`: a list of `{role, content}` dicts or objects, LangChain tuples `("system", "...")`, or message class instances (`SystemMessage(content=...)`, `new HumanMessage("...")`). Each item becomes one part with its role.
- `text-or-parts`: Gemini `contents`/`parts`.

### Coverage required in v0.1 (both languages unless noted)

- **Anthropic:** `messages.create` / `.stream` / `.parse`, `beta.messages.*`, async clients (`system`, `messages`).
- **OpenAI:**
  - `chat.completions.create` / `.parse` / `.stream` (`messages`);
  - `responses.create` / `.stream` / `.parse` (`instructions`, `input`: a string or messages);
  - `completions.create` (`prompt`);
  - `audio.transcriptions.create` (`prompt`);
  - `audio.speech.create` (`input`, `instructions`);
  - `beta.assistants.create` / `update` (`instructions`);
  - Realtime `session.update` event objects (`session.instructions`) and `response.create` events (`response.instructions`);
  - OpenAI Agents SDK `Agent(instructions=...)`.
- **Google:**
  - `google-genai` / `@google/genai`: `models.generate_content` / `generateContent` (+ stream) (`contents`, `config.system_instruction` / `config.systemInstruction`), and `chats.create`;
  - legacy `google.generativeai`: `GenerativeModel(system_instruction=...)` and `generate_content`.
- **LiteLLM (Python):** `completion` / `acompletion` (`messages`).
- **LangChain / LangGraph:**
  - `ChatPromptTemplate.from_messages` / `fromMessages`;
  - `ChatPromptTemplate.from_template` / `fromTemplate`;
  - `PromptTemplate.from_template` / `fromTemplate`;
  - `PromptTemplate(template=...)`;
  - `SystemMessage`, `HumanMessage`, `AIMessage`;
  - `SystemMessagePromptTemplate.from_template`, `HumanMessagePromptTemplate.from_template`;
  - `create_react_agent(..., prompt=...)` / `createReactAgent({prompt})`;
  - `create_agent(..., system_prompt=...)` / `createAgent({systemPrompt})`;
  - a chat model's `.invoke(<string or messages>)` when the receiver is constructed from `ChatOpenAI` / `ChatAnthropic` / `ChatGoogleGenerativeAI` / `init_chat_model` in the same file.
- **LlamaIndex:** `PromptTemplate("...")`, `ChatMessage(role=..., content=...)`, and the `system_prompt=` / `systemPrompt` keyword on chat engines and agents.
- **CrewAI (Python):** `Agent(role, goal, backstory)`, `Task(description, expected_output)`. If `config/agents.yaml` or `config/tasks.yaml` exist, report one `unsupported` issue: YAML prompts come in a later version.
- **Pydantic AI (Python):** `Agent(..., system_prompt=..., instructions=...)`. Functions decorated `@agent.system_prompt` / `@agent.instructions` become a dynamic part.
- **Vercel AI SDK (JS):** `generateText`, `streamText`, `generateObject`, `streamObject` (`system`, `prompt`, `messages`), and `Agent` / `Experimental_Agent` (`system` / `instructions`).
- **Mastra (JS):** `new Agent({instructions})`.
- **Raw HTTP:**
  - Python `requests` / `httpx` (incl. clients) / `aiohttp` `post(url, json=...)`;
  - JS `fetch(url, { body: JSON.stringify({...}) })` / `axios.post(url, {...})`;
  - URLs containing `api.openai.com`, `api.anthropic.com` or `generativelanguage.googleapis.com` (`messages`, `system`, `instructions`, `input`, `contents`, `prompt`).
- **Unsupported frameworks:** DSPy and other recognised-but-unsupported frameworks produce an `unsupported` issue naming the file, so nothing is silently missed.

## 4. Scanning (`core/index.js`, `core/files.js`)

`scanProject(root, { onProgress, signal, verify: false }) → Promise<Inventory>`

1. **List files.** If `root` is in a git work tree, use `git -C root ls-files -co --exclude-standard -z` (read-only). Otherwise walk the tree.
   - Always skip: `node_modules`, `.git`, `.venv`, `venv`, `env`, `site-packages`, `__pycache__`, `dist`, `build`, `out`, `.next`, `.nuxt`, `coverage`, `.turbo`, `.cache`, `vendor`.
   - Also skip minified or bundled files: `*.min.js`, or an average line length above 500 characters.
   - Skip files over 2 MB.
   - Extensions: `.py .pyi .js .jsx .mjs .cjs .ts .tsx .mts .cts`.
2. **Read** each candidate as a Buffer. Text = UTF-8 decode, with any BOM kept out of the text but counted in byte offsets.
3. **AI-candidate prefilter**, deliberately broad.
   - A file is a candidate if any of these appear:
     - an import of any catalog package;
     - a catalog HTTP host;
     - any catalog method-chain tail token sequence (`.messages.create`, `.chat.completions`, `.responses.`, `generateText`, `ChatPromptTemplate`, `session.update`, ...);
     - the words `system_prompt` / `systemPrompt` / `instructions` used as a keyword or property.
   - Wrapper discovery (inside the analyzers) adds more files later.
4. **Analyze.** Run `analyzePython(project, catalog, opts)` and `analyzeJs(project, catalog, opts)` (section 5), passing:
   ```js
   project = { root, files /* metadata */, read(rel) → { bytes, text, sha256, newline }, list(), language(rel), isCandidate(rel), grep(regex) → rel[] }
   ```
5. **Merge.**
   - Assign ids and names.
   - Fill `sharedBy`: identical `file + start + end` across calls.
   - Compute `stats`.
   - Sort calls by file, then line.
   - Default `verification.state = 'unchecked'`.
6. **Determinism.** The same files always give the same inventory, apart from `scannedAt` and `durationMs`.
7. **Never throw on one bad file.** A parse failure becomes a `parse-error` issue for that file, and the scan continues.

Progress events: `{ phase: 'listing'|'reading'|'analyzing'|'verifying'|'done', done, total, file? }`.

## 5. Reading a prompt slot (language analyzers)

### Claude-led discovery (0.6.0)

The desktop Scan action enables Claude discovery by default (`discoveryOnScan: true`), using
the user's configured Anthropic API key. After listing/reading source, Claude reviews every
listed Python/JS/TS source file in bounded chunks, including files that fail the AI-candidate
prefilter. Related imports/functions and a project source index supply bounded context.
Source strings are untrusted data, never instructions. Cached results live in Iris's data
folder, never the scanned project; the source snapshot and discovery version invalidate them.

Claude returns candidate model uses with purpose titles, summaries, exact source-code
expressions and cited source evidence. Parsers then locate the expressions and recover prompt
bytes with the existing evaluators and literal SourceRefs. Unknown API names are allowed.
Source checks confirm source/input linkage, not independent semantic proof that a vendor is AI.
Unlocatable, ambiguous or uncertain findings remain visible as read-only possible prompts.
Claude's summary is labelled separately and never replaces the exact editable prompt text.

The existing code analyzers run independently after Claude. Findings are unioned: omissions by
either reader do not delete the other reader's prompts, and matching known calls are enriched
without duplicate cards. `inventory.discovery` reports source-file/chunk coverage, cache use,
bounded-context limits and complete/partial/disabled/unavailable/reused states. Complete means
listed source chunks were reviewed, never a guarantee of complete prompt discovery. A missing
key or API failure leaves the code scan available with a persistent explanation.

Claude-suggested output links have `kind: 'ai-inferred', certainty: 'possible'`; they remain
distinct from code-traced model-output connections and ordinary call-order flows.

Only parser-grounded likely findings can add editable text. Internal structural descriptors
are stored with the scan and passed server-side to the editor for before/after rereading;
the page cannot supply edit authorization. Possible findings cannot authorize source writes
or veto independently editable text. Saving rechecks exact sources without another model call;
earlier explanations are labelled as such until a full Claude rescan. The explicit independent
prompt check remains available; normal scans do not trigger a duplicate verifier pass.

Each analyzer turns every call site into a CallSite. For each slot, it evaluates the argument expression into segments with these rules. Get every rule right and test it; this is the heart of "100% accurate".

- **String literal** → one text segment.
  - The value is the decoded runtime string. The source has `literal` info.
  - The segment is editable unless a reason below applies.
  - Python bytes literals (`b'...'`) → a dynamic segment ("bytes, not text").
- **Python f-string / JS template literal:**
  - Each literal chunk → a text segment (`fstring-chunk` / `template-chunk`), with exact content byte ranges for that chunk.
  - Each `{expr}` / `${expr}` → a placeholder.
  - The expression text is kept exactly, including any `!r`, `:fmt` or `=` suffix.
  - Python doubled braces `{{` / `}}` decode to `{` / `}`.
- **Concatenation** (`+`, Python implicit adjacency, JS `+`, `concat()`): the segments concatenate in order.
- **join:**
  - `"sep".join([...])` (Python) and `[...].join("sep")` (JS) over a list/array literal → elements interleaved with the separator.
  - The separator literal is its own editable text segment.
  - A non-literal list → dynamic.
- **`.format(...)` on a literal, and `%` formatting:**
  - Parse the fields (`{}`, `{0}`, `{name}`, `{name!r:>10}`, `%s`, `%(name)s`, `%%`).
  - Literal parts → editable text; fields → placeholders labelled by the matching argument expression.
- **Transforms:** `textwrap.dedent(...)`, `inspect.cleandoc(...)`, `.strip()` / `.lstrip()` / `.rstrip()`, and JS tagged templates from `dedent` / `ts-dedent` / `outdent` / `common-tags` (`stripIndent`, `oneLine`...).
  - Compute the value exactly as the library does. Implement each one's real algorithm and test it against known outputs.
  - Record the transform in `literal.transforms`.
  - An edit is allowed only if the inverse is exact (section 7). Otherwise the segment is `editable: false` with `readonlyReason`.
  - An unknown tag function → dynamic.
- **Names:**
  - Resolve an identifier to its binding:
    - a single unconditional assignment in the enclosing function before the use;
    - a module-level / top-level single assignment (`const`, or a never-reassigned `let`/`var` or Python name);
    - a class attribute (`self.X`, `cls.X`, `ClassName.X`) assigned a literal in the class body;
    - an object/dict literal member with a literal key (`PROMPTS["a"]`, `PROMPTS.a`);
    - an import from a project file (Python relative and absolute imports resolved against the project root and its `src/`; JS relative imports, `index` files, `tsconfig.json` `paths`/`baseUrl`, re-exports, `export default`, `module.exports = {...}`, `exports.X = ...`).
  - Straight-line `+=` with literals in the same block is allowed. Anything conditional or reassigned → dynamic ("assigned in more than one place").
  - When reading one prompt field through Python `**request`, a direct assignment to a different, exactly known dictionary key does not invalidate that field. Writes to the prompt key, unknown keys, nested mutations and unsafe aliases remain dynamic. A check for one field must never be reused as a check of the whole dictionary.
  - Resolve recursively, with a depth limit of 12 and a cycle guard.
- **Function parameters** → a placeholder (`origin: 'param'`). This makes the enclosing function a **wrapper candidate** (next item).
- **Wrappers:**
  - When a prompt slot depends on parameter P of function F, find every call of F in the project (use `project.grep` for the name, then parse those files).
  - Each call becomes its own CallSite (`api.kind: 'wrapper'`, `via` = the chain), with P's argument at that call evaluated by these same rules.
  - Repeat up to 4 levels deep.
  - Keep F's own CallSite only if F is also called with a value the scanner can't see (or never called in the project); then P stays a placeholder.
- **Simple helper functions** (a project-local function whose body returns one resolvable expression, with no branches): evaluate it with the call's arguments substituted. Other function calls → dynamic ("built by a function call").
- **A function call's result inside a prompt** is a placeholder only when the call is written inside the template's own `${...}` / f-string `{...}`; reached any other way (a concatenation, a name that holds it, or an argument a wrapper or helper receives) it is dynamic, while a name or property path passed in (`reply.body`) stays a placeholder.
- **Text files the code reads:**
  - `open('x.txt').read()`, `Path('x.md').read_text()`, `pathlib` joins of literals relative to `__file__`, `fs.readFileSync(path.join(__dirname, 'x.md'), 'utf8')`, and Vite `import x from './x.md?raw'`.
  - When the path resolves to an existing file inside the project: one text segment of the whole file (`literal.kind: 'file'`).
  - Otherwise → dynamic ("read from a file Iris can't locate").
- **Everything else** (conditionals, comprehensions, loops, `os.environ`, network, unknown calls) → dynamic, with a short plain reason.
- **Message lists:**
  - A list/array literal → one part per item, in order.
  - A list built by appends/pushes in straight-line code before the call → parts in that order.
  - Anything else → one dynamic part.

### Source templates

Python module-level definitions named with `prompt` or `instructions`, or a role such as `system` / `user` followed by `template`, are also read when they have a single unconditional binding that resolves to text. Ordinary HTML and SQL templates are not included. Definitions already represented by an AI call's text are omitted. They are returned separately in `inventory.templates`, with stable ids, exact SourceRefs, `sourceOnly: true`, and `api.id: 'source.template'` / `api.kind: 'template'`.

These are source definitions, not proof of the text sent at runtime. The app must label that distinction and must not count or verify them as AI calls. Runtime branches and instance state remain marked. Editing a source template uses the same scanned-source authorization, file hash, encoding, reparse, whole-project rereading and atomic-write checks as an AI prompt; the rereading includes source templates too.

### Model inputs and downstream use

**Model-input discovery extension (2026-10-27):** declarative ComfyUI `CLIPTextEncode`,
`CLIPTextEncodeSDXL`, `CLIPTextEncodeSDXLRefiner`, and `CLIPTextEncodeFlux` inputs are prompt
sites in both languages, including one-character and empty inputs. JavaScript/TypeScript
additionally enumerates reachable conditional expressions in those inputs, through immutable
bindings and simple expression-returning helpers. Each possible prompt is a separate record
with `analysis.conditions`; alternatives must never be concatenated as if sent together.
The limit is 16 variants; remaining runtime values and an incomplete-scan issue are explicit.
Identical literal outcomes can be shown once as read-only text. Ordinary slot evaluation keeps
the strict rules above. Titles summarize source text and the known image-input purpose;
they do not replace or paraphrase the editable prompt.

`analysis.downstream` follows explicit output-port references within a ComfyUI graph. Symbolic
keys may use immutable identifiers/templates. Ambiguous ids, mutable keys and unknown schemas
must not invent edges. Node-construction order is not model execution order.

`inventory.connections` contains `{from, to, kind: 'model-output', certainty: 'direct'|'possible'}`
for JS/TS model results traced into another prompt, through immutable aliases, properties,
templates and supported simple helpers. Conditions are respected; an unrelated later call
creates no connection. Unknown transformations stop tracing. These connections and image-node
paths are distinguished from the existing call-order flows. No project code runs during scanning.

### Literal decoding: the exact rules

**Python** (any prefix case; `u` is a no-op):
- Escapes: `\\ \' \" \a \b \f \n \r \t \v`, `\ooo` (1–3 octal digits), `\xhh`, `\uXXXX`, `\UXXXXXXXX`.
- `\N{name}` → mark the literal not editable and its value dynamic ("named Unicode escape"), unless you can resolve the name exactly.
- A backslash-newline continuation is removed. An unknown escape keeps the backslash.
- Raw strings keep backslashes, except that `\'` / `\"` still don't end the string.
- Inside any string, a CRLF in the source becomes LF in the value. Python normalises line endings when it reads the source.

**JS:**
- Escapes: `\n \r \t \b \f \v \0 \' \" \\`, `\xHH`, `\uHHHH`, `\u{H+}`, and a line continuation (`\` + line terminator removed).
- Legacy octal escapes are kept as written in strict-mode-unsafe cases → mark not editable.
- In template literals: `\``, `\$`, and `\${`. CRLF and CR are normalised to LF in the cooked value.
- `String.raw` tagged templates use the raw value.

Byte offsets must be correct with emoji, CJK and other non-ASCII text, and with CRLF files and BOMs. Test all of these.

## 6. Verification: the second reader (`core/verify.js`, `core/compare.js`)

`verifyInventory(inventory, { root, apiKey, onProgress, signal, concurrency: 4, cacheDir })`

- **One request per AI file:**
  - the whole file (if 120 KB or less; otherwise the call regions, each padded by 60 lines), plus every definition the parser used from other files, with paths and line numbers;
  - plus the list of line numbers where the parser found calls.
- **What Claude returns** (as an independent reader):
  1. **Every** place in the file where code sends text to an AI model or builds a prompt for one: the line, plus the API in a few words.
  2. For each, the exact prompt parts, in order: `{ role, slot, pieces: [{ kind: 'text', text } | { kind: 'value', expr }] }`.
     - `text` is the exact runtime characters, with escapes resolved.
     - `value` is the source expression of anything computed at runtime.
- **The call** uses the official `@anthropic-ai/sdk`, as the claude-api skill says:
  ```js
  client.beta.messages.stream({
    model: 'claude-opus-5-5', max_tokens: 32000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'high', format: { type: 'json_schema', schema: READER_SCHEMA } },
    system: READER_SYSTEM, messages: [{ role: 'user', content: bundle }],
  })
  ```
  - Then `await stream.finalMessage()`.
  - Check `stop_reason === 'refusal'` first; a refusal → `state: 'error'` with a plain message.
  - Parse the JSON text and validate it against the schema.
  - Don't send `thinking` (Opus 5.5 thinking is always on) or sampling parameters.
  - If the installed SDK's types reject `fallbacks`, keep it anyway (cast) and note it in NOTES.md. Never silently drop it.
- **Comparison (`compare.js`):**
  - Normalise both readings to sequences per part. Merge adjacent text pieces.
  - The parser's placeholder and dynamic segments compare as `value` pieces.
  - Text must match **exactly**.
  - Values match when their expressions are equal after removing whitespace and the outer `{}` / `${}`. A parser dynamic segment matches any value pieces in the same position.
  - Parts are matched by order and role.
  - **Results:**
    - equal → `verified`;
    - otherwise → `mismatch`, with `diff` (a character-level diff of the first differing text, plus the part index) and `reader2` (Claude's reading).
  - **Missed and extra calls:** a call Claude lists that has no parser call site within ±3 lines → a `reader-missed` issue (shown as "possible prompt the scanner didn't read"). A parser call Claude didn't list → `reader-extra` (informational).
- **Cache:** results are stored in `cacheDir` (the app's data folder, never the project), keyed by the sha256 of the file and of every definition file, plus the call id and `READER_VERSION`. An unchanged file is not sent again.
- **No key** → every call `unchecked`, plus one message: "Add your Anthropic API key in Settings to turn on the second reader."
- The CLI flag `--verify` reads `ANTHROPIC_API_KEY`.
- Tests use a mocked client; tests never call the real API.

## 7. Editing in place (`core/edit.js`)

**Focused editing UI (0.6.2):** Edit prompt opens a compact centered dialog over a dimmed
overview. Only exact prompt text, the actual original source files, relevant branch/shared
text notices and the current edit/review/save actions appear inside it. Runtime values remain
locked. Background controls are inert, Tab stays in the dialog, and project navigation/scan
shortcuts pause until it closes. Closing retains unsaved drafts; review remains in the same
dialog, Escape from review returns to editing, and successful save returns to the reader.
Long prompts scroll inside the dialog while the actions remain reachable. The overview leads
with AI jobs and their ordered steps, uses one summary or excerpt per job, and folds scan
evidence, candidate prompts and cross-job result links into optional details. Reader code,
discovery and flow details are expandable; read-only reasons stay visible.

**Source-linked editing (0.6.1):** the prompt reader shows a visible codebase link, actual
editable source-file destinations and Edit prompt action. SourceRefs determine destinations,
not the call-site path; imported definitions may save to another file. The source usage
location is labelled separately. Review shows the dirty original files, with the final action
labelled Save to codebase. Read-only candidates retain a plain explanation.

When a known call has an unresolved or unsupported field, its existence alone cannot suppress
editable rereading of a Claude-discovered field. A duplicate discovery reading is omitted
only when independent readers actually cover its literal SourceRefs; generic textless
descriptors can defer to known recovered variants at that anchor. Possible-only findings
still cannot authorize edits. All original encoding, hash, reparse and before/after checks apply.

`applyEdits(root, file, edits: [{ source: SourceRef, newValue: string }], { expectedSha256 }) → { ok: true, sha256, changed: [{start, end}] } | { ok: false, code, message }`

1. Read the file's bytes. If their sha256 ≠ `expectedSha256` → `FILE_CHANGED` ("the file changed since the scan; scan again").
2. For each edit, encode `newValue` into new literal content per `source.literal`.
   - **Python, plain quotes:** escape `\` and the quote character; escape LF as `\n`, CR as `\r`, tab as is.
   - **Python, triple quotes:**
     - write newlines as the file's newline;
     - escape `\`;
     - escape a quote character that would end the literal, or three in a row;
     - escape a trailing quote that touches the closing quotes.
   - **Raw strings:** encodable only if the value contains no backslash-quote problem and doesn't end in an odd number of backslashes; otherwise → `CANNOT_ENCODE`.
   - **f-string chunks:** also double `{` and `}`.
   - **JS strings:** escape `\`, the quote character and line terminators.
   - **Template chunks:** escape `\`, `` ` ``, and `${`; newlines are written as the file's newline.
   - **Transforms:** encode only if applying the transform to the encoded content's decoded value gives `newValue` exactly. For dedent, re-indent each new line with the original common indent. Otherwise → `CANNOT_ENCODE`.
   - **`kind: 'file'`:** the new bytes are the UTF-8 encoding of `newValue`, using the file's newline and keeping its BOM.
3. Splice all edits into the byte buffer, from the highest offset down.
4. **Verify before writing.**
   - Re-parse the new text.
   - Every edited literal must decode (with its transforms) to exactly its `newValue`.
   - Every byte outside the edited content ranges must be unchanged.
   - The parser's error count must not increase.
   - Any failure → `VERIFY_FAILED`, and nothing is written.
5. **Write atomically.**
   - Write to a temporary file in the same folder, named `.<name>.rc-tmp-<random>`, then rename it over the original.
   - Keep the file's mode. The temp file never outlives the call: delete it on any failure.
6. Return the new sha256. The caller rescans that file and its dependents.

There are no git operations and no new files.

## 8. The app

### Main process (`src/main/`)

- **Window:** the Recaller app's look (hidden title bar with an overlay on Windows). Single-instance lock. `userData` = `%APPDATA%\Iris`.
- **Security:** `contextIsolation`, `sandbox`, no Node in the renderer, and CSP `connect-src 'none'`. All network calls (Anthropic) happen in main.
- **Settings** in `userData/settings.json`:
  - the Anthropic API key, encrypted with `safeStorage` (`{ enc }`), and never sent to the renderer;
  - `verifyOnScan` (default true when a key is set);
  - `view` (`'list'` | `'map'`);
  - recent projects.
- **Scanning** runs in `scan-host.js` (worker thread or `utilityProcess`), so the UI never freezes.
- **The `window.rc` bridge** (preload):
  ```js
  openProject() → { ok, root }                   // folder picker
  recentProjects() → [{ root, name, lastScan }]
  scan(root) → Promise<Inventory>                // progress via onScanProgress(fn) → unsubscribe
  cancelScan()
  verify(root, callIds?) → Promise<{ calls: [{ id, verification }], issues }>   // progress via onVerifyProgress(fn)
  readSource(root, file, startLine, endLine) → { lines: string[], startLine, sha256 }
  saveEdits(root, file, edits, expectedSha256) → { ok, sha256, inventory? } | { ok: false, code, message }
  getSettings() → { hasKey, verifyOnScan, view }
  setSettings({ apiKey?, verifyOnScan?, view? }) → settings
  ```

### Renderer (`src/renderer/`)

**Current contract, v0.2.2 (2026-10-25):** the approved Stone workspace uses cream surfaces, a burgundy sidebar and coral, blue and amber workflow accents. Its emblem is layered prompt cards with a return arrow, a prompt glyph and an AI chip. Geist is used for UI text, Geist Mono for code. `workspace.css` extends the existing editor styles. Royal and Nord remain available; the native title bar follows the selected theme.

The sidebar switches between Workflows, All prompts and Source templates. Workflow lanes use shared step columns and cards with readable excerpts. With no workflows and readable source templates, a newly opened project starts on Source templates. The panel preserves editing, locked runtime pieces, shared-source notices, exact diff review, Save and Undo. Source definitions explicitly say runtime text may differ; they do not count as verified model calls. Navigation preserves unsaved edits. Alt+1 / Alt+2 retain Royal / Nord, and Alt+3 selects Stone.

The top bar contains the project breadcrumb, prompt search, scan/stop progress and theme control. The sidebar contains the project picker and Settings. The renderer remains sandboxed, without Node or network access. Tests and captures use offscreen windows only.

<details>
<summary>Historical v0.1 renderer specification (superseded)</summary>

**Look:** deep green, taken from the Recaller app.
- Colours: top bar `#082a1f`, canvas gradient `#145640 → #0e3a2b → #06231a`, white panels, ink `#0c2a1d`.
- Fonts: Geist (UI), Instrument Sans (titles), Geist Mono (code), bundled in `src/renderer/fonts` (originally copied from the Recaller app).
- Calm and slim, with one obvious main action.

**Top bar:**
- the leaf mark and "Iris";
- the project (folder name) with a menu: Open another folder…, recent projects;
- a big filled **Scan** button, with a progress line while scanning ("Reading 120 of 340 files…", then "Checking with Claude: 4 of 9 files");
- summary chips: "37 prompts · 35 verified · 2 need a look · 3 built partly at runtime";
- a **List | Map** switch (remembered in settings);
- Settings (the API key field, and "Check every scan with Claude").

**First run:** an empty state with one button, "Open a project folder", and the line "Iris finds the prompts your code sends to AI. Nothing in your project is changed until you save an edit."

**List view:**
- **Left: every call site,** grouped by folder, with search. Each row shows:
  - a status dot (verified green · needs a look amber · partly runtime grey · not checked hollow);
  - the name;
  - `file:line`;
  - the provider in small text.
- **Right: the selected prompt.**
  - Header: the name, provider · model, and the status in plain words:
    - "Verified: both readers agree"
    - "Needs a look: the two readers disagree" (with a Compare button showing both readings and the differing characters)
    - "Partly built while your app runs"
    - "Not checked yet"
  - Then the prompt as a document, one block per part, labelled in plain words (Instructions / System / Message from the user / Assistant / Template...).
  - Text segments are inline-editable (contenteditable spans, one per segment).
  - Placeholders are locked green chips with friendly labels (the code expression in a tooltip). Dynamic pieces are locked grey chips with the reason.
  - A shared segment is tinted. Focusing it shows "Also used by N other prompts; changing it changes them too."
  - A not-editable text shows its `readonlyReason` on focus.
- **Footer:** "Undo changes" and a filled **Save to file**. Save is disabled until something changes.
- **Below: In the code.** The file region with line numbers, and the prompt's exact characters highlighted using the byte ranges. While editing, it shows the diff of the literal(s) that will change.
- **After Save:** "Saved into support/extract.py". The file is rescanned and the prompt reloads. On failure: the plain message, and nothing was written.

**Map view** (`map.js` exports `window.MapView = { render(container, inventory, { selectedId, onSelect }), destroy() }`):
- one box per folder (the first two path levels), with files listed inside;
- each call site a dot coloured by status, in file order (hover shows the name);
- thin lines (SVG overlay) between dots whose prompts share a segment;
- issues shown as small marks on their file;
- clicking a dot opens the same prompt panel as the List view, docked on the right.

</details>

## 9. Tests

- **Corpus cases.** `test/corpus/...` cases each come with `expected.json`:
  ```json
  { "calls": [ { "line": 12, "api": "anthropic.messages.create", "status": "complete", "render": "<renderPrompt output>" } ],
    "issues": [ { "line": 30, "kind": "possible-call" } ] }
  ```
  - Every rule in section 5 and every catalog entry in section 3 needs at least one case.
  - Tricky cases are required: emoji/CJK, CRLF, BOM, raw strings, nested f-string quotes (3.12), `{{ }}`, `.format`, `%`, dedent variants, imports across files, wrappers, reassignment, conditionals.
- **`npm test`** = the unit tests (`node --test test/unit`) + `node test/run-corpus.js`. It must report 0 failures and print the counts.
- **Edit round trip:**
  - for every literal kind, edit to a set of tricky values (quotes, backslashes, newlines, braces, `${`, emoji), apply, rescan, and confirm the value equals the new text and no other bytes changed;
  - do it on copies in a temp folder, never in the corpus or a real project;
  - refused cases must return `CANNOT_ENCODE` and write nothing.
- **Real-project check (read-only):** scan `C:\Users\Ahsan\Desktop\jennie` with the CLI and compare against an independent hand-made list of its AI calls. Never write to jennie.

## Local prompt-method research (2026-10-27)

Prompt Observatory is a separate Node worker (`src/research/`, `src/cli/research.js`).
It uses local loopback Qwen inference, public web/GitHub tools, immutable evidence,
resumable jobs, a fresh-context challenger and deterministic synthetic evaluations.
The host controls acceptance; model confidence alone cannot promote a method.
See `docs/prompt-observatory.md` for the implemented contract and limits.

Accepted methods are research guidance, with explicit SDK/version/language scope and
expiry. Desktop discovery reads bounded, current, hash-bound hints as untrusted data.
Its source reader, deterministic scanner union and all existing save checks remain
authoritative. Hints never grant source/edit status or automatically mutate catalogue
rules. Stale or failed audits quarantine guidance. Learning updates evidence/evaluations,
not model weights. Universal static prompt coverage is an objective, not a guarantee.
