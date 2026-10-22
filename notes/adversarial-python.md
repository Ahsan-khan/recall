# Adversarial Python cases

Task: adversarial-python (2026-10-17). Owner of `test/corpus/adversarial/python/**` and this file. I changed nothing in `src/`.

The job: write tricky cases from what real Python code does, run them, and report every failure with whether the analyzer or my expectation is wrong.

## What is here

41 cases in `test/corpus/adversarial/python/`, in the corpus format (SPEC 9):

- 33 single files: `<case>.py` + `<case>.expected.json`;
- 8 projects: a folder with `expected.json` at its root (`py_pkg_layout`, `py_star_imports`, `py_all_reexports`, `py_module_shadowing`, `py_text_file_traps`, `py_star_overrides`, `py_open_default_encoding`, `py_module_attr_writes`).

Every file starts with a header comment: `Case:` (or `Project:`), `Tests:`, and `Expected:` (why the expected value is right). Every function and class name starts with `adv_` / `Adv`, so nothing collides with the main corpus.

| Topic asked for | Cases |
|---|---|
| Wrappers with defaults and `**kwargs` | `wrapper_kwonly_defaults`, `kwargs_forwarding`, `wrapper_defaults_timing`, `mutable_default_history`, `async_wrappers` |
| Prompts in other packages | `py_pkg_layout`, `py_module_shadowing` |
| Class-based prompt builders | `class_prompt_builders`, `class_scope_traps`, `method_override_dispatch`, `class_attr_writes` |
| Dataclass defaults | `dataclass_defaults`, `instance_config_classes` |
| Enum values | `enum_values` |
| Dict-of-prompts lookups | `dict_prompt_lookups` |
| Parenthesised implicit concatenation with comments | `implicit_concat_comments` |
| f-strings with format specs and nested quotes | `fstring_specs_quotes`, `fstring_brace_traps` |
| `%`-format with a dict | `percent_dict_format` |
| dedent with tabs | `dedent_tabs`, `dedent_line_separators`, `dedent_fstring_wrapper` |
| CRLF + BOM | `crlf_bom_mix`, `py_text_file_traps` |
| Emoji in triple quotes | `emoji_triple_quotes`, `named_escapes` |
| functools.partial | `functools_partial` |
| Jinja templates (dynamic) | `jinja_templates` |
| Lambda wrappers | `lambda_wrappers` |
| Reassignment in try/except (dynamic) | `try_except_reassign` |
| typing.Final constants | `typing_final` |
| `__all__` re-exports | `py_all_reexports`, `py_star_imports` |
| `from x import *` | `py_star_imports`, `py_star_overrides` |
| Extra traps | `string_ops_traps`, `replace_count`, `sdk_method_aliases`, `latin1_coding`, `py_open_default_encoding`, `py_module_attr_writes` |

## How the expectations were made and checked

- **By hand from Python's rules and SPEC 5**, first, before reading `src/core/python`. I read the analyzer only after the first run, to explain the failures and to aim rounds 2 and 3.
- **Checked with CPython 3.12.15.** Python is not on PATH, but uv already had `cpython-3.12.15` installed (`%APPDATA%\uv\python`). I used it with `-I`, and never ran a case file:
  - every case file parses with `ast.parse` on its raw bytes (that also applies the BOM, the latin-1 coding line and CR LF);
  - every module-level assignment made only of literals and `textwrap.dedent` / `inspect.cleandoc` / `strip` was evaluated from the parsed tree and compared with the key;
  - small separate snippets confirmed the claims the keys rest on: `str()` of a `(str, Enum)` member is `"AdvTone.FORMAL"`; `.format` and `%` apply to the whole implicit concatenation; `"%%(name)s"`; dict-display key order and `**` order; dataclass and NamedTuple constructor values; `__post_init__` with `object.__setattr__`; `f"\{name}"` (a SyntaxWarning, the backslash stays); dedent over a substituted multi-line value; the text-file reads (`read_text`, `utf-8` vs `utf-8-sig`, `newline=""`, `read_bytes`); `importlib.util.find_spec` for package-vs-module precedence (it finds modules without running them); and `open()` without `encoding=` on this PC (cp1252, so UTF-8 bytes become mojibake).
  - Facts I could not run here: Python 3.13's `str.replace(..., count=1)` keyword and pydantic/attrs behaviour come from their documentation.
- **Written by a script.** The sources and keys were generated (scratch generator, not kept in the repo). Each key's line comes from a marker in the source; statuses are computed from the segments and checked against the declared one; `textSources` ranges were found in the raw bytes and checked by slicing (each sits exactly between the literal's delimiters).

## Exact-byte files (keep their bytes)

An editor that changes line endings, trims whitespace or re-encodes will break these:

- `crlf_bom_mix.py`: UTF-8 BOM and CR LF on every line.
- `latin1_coding.py`: encoded in latin-1 (bytes 0xEA, 0xE9), with a `coding: latin-1` line.
- `dedent_tabs.py`: real tab characters inside the dedent/cleandoc literals.
- `dedent_line_separators.py`: a raw U+2029 inside the `PARAGRAPH` literal; the other separators are escapes and must stay escapes.
- `emoji_triple_quotes.py`: the `\U0001F600`, `\u00e9` and `\x41` escapes must stay escapes (ten, six and four ASCII characters).
- `py_text_file_traps/prompts/`: `crlf.txt` and `keep_crlf.txt` are CR LF; `bom.txt` and `bom_sig.txt` start with a BOM.
- `fstring_brace_traps.py`: line 23 holds `\{` on purpose (a SyntaxWarning in 3.12, not an error).

Note for whoever edits these: the Write tool in this session turned `\u2028` written in a JS file into a raw line separator, which broke the script once. Write such text with char codes.

## Conventions I followed (where SPEC leaves a choice)

The main corpus's conventions (`notes/corpus.md`) apply: line = the callee's first token; slot names; `[*|messages]` for an unreadable messages list; every dynamic reason is `*`; a dynamic expr is the innermost expression that could not be read, or the name when the name has several bindings. Mine on top:

1. **An SDK method used as a value** (passed to `functools.partial`, `asyncio.to_thread`, `executor.submit`) is expected as an `unresolved-call` issue at that line. SPEC 0 only says "listed, with the reason"; a call site at the later call would satisfy it too.
2. **A method alias that is called with readable arguments** (`create = client.messages.create; create(...)`) is expected as a normal call site.
3. **`str(x)` is a placeholder**, like the f-string field `{x}` it equals (the analyzer's choice; I adopted it).
4. **A BOM at the start of a text file opened with `encoding="utf-8"`** is a dynamic piece named `BOM` (the analyzer's choice: it is invisible, and SPEC 7 keeps a file's BOM out of its editable text).
5. **A non-UTF-8 source file** gets a `read-error` issue and no call (SPEC 4.2 reads sources as UTF-8; the analyzer's choice, which is safe).

## Expectations I changed after the first run, and why

Only where my key asked for "dynamic" while the analyzer read a value that is certainly what Python sends, or where the analyzer's choice is safe and SPEC-consistent:

- `dataclass_defaults`: `CUSTOM.style` is "Answer in bullet points." (the dataclass `__init__` only stores the keyword). I had expected dynamic.
- `string_ops_traps`: `"=" * 12` is twelve "=". I had expected dynamic.
- `py_text_file_traps`: the BOM piece (convention 4). I had expected a literal U+FEFF.
- `latin1_coding`: `read-error` (convention 5). I had expected the decoded French text.
- `enum_values`: `str(AdvTone.FORMAL)` is a placeholder (convention 3). I had expected dynamic.

No expectation was changed to accept a text that differs from what Python sends.

## Results (run 2026-10-17, `node test/run-corpus.js adversarial/python`)

41 cases: 25 pass, 16 fail. The whole corpus: 221 cases, 188 pass; the other 17 failures are in `adversarial/js` (another member's). All 180 non-adversarial cases pass.

### Wrong text or a silent miss (the analyzer is wrong)

| Case | What the analyzer shows | What Python sends | Where |
|---|---|---|---|
| `decorated_wrappers` | a wrapper call site with user text "Hi" | "PREFIX: Hi" (the decorator prepends) | `index.js` `findCallers`: an unknown decorator only sets `unseen`; the visible calls are still expanded as direct calls of the undecorated function |
| `py_all_reexports` | system "Base system." | "Override system." (the later star import wins) | `resolve.js` `fromStarImports` returns the first star import that exports the name |
| `py_star_overrides` | system "App default system."; greeting "Hello from settings." | "Defaults system." (a star import after the literal rebinds it); the greeting may come from a local override module | `resolve.js` `pickBinding` drops star bindings (`b.kind !== 'star'`), so a later or optional star import never counts as a second binding |
| `py_module_shadowing` | "From prompts.py (shadowed by the package)." | "From the prompts package." (a regular package beats a same-named module) | `project.js` `findModuleAt` checks `x.py` before `x/__init__.py` |
| `method_override_dispatch` | a wrapper call site "You write essays." / "Essay about the sea" at `self.adv_write("the sea")`; system "You are a generic bot." in `adv_chat` | "You write poems." / "Poem about the sea" (only the subclass exists); the persona may be the pirate's | `resolve.js` `instanceAttr` returns a method for an unknown `self` without the subclass check it applies to attributes |
| `mutable_default_history` | second call: only "Second question?" | both questions (the default list is shared) | `resolve.js` `bindArgs` re-evaluates the default `[]` at every wrapper call |
| `instance_config_classes` | "Tuple default.", "Alias default.", "Frozen custom.", "Attrs default.", "Model custom." | "Tuple custom.", "Alias custom.", "Frozen custom. Always cite sources.", "Attrs custom.", "Model custom. Never share secrets." | `resolve.js` `classKind` recognises dataclasses by the decorator's spelled name only, NamedTuple/attrs classes fall back to the class default, `__post_init__` writes through `object.__setattr__` are not seen, and pydantic validators are ignored |
| `class_attr_writes` | "Original system.", "Note." through `ClassName.X` | "You are reconfigured.", "Note. (beta)" | `resolve.js` `classAttr` has no write check (`instanceAttr` has one, and the `self.SYSTEM` read in the same case is correctly dynamic) |
| `replace_count` | "Name: Cy. Again: Cy." for `.replace("NAME", "Cy", count=1)` | "Name: Cy. Again: NAME." (Python 3.13+; a TypeError before) | `resolve.js` `replaceCall` checks the positional count but ignores a `count=` keyword |
| `sdk_method_aliases` | nothing for four AI calls | `create = client.messages.create; create(...)`, `self._complete = ...create; self._complete(...)`, `asyncio.to_thread(client.messages.create, ...)`, `pool.submit(oai.chat.completions.create, ...)` all send prompts | `index.js` `matchCall` only sees calls whose callee chain ends in a catalog chain; a method used as a value is never seen |
| `functools_partial` | nothing for `functools.partial(client.messages.create, ...)` | the later call sends a prompt | same as above (the partial over a wrapper is handled correctly) |
| `py_open_default_encoding` | "Réponds en français." (read-only) | "RÃ©ponds en franÃ§ais." on this PC (cp1252) | `resolve.js` `fileText`: a documented assumption (`notes/python.md`), but the text depends on the machine |

### Readable text left dynamic, or a misleading reason (the analyzer is safe but less exact)

| Case | Gap |
|---|---|
| `class_prompt_builders` | a `@classmethod` helper called through its class: `cls` is bound as "missing argument", so `cls.SYSTEM` and `" ".join(cls.RULES)` are dynamic (SPEC 5 lists `cls.X`) |
| `lambda_wrappers` | a lambda bound to a name is never treated as a wrapper (`findCallers`: `F.kind !== 'function'`), so `adv_one_word("Capital of France?")` is not its own call site; the lambda's own site shows `{{q}}` |
| `py_pkg_layout` | `from . import tone` in a package `__init__`, read from another module, gives "refers to itself" instead of the `tone` submodule |
| `py_star_overrides` (TIP) | a name that reaches a module through two star imports is "defined outside the files Recall read", although it is in a project file |
| `enum_values` | `"Style: " + AdvTone.FORMAL` on a `(str, Enum)` member is dynamic with the reason "an Enum member, not its text"; the member is a str, so the text is exact |

### Where my key might be the one to change

- `method_override_dispatch`, `mutable_default_history`: I expect the functions' own call sites with placeholders / a dynamic list. Other accurate shapes exist (for example call 1 of `adv_history_chat` is exactly "First question?"); the analyzer's current output is wrong either way.
- `lambda_wrappers`: if the owner decides lambdas are not wrappers, the key should keep the lambda's own call site instead.
- `functools_partial`, `sdk_method_aliases`: the issue kind (`unresolved-call`) and the choice of issue vs call site are conventions (1 and 2 above).
- `enum_values`: if a dynamic `+` on str-mixin enums is acceptable, change that line (but not its reason).
- `py_open_default_encoding`: this contradicts a documented analyzer assumption; it needs the owner's decision.

## What passed (worth knowing)

`**kwargs` forwarding and `**dict` splats into SDK calls; keyword-only and positional-only defaults; `system = system or ...` kept dynamic; duplicate dict keys, `{..., **BASE}` order, `.update()`; comments inside implicit concatenation and `.format` on an implicit concatenation; every hard f-string field (`:,.2f`, `!r:>10`, nested specs, `%Y-%m-%d %H:%M`, `=` with spaces, `!=`, lambdas, `'}'` and `\n` inside fields, emoji fill, multi-line fields with comments, `{{{x}}}`, `\{`); `%` with dicts, flags and `%%(name)s`; dedent with tabs, escapes and U+2028 / U+2029 / CR / U+0085; cleandoc's `expandtabs`; BOM + CR LF byte offsets; ZWJ emoji and CJK byte offsets; `\N{...}` in plain, f-, raw and raw-f strings; Jinja and `string.Template` as dynamic; LangChain jinja2 vs f-string templates; try/except bindings; `typing.Final` and bare annotations; `__all__` with `+=` and `_private` names; text files with CR LF, BOM, `utf-8-sig` and `newline=""`; def-time defaults vs call-time globals; dedent over an f-string at wrapper call sites; module attributes changed from another file; class-body scoping; instance shadowing and subclass overrides of attributes.

## Deviations from SPEC.md

- `"file"` in project expected.json (as in the main corpus).
- `textSources` in `crlf_bom_mix` and `emoji_triple_quotes` (the runner compares it).
- No package was installed. CPython 3.12 was already present through uv.
