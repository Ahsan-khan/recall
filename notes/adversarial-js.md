# Adversarial JS/TS corpus notes

Task: adversarial-js (2026-10-17). Owner of `test/corpus/adversarial/js/**` and this file. I did not change `src/`.

## What is here

32 cases (26 single files, 6 projects), 58 expected calls, no expected issues. Same shape and conventions as `test/corpus` (see `notes/corpus.md`): `<case>.<ext>` + `<case>.expected.json`, or a folder with `expected.json` at its root and `"file"` on every call.

| Case | Attacks |
|---|---|
| `class_static_fields.ts` | static readonly, `this.X` in a static initializer, `#private` static, subclass override, inherited static, static reassigned after the class |
| `class_static_this_write.ts` | `this.X = ...` in a static method, `Class.X = ...` in a static method |
| `nested_templates.ts` | templates inside `${}`, `$${...}`, `{${x}}`, adjacent `${}`; byte ranges (textSources) |
| `string_raw_tricks.ts` | String.raw with `` \` ``, `\unicode`, `\${`, `\\${x}`, an alias of String.raw |
| `dedent_interpolation.ts` | dedent / ts-dedent / outdent under other names, with `${}` mid-line and at a deeper indent |
| `dedent_lookalikes.ts` | a local function named `dedent`, `stripIndent` from a project file (must be dynamic) |
| `jsx_prompt.tsx` | a JSX element as the prompt, `renderToStaticMarkup(<X/>)`, a component used only as JSX |
| `array_join.ts` | `join()` default comma, holes, null/undefined, nested arrays, spread constants, push-built list |
| `vercel_messages.ts` | generateText/streamText/generateObject with messages, image parts, `as const`, type arguments, `prompt` as messages |
| `realtime_ws_send.ts` | `ws.send(JSON.stringify({...}))` session.update / response.create, event type in a constant, quoted key |
| `http_axios_fetch.ts` | fetch with a `${BASE}` URL, `axios({url, data})`, `axios.create({baseURL}).post(path)`, `globalThis.fetch` |
| `http_url_template.ts` | four fetches to one host constant: concat, template, template const, `new URL(path, BASE)` |
| `optional_chaining.ts` | `?.`, `!`, `this.client?.`, `completions['create'](...)`, `create?.(...)` |
| `plus_equals_lines.ts` | top-level `+=`, `+=` with a template, `+=` after the call, `+=` in a closure, `+=` in a loop |
| `const_in_if.ts` | `var` under an `if` used after it, a `let` changed in an `if`, a block `const` shadowing a module const |
| `enums.ts` | string / const / numeric enums, a member built from a sibling, enum declaration merging |
| `crlf_bom.ts` | BOM + CR LF: templates, `\r\n` escape, line continuations in a string and a template, String.raw over CR LF |
| `emoji_cjk.mjs` | CJK, ZWJ emoji, `\u{1F600}`, `\uD83D\uDE00`, a lone surrogate `\uD83D`; byte ranges |
| `cjs_exports.cjs` | reading `exports.X` / `module.exports.X` in the same file, `exports.X` assigned twice |
| `concat_numbers.ts` | `+` coercion left to right: `'a'+1+2`, `1+2+'a'`, null, undefined, true, floats, 1e21, -0, `**`, hex, `1_000` |
| `destructuring.ts` | renamed keys, defaults used / not used, array holes and defaults, nested patterns |
| `messages_spread.ts` | `[...FEW_SHOT, {...}]`, a role in a constant, a constant list of text blocks |
| `env_fallback.ts` | `process.env.X ?? fallback` (dynamic), `KNOWN ?? 'x'` (the known text) |
| `object_helpers.ts` | prompt builders as object arrow/method members vs a static class method |
| `wrapper_escapes.ts` | a wrapper called directly and through `.apply(null, args)` |
| `duplicate_declarations.cjs` | a function declared twice (the last runs), an object changed through an array that holds it |
| `objects_exported/` | `Object.freeze` tables, computed keys from constants, namespace import, spread members, a member changed in another module |
| `barrel_reexports/` | `export *` shadowed by a local export, `export * as ns`, `export { default as X }`, three barrel levels, `./x.js` → `x.ts` |
| `tsconfig_paths/` | `paths` in an `extends`ed config with no baseUrl, two targets per alias (first existing wins), exact alias |
| `default_exports/` | `export default '...'`, `export { X as default }`, default helper functions, `import x = require()` of a string `module.exports` |
| `mjs_cjs_interop/` | `.mjs` importing a `.cjs` (default and named), `createRequire(import.meta.url)` |
| `wrapper_aliases/` | one wrapper called by name, through a renamed import, and through its default export |

## How the answer key was made

- Written from SPEC.md and `notes/corpus.md` conventions first, before any scan.
- Runtime values were checked independently of `src/core`, with scratch scripts in the session scratchpad (`adv-js/`), never in the repo:
  - `truth1.js`: V8 evaluates the pure string expressions (my own literals, cut out of the case files): concatenation, join, destructuring, String.raw, class statics.
  - `truth-dedent.js`: the real published packages (dedent 0.7.0–1.7.2, ts-dedent 2.1.1–2.3.0, outdent 0.7.1/0.8.0, from the earlier `pkgsrc/` download) on the case's templates. All releases agree on these inputs.
  - `truth-bytes.js`: runtime values of the CR LF / BOM / emoji literals evaluated from the raw bytes, and every `textSources` range found by `indexOf` and checked by slicing the bytes.
  - `truth-paths.js`: TypeScript's own `resolveModuleName` with the parsed tsconfig, for the paths, barrel and `.js`→`.ts` imports.
  - `make-expected.js` writes every expected.json from one key (values built in JS, so CR, backslashes and the lone surrogate are exact).
- Nothing from a scanned project ran; only my own literals and the published tag packages.

## Decisions (where SPEC leaves a choice)

1. **Most complete accurate reading.** When a value is statically exact (`Object.freeze({...})` members, `exports.X` read back, `createRequire`, `2 ** 3`, object-member helpers), the key expects the text. A scanner that shows such a piece as dynamic is accurate but incomplete; these failures are reported as low severity.
2. **Wrong text is never acceptable.** Where the runtime value can differ (a `var` under an `if`, a static or exported member assigned elsewhere), the key expects dynamic.
3. **A `const` declared in an `if` block and used by a call in the same block is text** (the task brief said "expect dynamic"). The call only runs when the block runs, and then the value is fixed, so text is the exact reading. The dynamic forms are the ones that depend on the condition: a `var` declared under the `if` and used after it, and a `let` changed inside it. Both are in `const_in_if.ts`.
4. **JSX.** A JSX element passed as a prompt is an object, not text: dynamic, slot role `user` (a non-list value in a text-or-messages slot, as in `tsx_server_action`). A component used only as a JSX element keeps its own call site with its prop as a placeholder (React calls it, not the code). I did not put a "component used both directly and as JSX" case in the corpus, because two outcomes would both be right (expand the JSX use, or keep the own call site); it is reported from a probe.
5. **Wrappers reached by other names** (renamed import, default import): expected as their own wrapper call sites, the same as a call by the function's own name (SPEC: "find every call of F in the project").
6. **`.apply(null, args)` with a parameter**: the own call site must stay (values the scanner can't see). This is robust whatever a scanner does with `.apply`.
7. **Inherited statics** (`ChemistryTutor.FULL`): BaseTutor's computed text, not one rebuilt with the subclass's SYSTEM.
8. **Enum members** with constant initializers are fixed text (TypeScript folds them).
9. Every `${}` is a placeholder, including `${'{price}'}` and nested templates (SPEC 5, corpus convention).

## Exact-byte files (keep their bytes)

- `crlf_bom.ts`: UTF-8 BOM and CR LF on every line, written by `mkbytes.js` from an LF copy.
- `emoji_cjk.mjs`: the escapes `\u{1F600}`, `\uD83D\uDE00` and `\uD83D` must stay ASCII. **The Write tool decodes a surrogate-pair escape (`\uD83D\uDE00`) into the emoji** (it left `\uD83D` alone); `fixemoji.js` restored it.
- The Bash tool collapses `\\` to `\` in command text, even in a quoted heredoc. So source files were written with the Write tool (it keeps `\\`, strips trailing spaces), never with heredocs.

## Deviations from SPEC.md

None to the rules. The key uses the corpus's own extensions (`"file"`, `textSources`, `kind`).

## Run (2026-10-17)

`node test/run-corpus.js adversarial/js`: **32 cases, 15 passed, 17 failed**. The whole corpus: 209 cases, 180 passed, 29 failed (17 of them here, 12 in `adversarial/python`, another member's work; every non-adversarial case passes).

`npm test` will report failures until the analyzer is fixed: the runner includes `test/corpus/adversarial`. That is intended. These cases are the bug list.

The failures, most severe first (details and probe repros in the structured report):

- **Wrong text shown as fact:**
  - a `var` declared under `if` / `for` / `while` / `switch` is read as unconditional (`const_in_if.ts:18`);
  - a static field reassigned outside the class body, or through `this.X =` in a static method, is read as its initializer (`class_static_fields.ts:40`, `class_static_this_write.ts:24`);
  - an exported object member reassigned in another module keeps its literal text (`objects_exported`);
  - a member of a merged enum's second declaration makes the part vanish (`enums.ts`);
  - a function declared twice gives the first body (`duplicate_declarations.cjs`);
  - an object changed through an array that holds it keeps its old text (`duplicate_declarations.cjs`).
- **AI calls or prompts silently missing:**
  - wrapper calls through a renamed or default import are never found, and the wrapper's own call site is dropped (`wrapper_aliases`). Probes show the same for JSX uses and `.call` / `.apply` / `.bind` (`wrapper_escapes.ts`);
  - fetch to a `${BASE}/...` template URL, a constant holding it, or `new URL(path, BASE)` is not a call site. When BASE is also used by a read request there is no issue at all (`http_url_template.ts`, `http_axios_fetch.ts:15`);
  - `completions['create'](...)` is not matched (`optional_chaining.ts:38`).
- **Not read, but a possible-call issue is raised:** `axios.create({ baseURL })` + `.post(path)` (`http_axios_fetch.ts:32`).
- **Dynamic where the text is exact:**
  - object destructuring marks the source object "changed" (`destructuring.ts`);
  - `Object.freeze` (`objects_exported`);
  - `require` of a string `module.exports`, `import x = require()`, `exports.X` read back (`cjs_exports.cjs`, `default_exports`);
  - `createRequire` (`mjs_cjs_interop`);
  - an enum member that names a sibling (`enums.ts`);
  - `2 ** 3` (`concat_numbers.ts`);
  - object-member helper functions (`object_helpers.ts`).

What held up: template chunks and byte offsets with BOM, CR LF, emoji, CJK and lone surrogates; line continuations; String.raw (alias included); nested templates; dedent families with values and lookalike tags; join rules; barrels with star-export shadowing; tsconfig `extends` + multi-target paths; Vercel message arrays; realtime events with a constant type; `?.` and `!` chains; `+=` (closure and loop detection included); block-const shadowing; `??` with the environment; JSX as a prompt.
