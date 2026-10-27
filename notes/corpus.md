# Corpus notes

Task: corpus (2026-10-16, resumed 2026-10-17). Owner of `test/corpus/**` (except `test/corpus/adversarial/**`) and this file.

The corpus is an answer key, written by hand from SPEC.md. I did not read `src/core/python` or `src/core/js`. I read `src/core/catalog.js` only after the key was complete, to compare names (see "After reading the catalog").

## What is here

| Folder | Cases | Expected calls | Expected issues |
|---|---|---|---|
| `test/corpus/python/` | 69: `<case>.py` + `<case>.expected.json` | 108 (94 complete, 10 partial, 4 unresolved) | 1 |
| `test/corpus/js/` | 68: `<case>.<ext>` + `<case>.expected.json`, all 8 extensions (.ts .tsx .js .jsx .mjs .cjs .mts .cts) | 100 (88 complete, 8 partial, 4 unresolved) | 0 |
| `test/corpus/projects/` | 11 projects, `expected.json` at each root | 24 (all complete) | 1 |

- Three cases expect no call at all: `python/not_ai_lookalike`, `js/not_ai_lookalike` and `python/dspy_unsupported` (the last one expects only an issue).
- Every case file starts with a header comment: `Case:` (or `Project:`), then `Tests:` and `Expected:` (why the expected value is right).

## expected.json

```json
{ "calls": [ { "line": 12, "api": "anthropic.messages.create", "status": "complete", "render": "<renderPrompt output>" } ],
  "issues": [ { "line": 6, "kind": "unsupported" } ] }
```

- **Shape:** SPEC 9.
  - In projects, every call and issue also has `"file"`: a path relative to the project root, with forward slashes.
  - Calls are in SPEC 4 order: by file, then line.
- **The call lists are complete.**
  - A call the scanner reports that is not listed is a false prompt.
  - A listed call it misses is a missed prompt.
- **The issue lists hold only what SPEC requires** (`unsupported`). See "For the runner" about other issue kinds.
- **`line`:** the 1-based line where the call expression starts, that is, the callee's first token:
  - `client` in `await client.messages.create(`;
  - `new` in `new Agent({`;
  - for a Realtime event, the `{` of the object literal;
  - for a wrapper call site, the wrapper call (`ask_claude_once("...")`).
- **`render`:** SPEC 2's `renderPrompt`.
  - Each part is `[role|slot]` + `\n` + its segments; parts are joined with `\n---\n`.
  - Text is the runtime value, a placeholder is `{{expr}}`, and a dynamic segment is `⟦reason: expr⟧`.
  - Every reason in the corpus is `*`, which means any reason passes. The corpus checks what is dynamic and where, not the wording.
- **`textSources` (optional, my extension):** present only in the 7 exact-byte cases (`python/unicode_text`, `crlf_file`, `bom_file`; `js/unicode_text`, `crlf_file`, `bom_crlf_file`, `template_lone_cr`).
  - It holds one `{ contentStart, contentEnd }` per non-empty text segment, in render order.
  - The values are UTF-8 byte offsets into the raw file, BOM included, of the literal content that segment comes from (`SourceRef.literal.contentStart/contentEnd`).
  - I checked every pair by slicing the bytes: each slice sits exactly between the literal's delimiters.
  - `test/run-corpus.js` does not compare it yet (see "For the runner").

## Conventions, where SPEC leaves a choice

1. **Status.**
   - complete: no dynamic segment;
   - partial: a dynamic segment and some non-empty text;
   - unresolved: dynamic segments and no text.
   - A prompt made only of placeholders is **complete**. SPEC 2's two definitions overlap there; a placeholder is understood, not unknown. (`model.promptStatus` agrees.)
2. **Part order:** the catalog's slot order, which is the order the model receives the parts. System and instructions come first.
   - CrewAI: role, goal, backstory; then description, expected_output.
   - A Pydantic AI decorated function's dynamic part comes after the literal part.
3. **Slot names.**
   - A keyword argument (Python), or a property of the JS options object, whichever argument holds it (`assistants.update(id, {...})`).
   - Positional argument N: `argN`.
   - Nested keys are dotted: `config.system_instruction`, `session.instructions`.
   - An HTTP JSON body gets the prefix `body.` (as in the SPEC 3 example `body.messages`).
   - Message list items are `<slot>[i].content`, whatever the item's form (dict, object, tuple or array pair, message class). `i` is the item's final position after appends and pushes.
   - Gemini Content lists: `<slot>[i].parts`.
4. **Content blocks:** the blocks of one message, or of `system`, are segments of one part.
   - Text blocks are text.
   - An image block is a placeholder whose expr is the block's source text.
5. **Roles.**
   - Each message item gives its own role. LangChain's `human` and `ai` become `user` and `assistant`.
   - A plain string where messages are allowed is `user`: Responses `input`, Gemini `contents`, `.invoke("...")`, the Vercel `prompt`, legacy `generate_content("...")`.
   - Fixed slots:
     - `system` for system-type slots: Anthropic `system`, Gemini `system_instruction`, `create_react_agent(prompt=)`, `create_agent(system_prompt=)`, LlamaIndex `system_prompt` / `systemPrompt`, Pydantic AI `system_prompt`, Vercel `system`, `SystemMessage`;
     - `instructions` for instructions;
     - every other slot keeps its own name: `prompt`, `input`, `template`, `role`, `goal`, `backstory`, `description`, `expected_output`.
   - `ChatPromptTemplate.from_template` / `fromTemplate` is `user`, because it holds one human message. `PromptTemplate` (LangChain and LlamaIndex) is `template`.
   - An unreadable messages list keeps the catalog role `*`: `[*|messages]`.
6. **Call sites:** every catalog match is a call site, with one exception.
   - A message object or message template written directly inside another call's slot is part of that call only. This is the catalog's `nestable`.
   - A message object in a list that is not passed to any call is its own call site.
7. **Wrappers.**
   - A wrapper call site carries the underlying API's id and slots, and its file and line are those of the wrapper call.
   - F's own call site is dropped when every call of F is a direct call whose arguments can be read.
   - It is kept when nothing calls F.
   - An argument left out takes the parameter's default value, as at runtime; in JS an explicit `undefined` does too (`wrapper_defaults`).
   - A method is called through an instance built in the same file (`bot = SupportBot()`, then `bot.reply_to_customer(...)`; `method_wrapper`).
   - Not tested: F passed as a callback, and F called once with a readable and once with an unreadable argument (SPEC doesn't say whether that second call is listed on its own as well as F's own call site).
8. **Placeholder expr:** exactly the source text.
   - For an f-string field or a `${}`: the text between the braces, including `!r`, `:fmt`, `=`, nested quotes and inner braces.
   - For a `.format` or `%` field: the matching argument's text.
   - For a parameter: its name as written at the use.
   - For a template variable: its name.
9. **Dynamic expr:** the source text of the innermost expression that couldn't be read.
   - When a name has one assignment whose value can't be read, the expr is that value's text (`await loadPrompt('footer')`, `String(formData.get('text'))`).
   - When the name itself can't be followed, the expr is the name. That covers a name assigned in several places, a name changed in a loop or under an `if`, and an instance attribute.
   - A conditional expression or a call used directly: its whole text.
   - An unreadable messages list: its expression (`messages`, `load_history(user_id)`).
10. **`.format` and `%` text:** literal parts are the text after formatting: `{{` becomes `{` and `%%` becomes `%`. That is what the model receives.
11. **Template variables** apply only inside framework templates:
    - LangChain `from_messages` pairs, `from_template`, `PromptTemplate` and message prompt templates;
    - LlamaIndex `PromptTemplate` (both languages).

    A message (`SystemMessage("... {x} ...")`) is not a template, so its braces are text. Inside an f-string used as a template, `{{question}}` decodes to `{question}`, which is then a template variable.

    In both such cases (`langchain_fstring_template`, `langchain_template_mix`) the f-string / `${}` placeholder is a module constant with no braces (`LANGUAGE = "Spanish"`), so the template's variables are exactly those of the literal chunks. With an unknown value, a brace inside it could change how LangChain reads the rest; the corpus has no such case.
12. **Text files:** the value is the whole file, as the program reads it.
    - Every text file here is UTF-8, LF, no BOM, with a final newline, so Python text mode and Node's `'utf8'` give the same value.
    - `open("prompts/x.txt")` is only used from a file at the project root, so root-relative and file-relative paths agree.
13. **Issues:**
    - DSPy: `unsupported` at the `import dspy` line.
    - CrewAI YAML: one `unsupported` issue on `config/agents.yaml`, line 1.
14. **API ids:** `<provider>.<SDK path>`, in that language's spelling.
    - Stream, parse, async, beta and update variants share the base id.
    - Raw HTTP is `<provider>.http`.
    - Realtime event objects are `openai.realtime.session.update` and `openai.realtime.response.create`.
15. **JS `+` with no literal operand** (added 2026-10-17): it is still concatenation when one operand is known to be a string. `fs.readFileSync(p, 'utf8')` returns a string, so `fs.readFileSync(promptPath, 'utf8') + question` is `⟦…⟧{{question}}`, not one dynamic piece (`js/text_file_missing.cjs`).
16. **Dedent tags are computed** whether or not the project says which library version is installed. SPEC 5 says "compute the value exactly as the library does", and for every input in the corpus the published versions I know of agree (dedent 0.7 and 1.x, ts-dedent 2.x, outdent 0.8, common-tags 1.8). `projects/js-dedent-imports` also pins the versions in `package.json`.
17. **JS `.trim()`, `.trimStart()` and `.trimEnd()` on a literal are computed**, like Python's `.strip()` family that SPEC 5 lists. They are built into the language, so the value is exact (`js/trim_methods`).

## API ids used, and where

| id | covers | cases |
|---|---|---|
| `anthropic.messages.create` | create, stream, parse, beta.messages.*, async clients, wrappers | 47 cases and projects |
| `openai.chat.completions.create` | create, parse, stream, beta.chat.completions.parse, Azure / base_url clients | 33 |
| `openai.responses.create` | create, stream, parse | 21 |
| `openai.completions.create` | legacy prompt= | `openai_completions_vs_chat` (both) |
| `openai.audio.transcriptions.create`, `openai.audio.speech.create` | | `openai_audio` (both) |
| `openai.beta.assistants.create` | create and update | `openai_assistants` (both) |
| `openai.realtime.session.update`, `openai.realtime.response.create` | event object literals | `openai_realtime_events` (both) |
| `openai.agents.Agent` | Agents SDK | `openai_agents_sdk` (both) |
| `google.genai.models.generate_content` / `generateContent` | + stream | `gemini_genai` (both) |
| `google.genai.chats.create` | | `gemini_genai` (both) |
| `google.generativeai.GenerativeModel`, `.generate_content` (py); `.getGenerativeModel`, `.generateContent` (js) | legacy SDK | `gemini_legacy` (both) |
| `litellm.completion` | completion, acompletion | `litellm_calls` |
| `langchain.ChatPromptTemplate.from_messages` / `fromMessages` | | `langchain_from_messages` (both) |
| `langchain.ChatPromptTemplate.from_template` / `fromTemplate` | | `langchain_templates`, `langchain_fstring_template`, `langchain_template_mix` |
| `langchain.PromptTemplate.from_template` / `fromTemplate`, `langchain.PromptTemplate` | | `langchain_templates` (both) |
| `langchain.SystemMessage`, `.HumanMessage`, `.AIMessage` | | `langchain_messages` (both) |
| `langchain.SystemMessagePromptTemplate.from_template` / `fromTemplate`, `langchain.HumanMessagePromptTemplate.*` | | `langchain_message_prompt_templates` (both) |
| `langgraph.create_react_agent` / `createReactAgent`, `langchain.create_agent` / `createAgent` | | `langgraph_agents` (both) |
| `langchain.chat_model.invoke` | | `langchain_invoke` (both), `langchain_invoke_message_objects` |
| `llamaindex.PromptTemplate` (both), `llamaindex.ChatMessage` (py), `llamaindex.system_prompt` (py), `llamaindex.systemPrompt` (js) | chat engines and agents | `llamaindex_prompts` (both), `llamaindex_agent` |
| `crewai.Agent`, `crewai.Task` | | `crewai_inline`, project `py-crewai-yaml` |
| `pydantic_ai.Agent` | | `pydantic_ai_agents` |
| `vercel.generateText` | generateText, streamText | `vercel_generate_text`, `common_tags`, `tsx_server_action`, `placeholder_only`, project `js-text-files` |
| `vercel.generateObject` | generateObject, streamObject | `vercel_generate_object` |
| `vercel.Agent` | Experimental_Agent (and an alias of it) | `vercel_agent_system`, `vercel_agent_instructions` |
| `mastra.Agent` | | `mastra_agent` |
| `anthropic.http`, `openai.http`, `google.http` | requests, httpx (function, Client, AsyncClient), aiohttp ClientSession, fetch, axios | `http_*` (both) |

LlamaIndex `ChatMessage` is Python only: in LlamaIndex.TS it is a type, not a class, so there is nothing to construct.

## Cases that depend on a convention

A failure in one of these may be a convention mismatch rather than a scanner bug. Settle the convention, then fix one side.

| Convention | Cases |
|---|---|
| Blocks as segments; image placeholder expr (4) | `python/anthropic_blocks`, `js/anthropic_blocks` |
| Gemini Content slot `body.contents[0].parts` (3) | `python/http_gemini`, `js/http_fetch_gemini` |
| Pydantic AI dynamic part: slot, role, expr (2) | `python/pydantic_ai_agents` |
| Placeholder-only status (1) | `python/placeholder_only`, `js/placeholder_only` |
| `[*|messages]` for an unreadable list (5) | `unresolved_prompt` (both), the second call in `python/append_messages` and `js/push_messages` |
| Issue file and line (13) | `python/dspy_unsupported`, `py-crewai-yaml` |
| `.format` / `%` placeholder expr (8) | `python/format_method`, `python/percent_format` |
| Template variables inside f-string / template chunks, next to a known brace-free placeholder (11) | `python/langchain_fstring_template`, `js/langchain_template_mix` |
| Dynamic expr after following a const (9) | `js/runtime_sources`, `js/tsx_server_action` |
| Nested message objects (6) | `python/langchain_invoke_message_objects` |
| JS `+` with a string-typed dynamic operand (15) | `js/text_file_missing` |
| Dedent tags computed without a known version (16) | `js/dedent_tags`, `js/common_tags`, project `js-dedent-imports` |
| JS trim methods computed (17) | `js/trim_methods` |

## Coverage

- **SPEC 3:** every API in the v0.1 list has at least one case, in both languages unless SPEC marks it Python-only. See the id table above. LiteLLM, CrewAI and Pydantic AI are Python only. Vercel and Mastra are JS only.
- **SPEC 5:**

  | Rule | Cases |
  |---|---|
  | String literal | everywhere |
  | Text that only looks like formatting (`{name}`, `%s`, `${name}` in plain strings; a plain piece next to an f-string) | `literal_braces` (both) |
  | Python prefixes in any case (`u`, `U`, `F`, `fR`, `Rf`) | `string_prefixes`, `raw_strings` |
  | Bytes literal | `bytes_literal` |
  | f-string / template chunks and placeholders (`!r`, `:fmt`, `=`) | `fstring_basic`, `fstring_py312`, `template_literals` |
  | `{{ }}` | `fstring_basic`, `raw_strings`, `langchain_fstring_template` |
  | Concatenation: `+`, implicit, `concat()` | `concat_implicit_join`, `concat_join`, `cleandoc_strip`, `augassign_reassign` (both) |
  | join (literal list, separator as its own segment) | `concat_implicit_join`, `concat_join`, `join_dynamic` |
  | join over a non-literal list | `join_dynamic`, `js/runtime_sources` |
  | `.format` | `format_method` |
  | `%`, including `%%` | `percent_format` |
  | dedent / cleandoc / strip / lstrip / rstrip | `dedent_variants`, `cleandoc_strip` |
  | JS trim / trimStart / trimEnd (convention 17) | `trim_methods` |
  | JS dedent, ts-dedent, outdent, common-tags (stripIndent, oneLine) | `dedent_tags`, `common_tags`, project `js-dedent-imports` |
  | Unknown tag | `unknown_tag` |
  | Names: function-local | `messages_variable`, `augassign_reassign` (both) |
  | Names: module | many |
  | Names: annotated assignment | `annotated_constants` |
  | Names: class attributes (`self.X`, `cls.X`, `ClassName.X`) | `class_attributes`, `class_static` |
  | Names: dict / object members | `dict_constants`, `consts_objects` |
  | Names: imports (relative, absolute, src/, index, tsconfig paths and baseUrl, re-exports, export default of a const and of an object, module.exports, exports.X, require) | projects |
  | Names: the binding in scope (a parameter or local shadowing a module name; a module name assigned after the function) | `scope_shadowing` (both) |
  | Straight-line `+=` | `augassign_reassign` (both) |
  | Conditional or reassigned, then dynamic | `conditional_dynamic` (both), `augassign_reassign` (both) |
  | Reassigned in another function (`global`, a module `let`), or a dict / object member reassigned | `reassigned_elsewhere` (both) |
  | Parameters as placeholders | `params_placeholders`, `placeholder_only`, many |
  | Wrappers, 1 to 3 levels; never called; nested function | `wrapper_single_file` (both), `py-wrappers`, `ts-wrappers`, `py-src-layout`, `jsx_component` |
  | Wrappers: default parameter values (argument left out, keyword argument, JS `undefined`), a parameter through a local | `wrapper_defaults` (both) |
  | Wrappers: a method called on an instance | `method_wrapper` (both) |
  | Simple helpers, and helpers with branches | `helper_function` (both), `py-src-layout` |
  | Text files: open, Path joins, readFileSync, `?raw` | `py-text-files`, `js-text-files` |
  | Text file missing | `text_file_missing` (both) |
  | Everything else: env, unknown calls, loops, comprehensions, instance attributes | `runtime_sources` (both), `join_dynamic`, `class_attributes`, `class_static`, `openai_agents_sdk` |
  | Message lists: literal | many |
  | Message lists: append / push | `append_messages`, `push_messages` |
  | Message lists: anything else | same cases, `unresolved_prompt` |
  | Python escapes: `\\ \' \" \a \b \f \n \r \t \v`, `\ooo`, `\xhh`, `\u`, `\U`, unknown escape, continuation | `escapes`, `unicode_text` |
  | Raw strings | `raw_strings` |
  | CRLF becomes LF | `crlf_file` |
  | JS escapes, including `\0`, `\u{}` and surrogate pairs | `escapes.cjs`, `unicode_text.ts` |
  | Template `` \` ``, `\$`, `\${` | `template_literals` |
  | CRLF and lone CR in templates | `crlf_file.ts`, `bom_crlf_file.js`, `template_lone_cr.ts` |
  | String.raw (including CRLF and lone CR) | `string_raw`, `crlf_file.ts`, `template_lone_cr.ts` |
  | Byte offsets with emoji, CJK, CRLF, lone CR and BOM | `textSources` in the 7 exact-byte cases |
- **SPEC 9 tricky list:** all present.
  - Emoji and CJK: `unicode_text`.
  - CRLF: `crlf_file`, `bom_crlf_file`.
  - BOM: `bom_file`, `bom_crlf_file`.
  - Raw strings: `raw_strings`, `string_raw`.
  - Python 3.12 nested quotes: `fstring_py312`.
  - `{{ }}`, `.format`, `%`: as in the table above.
  - dedent variants: `dedent_variants`, `dedent_tags`, `common_tags`, `js-dedent-imports`.
  - Imports and wrappers: the projects.
  - Reassignment and conditionals: `conditional_dynamic`, `augassign_reassign`.
- **The task's list:**
  - Realtime session.update: `openai_realtime_events`.
  - Raw HTTP: `http_*`.
  - LangChain variables: `langchain_*`.
  - Append and push: `append_messages`, `push_messages`.
  - Async clients: `anthropic_async_stream`, `openai_responses_stream_parse`, `litellm_calls`, `http_httpx_functions` (AsyncClient).
  - Beta namespaces: `anthropic_beta_parse`, `openai_chat_parse_stream`, `openai_assistants`.
  - Lookalike files: `not_ai_lookalike` (both).
  - Shared constants: `py-text-files` (BRAND_VOICE, three calls in two files), `js-text-files` (HOUSE_STYLE, three calls).

## How the values were made and checked

- **By hand.** Python is not installed on this PC; `python` is only the Microsoft Store alias. So nothing was evaluated with Python.
- **Build checks.** I keep the key as structured data (parts and segments) in scratch scripts. A build script renders the SPEC 2 strings and checks that:
  - every expected line contains a marker of the call's start;
  - every declared status equals the status the segments imply;
  - every `textSources` content is found exactly once in the raw bytes;
  - every source has an answer key, and every key has a source;
  - the bytes are clean: LF only (except the 3 CRLF files and the 2 lone CRs of `template_lone_cr.ts`), a BOM only in the 2 BOM files, a final newline, no tabs, and no trailing whitespace except the one intended line.
- **Self-checks.**
  - Every placeholder and dynamic expr appears verbatim in its source.
  - 45 text values don't appear verbatim, because escapes are decoded or a transform is applied. I re-checked each by hand, and checked these by evaluation:
    - JS literals and template chunks, evaluated in Node (pure string expressions only, with `${...}` replaced by stand-ins; the CRLF and lone-CR files evaluated from their raw bytes);
    - ports of dedent 1.x, ts-dedent 2.x, outdent 0.8, common-tags stripIndent and oneLine, CPython `textwrap.dedent` (3.12 and the 3.14 rewrite) and `inspect.cleandoc`, run on the literal contents;
    - a port of CPython's string-literal decoding (escapes, raw strings, CR LF), run on the literal contents of `escapes`, `triple_quoted`, `crlf_file`, `raw_strings`, `unicode_text` and `string_prefixes` (added 2026-10-17).

    All agree with the key.
- **Nothing ran.** No AI call was made, and no corpus file was executed.

## Exact-byte files (written by a script; keep their bytes)

- `python/crlf_file.py`, `js/crlf_file.ts`: CR LF on every line.
- `js/bom_crlf_file.js`: UTF-8 BOM, and CR LF on every line.
- `python/bom_file.py`: UTF-8 BOM, LF line endings.
- `js/template_lone_cr.ts`: LF line endings, plus one lone CR inside each of two template literals (line 14 and line 15, counting LF only).
- `python/dedent_variants.py`: line 24 is exactly 8 spaces (a whitespace-only line inside a dedented literal).
- `python/unicode_text.py`, `js/unicode_text.ts`:
  - `e` + U+0301 (a combining accent);
  - U+1F469 U+200D U+1F4BB (a ZWJ sequence);
  - U+1F1F5 U+1F1F0 (a flag);
  - U+2764 U+FE0F (a variation selector);
  - U+2000B (outside the BMP).
- `python/escapes.py`, `js/escapes.cjs`: the escape `\u00e9` must stay six ASCII characters.
- Text prompt files: `py-text-files/prompts/system.txt` and `closing.md`, `js-text-files/prompts/reviewer.md` and `intro.txt`.

An editor that converts line endings or trims trailing whitespace will break these cases. Tools can also change bytes: the Write tool used in this session strips whitespace-only lines, and it decodes a backslash, "u" and four hex digits into that character. That is how `\u00e9` became a literal "é" in the first run (see below), and it happened to this file once too. That is why scripts write these files, with control characters built from char codes.

## Resumed run (2026-10-17)

The first run stopped at 22:29 on 2026-10-16 during a final review. I re-read SPEC.md, the research brief's scanner sections and the current `model.js`, `catalog.js` and `run-corpus.js`, then checked every case against SPEC.

- **State found:** 121 single-file cases and 9 projects; the scratch data files and every expected.json agreed byte for byte; all build and self-checks passed.
- **Review:** I read every source and its expected render line by line (line numbers, statuses, values, part order, slots), and looked for code that matches a catalog entry but isn't listed (agent runs, `send_message`, `.chat(`, `.invoke(` on plain objects).
- **One defect, fixed:** in `python/escapes.py` and `js/escapes.cjs`, the `\u00e9` escape had been decoded into a literal "é", in the literal and in the header. The expected value ("é") was right, but the cases no longer tested `\uXXXX` as their headers said. A byte-level script restored the escape. The expected files didn't change.
- **Added** (gaps against SPEC 3 and SPEC 5):
  - `js/augassign_reassign.ts`: straight-line `+=` in JS, plus reassignment and a `+=` under an `if`;
  - `js/llamaindex_prompts.ts`: LlamaIndex.TS `new PromptTemplate({ template })` (SPEC 3 says both languages) and `new ContextChatEngine({ systemPrompt })` (a chat engine, not only an agent);
  - `js/template_lone_cr.ts`: SPEC 5's "CRLF and CR are normalised to LF", for a cooked template and for String.raw (Node confirms both);
  - `python/http_httpx_functions.py`: the `httpx.post` function and an `httpx.AsyncClient`;
  - `projects/js-dedent-imports`: dedent-tag constants (dedent, outdent, stripIndent, oneLine) imported from another module, with versions pinned in `package.json`.
- **Added next** (accuracy traps where a scanner could show a wrong text; SPEC 5 names, wrappers and literals):
  - `scope_shadowing` (both): a parameter and a local that shadow a module constant, and a module constant assigned after the function;
  - `reassigned_elsewhere` (both): a module name reassigned inside another function, and a dict / object member reassigned after the literal;
  - `literal_braces` (both): `{name}`, `{0}`, `%s`, `%(name)s` and `${name}` in plain strings, and a plain piece joined to an f-string or template;
  - `python/string_prefixes`: `u`, `U`, `F`, `fR` and `Rf`;
  - `wrapper_defaults` (both): default parameter values with an argument left out, a keyword argument and (JS) an explicit `undefined`;
  - `method_wrapper` (both): a wrapper method called on an instance;
  - `projects/js-default-export-object`: `export default { ... }` read with dot access and a quoted key;
  - `js/trim_methods`: `` `...`.trim() ``, `.trimStart()` and `.trimEnd()` (convention 17; the first run had listed these as left out).
- **Names stay unique:** a script checks that no function or method name is defined in two cases (except the intended `invoke`), so a whole-folder scan can't mix up wrappers. It caught my first name for the method wrappers (`reply`, already in `js-imports-reexports`).
- **Runner check, after the review.** Only after my own review did I run `node test/run-corpus.js`: 130 cases, 123 passed, 7 failed. I re-derived each failure from SPEC. None showed an error in the key, so no expected value changed to match the scanner:
  - `js/common_tags`, `js/dedent_tags`: the scanner marks dedent, outdent and common-tags templates dynamic ("depends on which version … is installed"), but computes ts-dedent. SPEC 5 says to compute them; convention 16.
  - `js/openai_assistants`: for `assistants.update(assistant.id, {...})`, the scanner reads argument 0 as the options object. The SDK's options are argument 1, and the catalog says so (`objectArg`).
  - `js/vercel_agent_instructions`: the call is missed. `Experimental_Agent as Agent` from 'ai' has to be resolved through the import alias (SPEC 3 callee/construct rule).
  - `js/text_file_missing`: the scanner makes `fs.readFileSync(promptPath, 'utf8') + question` one dynamic piece, which hides the `question` parameter; convention 15.
  - `js/openai_compatible`, `js/openai_realtime_events`: the scanner adds a `possible-call` issue for a host named only in `new OpenAI({ baseURL })` and in `new WebSocket(...)`. Both clients' calls are read, so I see these as false alarms. The Python analyzer doesn't report them for the same code.
- **Later runs.** The other members kept working while I did, so each run shows their code at that moment. To tell an edit in progress from a real disagreement, I looked only at the file times in `src/core/python` and `src/core/js` (a directory listing), never at their contents:
  - one run couldn't start: `src/core/catalog.js` failed to load (`OPENAI_COMPLETION_SLOTS is not defined`) during another member's edit;
  - at about 00:30 on 2026-10-17, all 135 cases passed: the seven failures above had been fixed on the analyzer side, and my first five additions passed as they were;
  - the later additions passed as I added them;
  - at about 00:40, 140 of 147 passed. All 7 failures were in the Python analyzer, which was being edited then (its files had changed minutes before):
    - 6 cases stopped with an analyzer error, "makeField is not a function or its return value is not iterable": `format_method`, `percent_format`, `langchain_from_messages`, `langchain_templates`, `langchain_message_prompt_templates`, `llamaindex_prompts`;
    - `langchain_fstring_template` was marked dynamic by a new rule: "the braces after a value filled in at runtime would be read differently if that value held a brace". Here the value is a module constant with no braces (`LANGUAGE = "Spanish"`), so nothing in the template is unknown. I kept the key (convention 11); the JS twin `langchain_template_mix` passes.
  - at 00:41, once those edits were done, all 147 cases passed, `langchain_fstring_template` included. No expected value was changed to get there;
  - final run, 00:44: `node test/run-corpus.js` reports 148 cases, 148 passed, 0 failed (after `js/trim_methods` was added).

## Deviations from SPEC.md

1. **`"file"` in project expected.json.** SPEC 9's shape has no file. The task asked for paths relative to the project root.
2. **The optional `"textSources"` field.** It is an extension; a runner that doesn't use it can ignore it.
3. **The legacy Gemini SDK in JS** (`@google/generative-ai`) is covered too. SPEC 3 says "both languages unless noted", and it names only the Python identifiers.

These are additions; no SPEC rule was changed. The conventions above fill gaps where SPEC is silent or ambiguous.

## Left out on purpose

- **`\N{name}`:** SPEC allows two outcomes (resolved, or dynamic).
- **JS legacy octal escapes:** SPEC's "kept as written" doesn't say what the value is, and strict code rejects them.
- **Python t-strings:** at runtime they are `Template` objects, and SPEC is silent.
- **The depth limit of 12, the cycle guard and the 4-level wrapper limit:** SPEC doesn't say where the cut happens or what is listed there. These belong in unit tests.
- **`.format` with a conversion or format spec** (`{name!r:>10}`): SPEC doesn't say what that placeholder's expr is.
- **Dedent tags with `${}`:** the inserted value can change the common indent, so the result depends on runtime data.
- **JS `this.X` for a class field initialised in the class body:** SPEC names Python's `self.X`; whether a JS instance field counts is open.
- **Agent run calls** (`Runner.run`, `run(agent, input)`, `agent.run`, `chat.send_message`): they send text too, but they are outside SPEC 3's list. The catalog has them; they deserve cases in a later pass. No case contains one.
- **An HTTP client passed in as a parameter** (`session.post("https://api.openai.com/...")`, where `session` comes from the caller): the URL is literal and clearly an AI call, but SPEC doesn't say how the client is identified. I recommend at least a `possible-call` issue.
- **Generic chains without an AI import** (Twilio's `client.messages.create(to=..., body=...)`): the outcome depends on how `requiresPackage` is handled.
- **`parse-error` cases:** the line of the error depends on each parser's recovery.
- **A CrewAI project with both agents.yaml and tasks.yaml:** SPEC says "one issue", while the catalog reports one per file.
- **A JS unsupported framework:** SPEC names only DSPy; which JS frameworks count is the catalog's choice.

## After reading the catalog

`src/core/catalog.js` is not one of the folders I was told not to read. I read it after the key was complete, to compare names; values and statuses were never changed to match it.

- **Ids:** the catalog was being edited while I worked, and its ids converged on the corpus's. Every id the corpus uses exists in it, with the same grouping (assistants.update under create, generateObject separate from generateText, event objects under `openai.realtime.*`). So I kept my ids unchanged.
- **What I changed:** reading it showed four places where my key was less accurate:
  1. `ChatPromptTemplate.from_template` / `fromTemplate`: role `user`, was `template`. It holds one human message, so the model receives the text as a user message.
  2. Message objects inside another call's slot are no longer separate call sites; before, every match was one. `langchain_invoke_message_objects` now expects 1 call instead of 3.
  3. I removed `Runner.run_sync(...)` (Python) and `run(agent, input)` (JS) from the Agents SDK cases. They send text, so the old "not a call" claim was false.
  4. The aiohttp case now uses the usual `async with aiohttp.ClientSession() as session:`. The catalog identifies clients by the call that made them (`receiverFrom`), and a session passed in as a parameter is the open question above.
- **2026-10-17:** I used it only to check that the package names in the new cases (`llamaindex`, `httpx`) are ones it knows. Event objects match without an import (its header says so), which `python/openai_realtime_events` relies on: that file imports only `websocket`.

## For the runner (`test/run-corpus.js`)

- **How to scan:** either one case at a time or the whole folder.
  - Case files never import each other.
  - Every function whose parameter or result reaches a prompt (wrappers, helpers) has a name used nowhere else in the corpus. The only repeated name is `invoke`: two plain-class methods named like the LangChain API, with no AI call inside, on purpose.
  - Absolute imports in single files (`app_settings_store`, `prompt_vault_client`, ...) name modules that exist nowhere in the corpus, on purpose.
  - Scan each project with its own folder as the root.
- **What to compare** per call: line, api, status and render (and file in projects). Treat `⟦*: ` as "any reason". Count unlisted calls as failures.
- **Issues:** the corpus lists only the issues SPEC requires. The runner fails on any unlisted issue, so an analyzer's informational `possible-call` issue fails a case. That happened in `js/openai_compatible` and `js/openai_realtime_events` (a host named only in `new OpenAI({ baseURL })` or `new WebSocket(...)`), until the JS analyzer stopped reporting hosts whose client calls it reads. If informational issues come back, the runner could warn on unlisted `possible-call` / `unresolved-call` issues instead of failing; that is for the runner's owner to decide.
- **`textSources`:** the runner doesn't compare it yet. Comparing it with each text segment's `source.literal.contentStart` / `contentEnd` (in render order, skipping empty text) would test SPEC 2's byte offsets with emoji, CJK, CRLF, lone CR and BOMs.

## Addendum, 2026-10-26: synthetic codebases (lead)

- `test/corpus/synthetic/<name>/` holds 30 realistic codebases. Their keys may use `contains` (exact fragments that must appear in the render) instead of `render`; `test/run-corpus.js` checks it.
- Decided while reviewing them: a value written in `${...}` or an f-string field is a placeholder even when its root holds a call result (as in `samples/recipe-studio`); an instructor-patched client's `chat.completions.create` is `instructor.create`; Bedrock `invoke_model` / `InvokeModelCommand` bodies built with `json.dumps` / `JSON.stringify` are read as `body.system`, `body.messages`, `body.prompt` or `body.inputText`; an unreadable request body is one part, `[*|body]`.
- Files in languages the scanner doesn't read get one `unsupported` issue at the first line naming an AI host or importing an AI SDK (`src/core/otherlangs.js`).
