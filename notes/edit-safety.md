# Edit-safety notes (an adversarial review of Save)

Task: edit-safety (2026-10-17). I own `test/unit/edit-adversarial.test.js` and this file. I changed no source file.

## What I tried

I looked for any input where Save would do one of these:
- change bytes outside the literal content;
- corrupt the file or add a syntax error;
- write a runtime string that differs from what was typed;
- leave a temporary file behind;
- write without verification, or skip the FILE_CHANGED check.

1. **I read the code:** `src/core/edit.js`, both literal codecs (`python/strings.js`, `python/textops.js`, `js/strings.js`, `js/escapes.js`), main's `trustedEdits`, and the renderer's piece model.
2. **Fuzzing with independent readers.** The scripts were throwaway, in the session scratchpad. Each save was checked by a reader that shares no code with the scanner:
   - JS: Node evaluates the saved initializer with `vm`.
   - Python: my own port of CPython 3.12's string tokenizer evaluates the saved literal. It covers prefixes, quotes, escapes, f-string `{{ }}` and `\{`, and universal newlines.
   - Transforms: direct ports of `textwrap.dedent` (3.13 regex version and 3.14 split version), `inspect.cleandoc` (3.12 and 3.13) and `str.strip`.
   - Values came from a list of tricky characters: backslashes, every quote, quote runs, braces, `${`, `$`, CR/LF/CRLF, tab, NUL and other controls, NEL, LS/PS, BOM, emoji, CJK, lone surrogates, `\N`, `\x`, `\u`, backslash-newline.
   - Files came in LF, CRLF and BOM variants.
   - About 2,400 saves: JS literals about 1,070, Python literals 690, Python transforms 600, and 25 multi-chunk dedent saves. Most dedent and cleandoc templates with a value filled in at runtime are rightly not editable.
   - **Nothing in edit.js or the encoders failed.** No mismatch, no write on refusal, and no leftover temporary file. Every byte outside the content stayed the same.
   - The only odd result was the NUL case (finding 6).
3. **Targeted probes:**
   - adjacent literals (`"a""b"` emptied, which would make `"""`);
   - empty template chunks;
   - inner literals of f-string fields;
   - framework template rules (LangChain, LangGraph, ADK, LlamaIndex, CrewAI);
   - mustache and f-string braces across `+`, `.join` and `${}`;
   - Python files that already have parse errors;
   - one literal read twice in one prompt;
   - the write path (through the `io` seam).

   edit.js held in every case except findings 5 and 6. The guards that held:
   - the re-parse;
   - token and content boundaries;
   - the project re-read;
   - the FILE_CHANGED check before the read and again before the rename.

## Findings

Severity is about the owner's rule that text shown or saved equals what the program sends.

1. **High. Google ADK instructions are given LangChain brace rules** (catalog `google.adk.LlmAgent`, Python and JS: `templateVars: 'braces'`).
   - ADK fills an instruction with `inject_session_state`, using `re.sub(r'{+[^{}]*}+', ...)`:
     - a match whose inner text is not a state name is kept as it is, braces included;
     - a state name is replaced, braces included.
     - So `{{` is not an escape. ADK's docs point to an InstructionProvider for literal braces.
   - What Save does: typed `Reply as JSON {'greeting': 'hi'}` is written as `{{'greeting': 'hi'}}`, and ADK sends the doubled braces. A typed `{name}` becomes `{{name}}`, which ADK replaces with the state value, or fails on with a KeyError.
   - Reading has the same problem: existing `{{"k": 1}}` is shown as `{"k": 1}`.
   - Test: B1.
   - Fix: give ADK its own template syntax. Text with a brace pair whose inner text is a state name can't be written literally: CANNOT_ENCODE. Other braces are written single.
   - ADK for JS (`@google/adk`) very likely injects the same way. I could not check it here.
2. **High. LlamaIndex `PromptTemplate` (and `ChatPromptTemplate` messages) are given LangChain brace rules.**
   - `format()` calls `llama_index.core.prompts.utils.format_string`, which is `SafeFormatter`: `re.sub(r"\{([^{}]+)\}", known key or keep)`. It never turns `{{` into `{`.
   - What Save does: typed `{'ok': true}` is written `{{'ok': true}}`, and LlamaIndex sends the doubled braces.
   - Test: B2.
   - LlamaIndex.TS `PromptTemplate` (catalog, JS) has the same assumption. I could not check its formatter here.
   - **CrewAI** (`Agent` role/goal/backstory, `Task` description/expected_output) is also `'braces'`. Its interpolation changed between releases: recent `interpolate_only` replaces `{identifier}` only and has no `{{` escape. Treat it as version-dependent (read-only) until checked against the installed crewai.
3. **Medium. LangChain JS mustache templates are read and checked one literal at a time.**
   - mustache.js opens a tag at `{{` and closes it at the next `}}`, wherever the braces came from. Three cases fail:
     - A `{` typed at the end of `'Hello '` in `'Hello ' + '{world} {{name}}'` makes the template `Hello {{world} {{name}}`. That is one tag, so the text is lost (B3a). `.join('')` and `fromMessages([['system', a + b]])` behave the same.
     - A `{` typed before `${x}` opens a tag when x is empty or starts with `{` (B3b).
     - `'Hello {{' + 'name}}!'` is shown as plain, editable text, while LangChain fills in `name` (B3c).
   - The Python analyzer already refuses all three, with "a template field is split across several pieces" and "the braces next to a value … would be read differently". The JS analyzer needs the same whole-template check for mustache. For values next to template text it needs the same rule in f-string format too.
4. **Medium (renderer). One piece can show another place's text.**
   - `pieceKey` (app.js) is made of file, ranges and transform names. It leaves out the edit context.
   - In `(A + "|" + A).strip()` with `A = "  hi  "`, the two readings of `A` are `"hi  "` and `"  hi"`. They become one piece, and `renderSegment` shows `piece.value` (`"hi  "`) at both places. The prompt is displayed as `hi  |hi  `, while the program sends `hi  |  hi`.
   - Both places are also shown editable, but main then refuses the save ("read in more than one way").
   - Test: B4.
   - Fix: give such places separate pieces, or show the place's own value read-only.
5. **Low. A temporary file can outlive a failed save.**
   - `removeQuietly` tries `unlinkSync` once. If that is refused (EBUSY or EPERM from an antivirus or indexer, which is common on Windows right after a write), `.<name>.rc-tmp-…` stays in the user's project and nothing says so.
   - SPEC 7.5 says it never outlives the call.
   - Test: B5. It uses the io seam: EXDEV on the rename, then one EBUSY on the delete.
   - Fix: retry the delete like the rename, and mention a leftover in the WRITE_FAILED message.
6. **Low. NUL in a Python raw string gives the wrong refusal.**
   - The raw encoder writes a NUL byte, which CPython rejects in source. Only the re-parse catches it, as VERIFY_FAILED "the change would add a syntax error to the file". The file is not written.
   - SPEC 9 says refused cases are CANNOT_ENCODE.
   - Test: B6.
   - Fix: refuse NUL in `encodeRaw` with a plain reason.

## What held (Part A, passing)

- JS `'…'`, `"…"`, template whole/head/middle/tail, and `String.raw` whole/head. 12 tricky values each, LF, plus template kinds in CRLF + BOM. Every save evaluates in Node to exactly the typed text, or is refused with the file untouched.
- Python `'…'`, `"…"`, `'''…'''`, `"""…"""`, `r`, `R"""`, `f` head/tail, `f"""`, `rf`, `Rf"""`, `u`, and implicit concatenation with and without a space. 15 tricky values each, LF, plus triple-quoted kinds in CRLF + BOM. All exact by the CPython tokenizer port.
- Python `textwrap.dedent`, `dedent(...).strip()` and `.strip()` saves: exact on both dedent versions.

## Decisions

- **Part B tests fail on purpose.** They are the evidence and stay red until each finding is fixed. Each one passes for either kind of fix: a refusal that writes nothing, or a save whose runtime text is exactly what was typed.
- **The runtime references for B1–B3 are small ports of the libraries' own formatting code**, named in the test comments: ADK `inject_session_state`, LlamaIndex `SafeFormatter`, and mustache.js tag scanning. They are from the libraries' published source as I know it. No library is installed here, and none was run.
- **Part A uses its own readers on purpose**, not `decodeLiteral`. A shared bug in decode and encode would otherwise pass unseen.
- **Cost:** Part A takes about 30 s, mostly the Python literal grid. `node --test` runs files in parallel.
- **No deviations from SPEC.md.**
