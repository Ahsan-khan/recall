# fix-core notes

Owner of: `src/core`, `src/cli`, `test/`.

## Recovery on 2026-10-21

A fix-core run at 01:42 to 01:53 on 2026-10-21 was cut off in the middle of writing files. Every file it
(and the app fixer) wrote in the last seconds was left as all NUL bytes:

- mine: `src/core/js/calls.js` and `src/core/js/resolve.js`;
- not mine (app fixer): `src/main/tests/save-checks.test.js`, `src/renderer/fixtures/fake-rc.js`,
  `src/renderer/fixtures/renderer.test.js`, `src/renderer/fixtures/sample-inventory.js`.

That run had copied `src/core`, `src/cli` and `test` to the scratchpad at 01:42 (`fix-core/orig`) and made
most of its `resolve.js` changes with small patch scripts that survived (`ed2`, `ed3`, `ed4`, `ed6`). I rebuilt
`resolve.js` as the 01:42 copy plus those four patches, and put back the 01:42 `calls.js` (its one patch,
`ed5`, was zeroed too). About 5.5 KB of `resolve.js` edits made another way were lost; everything they
covered is redone below and checked by the tests. `wrappers.js` and `naming.js` (written at 01:44) were intact.

## JS/TS fixes

Each has a test in `test/unit/fix-core-js.test.js` (helper: `test/helpers/scan-temp.js`, which scans a temp
folder with the real `scanProject`), and the adversarial corpus cases now pass.

1. **Method wrappers through a helper that sets a member** (`svc.client = new OpenAI(...)`): a simple
   helper's body may now contain `local.name = value;` writes to a const/let declared earlier in it. The
   change rules mark that member as changed (so `svc.client` is dynamic) and the object's other members,
   the class methods, stay readable. A member replaced on the instance (`svc.ask = ...`) is not the class's.
2. **A method's own call site is kept when one of its calls has an untraceable receiver** (`obj.ask(...)` on
   a parameter), with a `possible-call` issue at that call naming the method and where its prompt is listed.
   (Done by the interrupted run; kept.)
3. **`var` inside a block** (`if (x) { var g = '...'; }`) is read only from later in that same block and
   function; elsewhere it "depends on a condition". A `var` in a `for` header is "built in a loop".
4. **Number operators** `- * / % **` fold on two known numbers (not BigInts).
5. **Object-literal helpers** (`PROMPT_BUILDERS.summarize(doc)`): calling a member that cannot reach the object
   through `this` (an arrow, or a method that never uses `this`) no longer counts as changing the object.
6. **Changes from other files**: a module-level object or class exported from its file is also checked in
   every project file that imports it (named, default, namespace, `require`, destructured). Objects exported
   without a variable (`exports.X = {...}`, `module.exports = { X: {...} }`, `export default {...}`) get a
   stand-in binding per (file, export name) so the same rules apply, including writes in their own file.
7. **Static fields** written outside the class (`Grader.RUBRIC = ...`): the class name was looked up from the
   class itself (its inner binding); it is now looked up from outside.
8. **SDK methods written as element access** (`completions['create']`, `` [`create`] ``) are matched.
9. **HTTP URLs** are read with their own rule: `${}` and `+` follow values exactly, constants are followed,
   `new URL(path, base)` is evaluated with Node's WHATWG `URL`, and an axios instance's `baseURL` is joined
   the way axios's `combineURLs` does (catalog field `baseUrl` on the axios.create client). A path known
   only at runtime is never taken to be the base host (`new URL(path, BASE)` stays unread, and the host
   literal gets its `possible-call` issue).
10. **A whole request object passed in** (`client.responses.create(request)` with `request` a parameter) is a
    dynamic piece ("passed in whole, so its prompt parts are known only where the caller builds it"), not a
    `{{request}}` placeholder that made the call look complete. It keeps its tie to the parameter, so a
    caller that builds the object is read part by part. `test/unit/js-calls.test.js` pinned the old reading;
    I changed that expectation (the finding shows it was wrong).
11. **A wrapper that changes the object or array it is given** (`o.prompt = ...`, `msgs.push(...)`,
    `Object.assign(o, ...)`, `delete`, passing it to unknown code) was read as the caller's literal: the pushed
    message was dropped and the old text shown. Found while testing item 10. The bound value is now tied
    to the parameter binding and checked like a const (pushes in straight-line code are added in order).
12. **Curried arrows** (`(fields) => async () => send({ ...fields })`): the wrapper expansion uses the
    innermost function around the call whose parameter the prompt depends on.
13. **Constructor qualname**: `Meetings.constructor.run`, not `Meetings.Meetings.run`
    (`test/unit/js-parse.test.js` updated).
14. **Untraceable method calls** are grouped: one `possible-call` per file and method ("These 28 calls (lines
    ...) may call OpenAIServices.speak ..."), and the message names the call site that keeps the placeholders.
    AI SDK chains (`this.client.responses.create`), platform globals (`speechSynthesis.speak`) and functions
    stored in object literals (`{ create: ... }`, a name too common to point anywhere) raise no issue; the
    function's own call site is still kept.
15. **A destructuring function that may change one member** (`respond({ ..., signal })` passing `signal` on)
    marks only that member as changed, not the whole object. **A method called on a member**
    (`plain.svc.respond(...)`) no longer counts as changing `plain.svc` when the member is a class instance or a
    client (it still does for an array or a plain object). Together these fix jennie's 12 `respond` test calls.
16. **Monorepo packages** imported by name are followed when the root package.json `workspaces` (or
    pnpm-workspace.yaml) lists the package's folder and its entry (`exports['.']`, else `main`/`module`, else
    `index`) is a source file in the project. Built entries (dist/...), entries that differ by condition
    (import vs require, main vs module) and two packages of one name are not followed.
17. **LangChain JS templates are checked whole**, as the Python analyzer does: a variable or an f-string `{{`/`}}`
    that runs across pieces, an unreadable template, or a value filled in at runtime next to template braces
    (after it for f-string, anywhere for mustache) makes the part one dynamic piece (which keeps its parameter
    ties, so wrapper callers are read again). A `${}` whose text is known is read as that text. The mustache
    reader now tokenizes as mustache.js does (a tag runs from `{{` to the next `}}`).

## Python fixes

1. **Decorated wrappers**: a function with a decorator not known to pass calls through unchanged is not
   expanded; its own call site stays (its callers run the decorator's function).
2. **Lambdas bound to a name** (`ask = lambda q: ...`) are wrappers like functions.
3. **SDK methods used as values**: an alias that is only ever called (`create = client.messages.create`,
   `self._complete = ...` in `__init__`) is read at each call; any other use (`asyncio.to_thread(...)`,
   `pool.submit(...)`, `functools.partial(...)`, an alias passed on) is an `unresolved-call` issue at the line
   of the call it is handed to.
4. **Config objects**: class decorators are resolved through imports (`@dc` is `dataclasses.dataclass`).
   NamedTuple, attrs, pydantic dataclasses, a dataclass with `__post_init__`, a pydantic model with validators or
   its own `__init__`, and any unrecognised class decorator make instance fields "set when the object is created,
   by code Recall does not follow". `setattr(self, ...)` and `object.__setattr__(self, ...)` count as
   writes. A class whose base comes from a package may set attributes from the constructor's arguments.
5. **Star imports** follow Python's order: the last binding wins; two star imports that export a name make it
   "assigned in more than one place"; a star import after a binding rebinds it; a module outside the project
   (or an unreadable `__all__`) "may" bind any name; names re-exported through nested star imports are found.
6. **`ClassName.X` / `cls.X`** check writes to the class object anywhere in the project (`cls.X = ...` in a
   classmethod, `ClassName.X += ...`, setattr). Writes on instances do not change the class attribute.
7. **Package before module**: `prompts/__init__.py` wins over `prompts.py` (CPython's FileFinder order).
8. **`self.method()`** where a project subclass redefines the method: dynamic ("may be replaced by a subclass
   method"); an object made with a known class is looked up on that class.
9. **Mutable defaults** (`history=[]`, `dict()`, `deque()`...) that the function changes are dynamic: the
   object is made once and shared by every call.
10. **`open()` / `read_text()` without `encoding=`** of a file with any non-ASCII byte is dynamic: Python decodes
    with the locale's encoding (cp1252 on this PC). This changes the assumption in notes/python.md, as the
    finding recommended under the never-guess rule; `test/unit/python-analyze.test.js` updated.
11. **`str.replace(..., count=...)`** (and any keyword or splat) is dynamic.
12. **A classmethod** reached through its class or an instance gets that class as `cls`.
13. **(str, Enum) members** joined with `+` or `join` are their value text; `str()` and `format()` stay values.
14. **`from . import tone`** in a package's own `__init__.py` is the submodule (unless bound earlier there).
15. **Import roots**: also the folder above the importing file's top package, and each ancestor folder with
    pyproject.toml, setup.cfg or setup.py (plus its src/). Scanning test/corpus/projects as one folder now gives
    py-wrappers' and py-src-layout's own results. A name found from two roots is still ambiguous.
16. **A raw line break inside a one-line string** is a parse error (CPython rejects it; tree-sitter does not),
    so the file gets its `parse-error` issue and its prompts are read-only; it also counts in the edit check.
17. **A method call on a receiver the scanner cannot trace** (`self.interpreter.pick_app(command)`) gets a
    `possible-call` issue naming the method and where its prompt is listed.
18. **`str.join` / `str.format` called on a string** only read their arguments (a class tuple joined in a
    classmethod was dynamic).
19. **`f(*args)`** may fill keyword prompt arguments too (the catalog does not record keyword-only parameters):
    a dynamic part, never an empty prompt.
20. **Module-level calls are named after the variable** they are assigned to (`writer = Agent(...)` is
    "Writer", not "Crew"); JS does the same for `const x = new Agent(...)`.

## Core, catalog and edit

- **No `unresolved-call` issue for a call that passes none of its prompt arguments** (core/index.js). With
  JS item 10 and Python item 19, a call with no part has really been read and sends no prompt text. The
  status stays `unresolved` (the app fixer's renderer says "The scanner found no prompt in this call").
  `test/unit/index-integrate.test.js` and `files.test.js` pinned the old issue; updated.
- **Template syntaxes** (catalog `templateVars`): `adk` (Google ADK `inject_session_state`: a `{name}`,
  `{app:name}`, `{name?}` or `{artifact.x}` is a variable, any other brace is sent as it is, `{{` is not an
  escape), `safe-format` (LlamaIndex SafeFormatter: every `{x}` may be filled in, no `{{` escape), `crewai` (a
  plain `{name}` only; any other brace reads differently by CrewAI version, so it is dynamic). Saves write braces
  as typed and refuse text that would make a new variable. The JS ports (@google/adk, LlamaIndex.TS) are not
  verified: there a plain `{name}` is a variable (every engine agrees on it), any other brace is dynamic, and
  typed braces are refused. LlamaIndex.TS's formatter, checked on GitHub, uses `/({.*?})/g` with no `{{` escape
  and throws on a missing name, another reason not to model it as LangChain's rules.
- **Edit**: a raw Python string refuses NUL (CANNOT_ENCODE); the temporary file of a failed write is deleted
  with the rename's retries, and the message names it if it still cannot be removed; a VERIFY_FAILED that turns
  text into a dynamic piece gives that piece's reason (an encoding, a condition...).

## Tests

- New: `test/unit/fix-core-js.test.js` (20), `fix-core-python.test.js` (11), `fix-core-templates.test.js` (9),
  helper `test/helpers/scan-temp.js`; corpus cases `python/wrapper_param_fields.py`, `js/class_param_props.ts`
  and `js/realtime_tool_output.ts` (the integrator's "not in the corpus yet" list; `sharedBy` is covered by
  `test/unit/index-integrate.test.js`, since expected.json cannot express it).
- Changed expectations in other members' unit tests, each because a finding shows the old one was wrong:
  `js-calls.test.js` (whole request object), `js-parse.test.js` (constructor qualname),
  `index-integrate.test.js` and `files.test.js` (no read-failure issue), `python-analyze.test.js` (open()
  without encoding), `catalog.test.js` (new templateVars values), `edit-adversarial.test.js` B3b (a dynamic
  reading is a fix too). No expected.json was changed.
- `npm test`: 887 tests, 883 pass, 0 fail, 4 skipped; corpus 224 cases, 224 passed (adversarial included).

## jennie (read-only)

`node src/cli/scan.js C:/Users/Ahsan/Desktop/jennie --json --out <scratchpad>/jennie-scan-after.json`; jennie's
`git status --porcelain` is the same before and after (run with GIT_OPTIONAL_LOCKS=0). 68 calls (48 complete,
20 unresolved) and 13 issues, against 27 calls and 13 issues before.

`jennie-truth.json` and the truth task's compare script were no longer in the scratchpad (it was recreated at
01:33 on 2026-10-21), so I compared against notes/jennie-truth.md, the findings' lists and jennie's source:

- the 24 test wrapper sites with literal prompts are listed with the exact texts the finding gives (respond:
  "Be brief." and user "hi"; speakPcm: "Hello." with "Warm and slow.", then "Hi.", "A long reply.", "Hello.",
  "Hello." with no instructions; searchWeb: the instructions and the 7 queries). Each respond call is listed
  twice, once per SDK call inside `respond` (create without onText, stream with it): both are real paths;
- check-openai.js:103/107/108 now read the literal PROMPT (curried arrow); 109 and 110 send no prompt;
- the 5 JS src sites with parameter receivers (conversation.js:243 and :302, main.js:464, voice-out.js:379 and
  :608) and voice/assistant.py:78 are `possible-call` issues that name the method and where its prompt is listed.
  A static reader cannot tell what the receiver is; no text is lost (the methods' own sites keep the placeholders);
- meetings.js:1410 is now "passed in whole..." (unresolved), not a complete `{{request}}`;
- unchanged by design: `self.system` in voice/llm.py (owner decision, below); `style || undefined` shown as a
  placeholder at openai.js:253/276 (wrapper sites fold it exactly: speakPcm('Hi.', '') has no instructions
  part); the 2 wrapper own sites dropped (meeting-ai.js:31/49); and the conversation and live-voice
  instructions built by methods with branches (SPEC 5: "built by a function call"), where conversation.js:302
  now points to respond and fast-conversation.js:536's dynamic piece names buildSession.

## Open

- **Owner decision: `self.X` set once in `__init__`** (jennie's only Claude system prompt). SPEC 5 and the
  corpus case `python/class_attributes` require it to be dynamic; the Python member's guarded rule
  (notes/python.md) would read it. Not changed.
- **Not mine (app fixer):** four files that were being written when the 01:53 run stopped are all NUL bytes:
  `src/main/tests/save-checks.test.js`, `src/renderer/fixtures/fake-rc.js`,
  `src/renderer/fixtures/renderer.test.js` and `src/renderer/fixtures/sample-inventory.js`. The app fixer's patch
  scripts in the scratchpad (`edit10.js`, `edit11.js`) may help rebuild them. `npm test` does not run them.
- `test/voice-out.test.js` still gets one grouped `possible-call` for 28 `out.speak(...)` calls on objects the
  scanner cannot trace: honest ("may"), but a weak hint.
