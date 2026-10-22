# Python analyzer notes

Task: python (2026-10-16, resumed 2026-10-17). Owner of `src/core/python/**`, `test/unit/python-*.test.js` and this file.

`analyzePython(project, catalog, { onProgress, signal })` resolves to `{ calls, issues, filesAnalyzed }`. It leaves `id`, `name`, `sharedBy` and `verification` to `core/index.js`, which also reports the catalog's unsupported frameworks (DSPy...) and CrewAI config files.

## State at the end of this run

- All 69 single-file Python corpus cases and the 5 Python projects pass (`node test/run-corpus.js python`, `node test/run-corpus.js projects/py`). The JS failures in a full run belong to the JS analyzer.
- 143 unit tests in 7 files (`node --test "test/unit/python-*.test.js"`), all passing. The repo's whole unit suite passes too (2 tests are skipped by their own authors).
- jennie (read-only): one Python call, `voice/llm.py:58 anthropic.messages.create`. Its system prompt is `self.system`, set in `__init__`, so SPEC 5 makes it dynamic (see "Recommendation" below). Nothing in jennie was written.

## Modules

| File | What it does |
|---|---|
| `index.js` | `analyzePython`, catalog matching (method chains, callees and constructs through import aliases, event dicts, HTTP clients), call sites, wrappers (4 levels), output. Re-exports the edit helpers. |
| `parse.js` | The setup step's tree-sitter loader, plus `parsePythonSync` (after `loadPython()`), `countPythonErrors` (cursor walk), `firstErrorNode`. |
| `project.js` | Parsed-module cache, import resolution (relative, absolute, `src/`, the script's folder, packages, namespace folders), text files through `project.read()`, the attribute index. |
| `scopes.js` | Python scopes and bindings: assignments (tuple targets), `+=`, imports, `global`/`nonlocal`, walrus, `for`, `with`, `except`, `match`, `del`, params. |
| `resolve.js` | The evaluator: expressions to abstract values, names, attributes, imports, calls, helpers, formatting, paths and text files. |
| `mutation.js` | Whether a list or dict can change between being made and being sent (new in this run). |
| `shapes.js` | Catalog slots and shapes to prompt parts (`text`, `text-or-blocks`, `messages`, `text-or-parts`, `text-or-messages`, `text-or-list`, `[*]` paths, `roleArg`, `textRole`, `templateVars`, `remoteReason`). |
| `values.js` | Vals (text / placeholder / dynamic atoms), whole-value transforms, field splits, and the op records edit contexts come from. |
| `fields.js` | Scanners for `.format`, `%`, templates and `.replace`, and the value-risk rule (new in this run). |
| `textops.js` | `textwrap.dedent` (3.13 and 3.14 algorithms), `inspect.cleandoc` (3.12 and 3.13), strip, expandtabs, and the edit contexts. |
| `strings.js`, `literals.js`, `unicode-names.js` | Literal decoding with a source map, encoding (SPEC 7), and the `\N{}` name table (CPython 3.12, Unicode 15.0, common blocks). |
| `segments.js`, `offsets.js`, `util.js` | Vals to SPEC segments, UTF-16 to UTF-8 byte offsets (BOM counted), labels. |
| `edithelpers.js` | `findLiteralAt` and `literalValue` for `core/edit.js`. |

## What this run changed, and why

The previous run's work passed the corpus, but probing found places where the shown text could differ from what the program sends. Each fix below has unit tests.

1. **Lists and dicts that change after they are made (the biggest one).** Before, `messages = BASE.copy(); messages.append(...)` lost the appended message, and so did an alias (`m2 = messages; m2.append(...)`), an item change (`messages[0]["content"] += "!"`) and a list passed to a function that appends to it. All four showed the list without the change, and none was flagged. `mutation.js` now classifies every mention of the container's name: in its scope, in nested functions, and in other project files that import it.
   - Reads are allowed: `len`, `print`, logging, `json.dumps`, f-strings, conditions, passing it to an AI call or to code outside the project, or to a project function that only reads that parameter.
   - `append` and `extend` written as statements in straight-line code before the call are applied in order (SPEC 5).
   - Other names for it are followed. A plain alias must change nothing. A copy (`x.copy()`, `list(x)`, `x + [...]`, `[*x]`) may grow but must not change the items. A loop variable is an item, so it must change nothing.
   - Anything else is dynamic, with a plain reason: a change in a loop, under a condition, in a nested function, through an item, by a stdlib mutator such as `random.shuffle`, or by being stored or returned.
   - The reading window ends at the call that sends the prompt. For a wrapper call site it ends at the wrapper call. So a change made between building a list and sending it counts, even when the list is used through another list.
   - A module or class list read from a function sees every top-level `append` (the body has run). A function's list read by a nested function does not, since the closure may run before or after the `append`; that case is dynamic.
   - A list a helper builds in a local is a new object on every call. A list a wrapper parameter receives from the caller must not be changed by the wrapper.
2. **Transforms over values filled in at runtime.** `textwrap.dedent(f"""...{x}...""")` used to assume `x` holds no line break. A value with a line break changes the common margin, and then CPython removes nothing.
   - Now `dedent` with an unknown value is exact only when (A) some literal line starts at column 0 with a non-space character and (B) no literal run of whitespace could end up alone on a blank line.
   - `cleandoc` with an unknown value is always dynamic.
   - `strip` is exact only when no literal whitespace past a value can be stripped (`f"{a}\n\nAnswer"` with an empty `a`).
   - `.format`, `%`, templates and `.replace` refuse text that a value could re-read: braces after a value in a template, any text after a value in a `%` format, and a value completing the `.replace` search string.
   - An f-string field whose expression is a constant (`{LANGUAGE}` with `LANGUAGE = "Spanish"`) takes part with its real text. It is still shown as a placeholder (SPEC 5).
3. **One edit check for every transform.** An edit context records the transform's whole input and the chunk's place in it. `forwardChunk` recomputes the transform with the chunk replaced. It accepts the edit only when every other part of the result stays exactly the same, and the value-dependence rules above apply again. The inverses (re-indent for dedent, re-pad for strip, head/margin/tail for cleandoc, doubled braces, `%%`) only propose text; `encodeContent` always verifies the proposal by decoding it.
4. **A non-AI call that looks like one.** Twilio's `client.messages.create(to=..., body=...)` was reported as an Anthropic call with an empty prompt. Now a match that is not confirmed and has none of the API's prompt arguments becomes a `possible-call` issue. Not confirmed means the client comes from a package other than the entry's, or the file doesn't import the entry's package.
5. **Callees and classes imported under another name** (`from acme import complete as done; done(...)`) were not matched. Now they are.
6. **Writes from elsewhere.** These now make the value dynamic:
   - `module.NAME = ...` from any project file;
   - `obj.ATTR = ...`, `setattr(...)` or a `__dict__` change on an object that may be the class, or one of its instances, whose class attribute is read;
   - a subclass in any project file (not only the same module) that redefines the attribute;
   - `self.a, self.b = ...` tuple targets, which are now seen too.
7. **A name bound only under a condition, read after its scope ran.**
   - In a class body it is dynamic, since a base class may supply it.
   - At module level it is dynamic when a star import or a builtin of the same name could supply it.
   - Otherwise the only other outcome is a NameError, so nothing is sent and the value is exact.
8. **Smaller fixes.**
   - `"{:{}} {}".format(a, w, b)` now numbers the nested `{}` too.
   - `"<%s>" % {"a": 1}` treats the dict as one value when there is no `%(key)s`.
   - `%5%` is refused as unreadable instead of being guessed.
   - Repeated `.replace` text is editable only once.
   - Text files go through `project.read()`, so they get the real-path check that keeps links from leading outside the project.
   - The line-ending tie rule matches `core/files.js` (the first one seen).

## Deviations from SPEC.md

1. **Dict items set after the literal are dynamic.** `PROMPTS["k"] = ...` gives "assigned in more than one place", as SPEC 5 says ("reassigned → dynamic"); the corpus `reassigned_elsewhere` case expects this. Only lists grow by `append`/`extend`.
2. **An unconfirmed match without prompt arguments is a `possible-call` issue** (item 4 above). SPEC 3's `requiresPackage` covers generic chains. This also covers a client positively made by a non-AI package.
3. **Additive catalog fields** are read as `core/catalog.js` documents them: `receiverFrom`, `requiresSlot`, `nestable`, `roleArg`, `textRole`, `remoteReason`, `templateFormatArg`, `dynamicDecorators`, `providerByPackage`, plus the `http`, `remoteSources`, `roleAliases` and `blockTypes` tables.
4. **`literal` has extra plain fields** that edit.js needs: `atEnd` (the chunk touches the closing quotes) and `ctx` (one edit context per transform, in `transforms` order). Transform names carry their arguments: `strip:" \n"`, `replace:"NAME"`. The split ops `format`, `percent`, `template` and `mustache` are listed as transforms too, because they change how the literal reads.
5. **Values that depend on the Python version are dynamic.** CPython 3.14 rewrote `textwrap.dedent` and 3.13 changed `inspect.cleandoc`. When the old and new algorithms disagree on a text (form feeds, other Unicode whitespace on blank lines), the value is dynamic instead of picking a version.

## Assumptions (documented, not guessed per call)

- **Code outside the project does not change the lists or dicts it is given.** The exceptions are the known stdlib mutators (`random.shuffle`, `heapq.*`, `bisect.insort*`, `operator.setitem`...). Project functions are checked; calls Recall can't resolve at all are treated as escapes, unless they are written like a catalog AI call.
- **No monkey-patching.** That means no `globals()[...] = ...`, `sys.modules[...].X = ...` or `exec`. Attribute writes and `setattr` in the project are checked; these are not.
- **A relative `open("prompts/x.txt")` path** is read relative to the project root or the file's own folder. When both hold such a file, the value is dynamic ("could be one of several"). Paths built from `__file__` are exact.
- **A text file opened without `encoding=`** is read as UTF-8 but marked read-only when it holds non-ASCII text, since its characters then depend on the machine.

## Helpers for core/edit.js

Everything is exported from `src/core/python/index.js`.

- `encodeContent(literal, newValue)` → `{ ok: true, content }` or `{ ok: false, reason }`.
  - `content` is the new text between `literal.contentStart` and `literal.contentEnd` (UTF-8 byte offsets into the raw file, BOM included). Splice its UTF-8 bytes there.
  - It applies the inverse of every transform, encodes per SPEC 7, and refuses (`CANNOT_ENCODE`) unless `decodeLiteral(literal, content)` gives `newValue` exactly.
  - For `kind: 'file'` the content range starts after the BOM, so splicing keeps the BOM. Newlines are the file's newline; a CR in the new value is refused.
- `decodeLiteral(literal, content)` → `{ ok, value }`: the runtime value of that content, through the recorded contexts.
- `parsePython(text)` returns a Promise of a tree. `parsePythonSync(text)` works after `await loadPython()`. Call `tree.delete()` when done.
- `countPythonErrors(tree.rootNode)` gives the error count. Compare it before and after the edit, not against 0.
- `findLiteralAt(tree, text, byteStart, byteEnd, bom)` finds the string literal (or f-string text chunk, never a field) whose content holds that byte range. Pass the text exactly as parsed:
  - without the BOM, with `bom = 3` (or `true`);
  - or with the BOM kept as a leading U+FEFF, with `bom = 0`. Tree-sitter parses that too.
  - After an edit, use the new range: `[contentStart, contentStart + byteLength(content))`.
- `literalValue(handle, text, literal)` → `{ value, editable, readonlyReason? }`. Pass the segment's LiteralInfo so the recorded contexts are used. With a plain list of transform names it recomputes over that one string (fields unknown).
- Check on the round trip: `literalValue(findLiteralAt(newTree, newText, start, newEnd, bom), newText, literal).value === newValue`. `test/unit/python-edit.test.js` does exactly this for every literal kind.

## Recommendation for the owner

jennie's main prompt is `self.system = SYSTEM_PROMPT.format(apps=...)`, set in `__init__` and read in `pick_app`. SPEC 5 reads class attributes from the class body only, and the corpus case `class_attributes` asks for `self.X` set in `__init__` to be dynamic. So the app shows it as "set on the object when the code runs".

A guarded rule would read it exactly:

- the attribute is set once, by a plain assignment at the top level of `__init__`;
- it is not also a class attribute;
- no base or subclass sets it;
- there is no `__setattr__` or `__getattribute__`;
- there is no `super().__init__()` after the assignment;
- no other project code assigns `<obj>.attr`, or calls `setattr`, on an object that may be this class.

I wrote and tested that rule and then took it out to follow the SPEC and the corpus. It could come back as a SPEC change. The checks reuse `mutation.attributeAssignments` and `resolve.subclassesOf`, which already exist.

## Limits worth knowing

- `\N{name}` resolves only names in the bundled table. Any other name is a dynamic piece and makes the literal read-only.
- Edit contexts hold a copy of the transform's input for each edited chunk, so a long dedented prompt with many fields grows the inventory.
- `self.X` from `__init__` is followed only to find which client an object holds (receiver matching), never for prompt text.
- An empty f-string chunk (`f"{x}"`) has no text segment, so nothing can be typed before a field that starts the string.
