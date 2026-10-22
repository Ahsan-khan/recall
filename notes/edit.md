# Edit notes (saving a prompt into its file)

Task: edit (2026-10-17). Owner of `src/core/edit.js`, `test/unit/edit.test.js` and this file.

`applyEdits(root, file, edits, { expectedSha256 })` (SPEC 7) resolves to `{ ok: true, sha256, changed }` or `{ ok: false, code, message }`. `core/index.js` re-exports it, and `src/main/scan-host.js` runs it in the save worker. It never throws for a refusal. It throws only if something unexpected fails during the write itself, which scan-host reports as "outcome unknown".

## How it works

1. **The file.**
   - `file` must be inside `root` after links are followed. It must not be a link itself (the rename would replace the link with a copy) and must not have a second name on disk (a hard link would split).
   - Its bytes must hash to `expectedSha256`, else `FILE_CHANGED`.
2. **Each edit** (`{ source, newValue }`):
   - `source.file` must be the file, and `source.literal` must fit it. That means a known `lang` and `kind`, a content range on UTF-8 character boundaries, after any BOM, inside the literal token, and the whole file for kind `file`. A literal must also sit in a file of its own language.
   - The old content must decode to a string with the literal's rules.
   - If `newValue` equals that value, nothing is written for it, so the original escapes stay. The reading is still checked after the splice.
   - Otherwise the language helper encodes the new value. Its refusal is `CANNOT_ENCODE`, with the helper's reason as the message.
3. **Grouping.** Edits of one content range form one change. Every reading that changes must need the same new bytes there; otherwise it is `CANNOT_ENCODE` ("read in two ways here that need different source text"). The same SourceRef with two new values, or overlapping ranges, is `INVALID_INPUT`.
4. **Splice.** From the highest offset down, on the byte buffer.
5. **Checks before anything is written** (SPEC 7.4):
   - **The bytes.** Every byte outside the edited ranges is unchanged. The new file is still UTF-8 with the same BOM.
   - **Python encoding.** A Python file keeps its PEP 263 declaration. A file that declares an encoding other than UTF-8 can only take ASCII, so anything else is `CANNOT_ENCODE`.
   - **Still scanned.** The file must not grow past 2 MB. A JS/TS file must not start to look minified (lines averaging over 500 characters). Either would make the next scan skip it and its prompts drop out.
   - **Re-parse.** The parser's error count must not grow. Each edited literal must be found again at its new range: the same kind, prefix and quote, with its token and content boundaries exactly where the old ones map to. It must decode, with its transforms and the scan's edit contexts, to exactly `newValue`, and stay editable.
   - **Re-read the project (beyond SPEC 7.4, see the decision below).** The analyzers read the project twice: once with the file as it is, once with the new bytes.
6. **Write atomically.**
   - The new bytes go to a temporary `.<name>.rc-tmp-<12 hex>` in the same folder. It is created with `wx` (exclusive), given the file's mode, and flushed.
   - Just before the rename, the file is read again. If someone saved it meanwhile, the result is `FILE_CHANGED`, and their text is kept.
   - The rename is retried on `EPERM`/`EBUSY`/`EACCES` (antivirus and indexers on Windows), 6 times with growing waits (about 0.8 s in all).
   - On POSIX the folder is synced afterwards. The temporary file is removed on every failure.
7. **The result.** `changed` holds the new byte range of each changed content, in file order.

### Helpers used

| Python (`src/core/python`) | JS (`src/core/js`) |
|---|---|
| `decodeLiteral(literal, content)`, `encodeContent(literal, value)` | `decodeLiteral(content, literal)`, `encodeContent(value, literal)` |
| `parsePython(text)` (async; `tree.delete()` after), `countPythonErrors(root)` | `parseJs(text, fileName)`, `countJsErrors(sf)` |
| `findLiteralAt(tree, text, byteStart, byteEnd, bomBytes)`, `literalValue(handle, text, literal)` | `findLiteralAt(sf, text, byteStart, byteEnd, bom)`, `literalValue(handle, text, literal)` / `literalValue({ text, bom, literal })` |

- Nothing was missing, and edit.js puts both behind one small adapter.
- For the re-read it also uses the analyzers (`analyzePython`, `analyzeJs`), `core/index.js` `normalizeCall` (so readings compare as the same plain data as the inventory), and `core/files.js` (`openProject`, `makeProject`, `buildPrefilter`, `decodeUtf8`, `pythonCodingCookie`, `pythonEncodingProblem`, `looksMinified`, `MAX_FILE_BYTES`, `normalizeRel`, `isInside`).

## Decisions

1. **The project is read again before writing.**
   - **Why.** A check of each literal alone can't see three things. I reproduced each one before deciding:
     - **One literal read twice in one transform.** `textwrap.dedent(A + A)` gives two segments with the same byte range but different edit contexts. main keys sources without the contexts, so it sends one. Checked alone, `A = "  q\n"` passes against the other copy's old text, but at run time dedent removes the new margin from both copies.
     - **Several edits under one transform.** Two edits that are each fine can be wrong together: in `("Hi " "NA").replace("NAME", x)`, `"XNA"` and `"ME"` together make the search text appear.
     - **A shared literal that another prompt reshapes.** If `A` is edited where it is read plainly, and another prompt reads `textwrap.dedent(A + B)`, then `B`'s text changes there too.
     - The JS `('  a ' + ' b  ').trim()` with the first piece emptied is the same kind of case: `trim()` then reaches into the second piece.
   - **How.** The analyzers read the whole project twice, once with the file as it is and once with the new bytes, and edit.js compares the two readings call by call and segment by segment.
     - A text whose SourceRef is one the edits name must read exactly its new value. If it was editable, it must still be editable.
     - Another reading of an edited literal (other transforms, or a part of it through `.format`) may read differently, but must keep its shape (same segments, same placeholders).
     - Everything else must read exactly as before, at its shifted place. If not: VERIFY_FAILED, "the change would also change other text in the prompt at app.py line 9: “y↵” would become “  y↵”".
     - The same calls must be found, with the same parts. A new or lost `{placeholder}` is named in the message.
   - **Edits that are not where the scan found them.** Every edited SourceRef must appear, deep-equal, in the reading before. If not, a file the prompt uses changed since the scan: `STALE`. main checks only the edited file's hash, so this closes the gap for imported constants.
   - **Editability.** At least one reading of the SourceRef must be editable, else `NOT_EDITABLE` with the scanner's reason. A join separator repeated between items is one literal, and only its first reading is editable ("edit that one"). Editing it changes every repeat, and that is accepted.
   - **AI candidates.** In the reading after, the edited file is sorted into AI candidates again from its new text, as the next scan will be.
   - **What it caught that nothing else did.**
     - The corpus stress run (below) found two JS cases where text typed into LangChain template text would have become a template variable (see heads-ups).
     - It also catches text files opened without `encoding=`: once they hold non-ASCII text, they become machine-dependent.
   - **Cost.** A save costs about two analyses of the edited file's language, plus the rescan the caller does anyway. On a synthetic 300-file all-AI TypeScript project: scan 1.7 s, save 4.7 s. Python 300 files: save 0.45 s. Tiny projects: about 50 ms.
2. **Codes.**
   - SPEC's: `FILE_CHANGED`, `CANNOT_ENCODE`, `VERIFY_FAILED`.
   - Plain extras: `STALE`, `NOT_EDITABLE`, `INVALID_INPUT`, `READ_ONLY`, `WRITE_FAILED`.
   - `app.js` `saveErrorText` words the SPEC codes itself. It shows my message as "(detail)" for CANNOT_ENCODE and VERIFY_FAILED, so those messages are lower-case clauses with no full stop. The other codes go through its generic sentence, so their messages are whole sentences.
   - `saveNeedsRescan` already lists `STALE` and `FILE_CHANGED`.
3. **Read-only files are refused** (`READ_ONLY`), not made writable and back. On Windows the rename can't replace a read-only file anyway, and someone (or a tool such as Perforce) protected it.
4. **The mode is copied with `fchmod`** onto the temporary file before writing. Windows keeps only the read-only bit, so a mode test with 0o755 runs on POSIX only.
5. **Messages show text** quoted, with ↵ ␍ ⇥ for line breaks and tabs, cut at 48 characters.
6. **Only an unexpected error during the write throws.** Any other unexpected error before writing becomes `VERIFY_FAILED` ("an internal check stopped with an error (...)"), since nothing was written.

## Deviations from SPEC.md

1. **Extra result codes:** `STALE`, `NOT_EDITABLE`, `INVALID_INPUT`, `READ_ONLY`, `WRITE_FAILED` (decision 2).
2. **A stricter step 4:** the project re-read (decision 1). It only adds refusals. Every SPEC check is done as written.
3. **Kind `file` in JS keeps the text exactly as typed**, without applying the file's newline. That is the JS helper's documented choice (notes/js.md, deviation 1): Node's `readFileSync(p, 'utf8')` keeps `\r\n`, so changing it would change what the program sends. Python text files do get the file's newline, as SPEC says, because Python reads them with universal newlines.
4. **Read-only and hard-linked files are refused;** SPEC 7.5 doesn't say.
5. **Extra options for tests:** `catalog`, `analyzers`, `helpers`, `io`, in the same style as `scanProject`'s `analyzers` and `catalog`. The app passes only `expectedSha256`.
6. **`changed`** is the new byte ranges. SPEC names the field without saying which ranges.

## Limits worth knowing

- **The rename makes a new file.** It keeps the mode, but not Windows file attributes such as hidden, and not custom ACLs: it gets its folder's default permissions. On POSIX it belongs to the user who saved. This is normal for atomic saves, and rare for source files.
- **Other files are read from disk at save time.** A file another program changes while the save runs can make the two readings differ. The result is then VERIFY_FAILED or STALE, never wrong text written.
- **A save is slower than a check of one literal** (decision 1, "Cost").

## Heads-ups for other owners

- **JS analyzer (gap).** LangChain template text with no brace in it gets no template step (`js.steps` empty). Examples are `['ai', 'Label:']` in a `fromMessages` list, and the head chunk of `` `Answer in ${LANGUAGE}: {question}` `` (corpus `langchain_from_messages`, `langchain_template_mix`). The encoder then writes `{y}` as it is, and LangChain would read it as a new variable. edit.js refuses that save ("the new text would add or remove a {placeholder}"), so nothing wrong is written, but the edit can't be saved. Suggestion: always record the `vars` step on LangChain template text, braces or not. The unit test is written to pass both before and after that fix.
- **main.js.** `buildSourceIndex` marks a key read-only when any reading is. A Python join separator's repeats are read-only on purpose ("this is the same separator as above; edit that one"), so the app refuses to edit the separator at all, with that confusing reason. edit.js accepts the edit and every repeat updates.
- **core-base (`sharedBy`).** A literal read whole by one call and in parts by another is not linked. The parts come from `.format`, `%` or template fields in Python, and from `.trim()` or LangChain text in JS. sharedBy keys on the content range, and the parts have narrower ranges. Editing the whole reading changes the other prompt with no "Also used by" warning. edit.js allows it, since the literal really is shared, and the rescan shows it. Suggestion: link segments whose content ranges overlap.
- **Python analyzer.** `textwrap.dedent(A + A)` gives two segments with one source range and different edit contexts. edit.js catches the joint effect, but the UI shows two separate pieces for one literal.
- **app-main (speed, optional).** If the save job passed the stored inventory, edit.js could skip its first reading and halve the save time. It would then need the same exact-duplicate rule as `buildInventory`. Not done: the SPEC signature has no inventory.

## Tests

- `node --test test/unit/edit.test.js`: 42 tests, 40 pass, 2 skipped (a real file symlink needs Developer Mode on Windows, and the same rule is also tested through the io seam; the 0o755 mode test is POSIX only). About 14 s.
- **Round trips (SPEC 9).** A Python file with every literal kind and transform, and a TS file with every kind and tag, each also as CRLF with a BOM, plus text files read by Python (CRLF, BOM, `utf-8-sig`) and by JS.
  - For each of 12 tricky values (quotes, backslashes, a trailing backslash, newlines, tab, braces, `${`, emoji/CJK, empty, triple quotes, `%`, CR), a fresh copy is scanned. Every editable text the helper can encode gets the value in one save (several edits in one file).
  - Each written content is decoded back with its literal's rules, and the copy is scanned again. Every call must render exactly as before with the new values, and no byte outside the content ranges may change. The mode is kept and no temporary file is left.
  - Every value the helper refuses must be `CANNOT_ENCODE`, with the folder byte-for-byte and mtime-for-mtime unchanged.
  - The SPEC rules are asserted directly. Plain quotes, f-string chunks, `.format`, `%`, template text and JS strings/templates refuse nothing. Raw strings refuse exactly quotes, line breaks, CR and an odd trailing backslash (except a raw f-string chunk that does not touch the closing quote). `String.raw` refuses exactly backtick, `${`, CR and an odd trailing backslash.
- **Refusals.**
  - `CANNOT_ENCODE`: a raw string, `String.raw`, CR into a Python text file, non-ASCII in a latin-1 file, edges that `.strip()`/`.trim()` remove, and an indent that dedent removes.
  - `FILE_CHANGED` (edited or deleted).
  - `VERIFY_FAILED`, simulated two ways: a lying encoder caught by the re-parse, and an analyzer that changes another prompt after the edit. It also fires for real cases: `dedent(A + A)`, a shared constant reshaping `B`, a `.replace` join, `trim()` across pieces, a text file opened without `encoding=`, minified-looking JS, and a file over 2 MB.
  - `STALE` (an imported file changed).
  - `INVALID_INPUT`: bad hash, outside the folder, a missing folder, not a list, a non-string value, another file, overlapping readings, one source with two values.
  - `NOT_EDITABLE`: no literal, or a legacy octal escape.
  - `READ_ONLY`, a hard link, and a symbolic link.
- **The atomic write.**
  - The temporary file's name, folder and `wx` flag; the mode passed to `fchmod`; fsync before the rename.
  - A failed rename and a failed write (disk full) leave the file as it was and no temporary file.
  - A rename refused twice with `EBUSY` is retried and succeeds.
  - A file saved by another program just before the rename is not overwritten.
- **Several edits.**
  - Chunks of an f-string and a triple-quoted string in a CRLF file.
  - An emptied f-string chunk (its segment disappears), and an empty template chunk filled in.
  - Two edits under one dedent.
  - One literal through two readings: consistent values are one change, conflicting ones are refused.
  - A reading sent unchanged next to a change of the same literal.
  - A join separator's repeats.
  - Braces in LangChain template text.
  - A save that changes nothing writes nothing, and keeps `\x41` as written.
- **Every other rule, one test each,** mostly through the test seams (`helpers`, `analyzers`, `io`):
  - **The file:** a junction that leads outside, a folder, non-UTF-8 bytes, and a file lstat reports as a link.
  - **Malformed edits:** not `{ source, newValue }`; an unknown `lang` or `kind`; a JS literal in a Python file; kind `file` that is not the whole file; content outside its token; a range that is code rather than a string; the wrong quote.
  - **Bad ranges:** inside the BOM, inside a character, and over an f-string field (it no longer decodes).
  - **A helper that gets it wrong:** a syntax error, a moved quote, a read-only reading, a lone surrogate, a BOM appearing, wrong text-file content, missing helper functions, a helper that throws.
  - **The re-read:** the file changed between the first read and the re-read; an analyzer that throws, loses a call, changes a part, or changes what can be edited.
  - **The write:** a temporary name already taken, short writes, the file deleted just before the rename, no permission to create the temporary file.
- **Pieces:**
  - the two guards no real encoder reaches (bytes outside the edits, a new encoding declaration), tested directly;
  - the offset mapper at insertion points;
  - the overlay's candidate re-sorting;
  - the re-export from `core/index.js`;
  - `show()`.
- **Whole suite:** `npm test` gives 800 unit tests, 796 pass, 0 fail, 4 skipped (2 of them mine), and the corpus at 148/148.
- **Stress runs over the corpus.** These are throwaway scripts in the session scratchpad, not in the repo. They work on temp copies; the corpus is never written.
  - **Single edits:** every corpus case, every editable text, 4 values, 1968 edits. 1941 were written and verified by a rescan (the edited prompt reads the new text, every other prompt reads the same), and 23 were `CANNOT_ENCODE` exactly where the helpers refuse. The 4 other refusals are the 2 LangChain cases above and 2 non-ASCII edits of text files Python opens without `encoding=`. 0 problems.
  - **Several edits per save:** every editable text of each file in one save. 165 saves: 161 were written and verified, and 4 were the same justified refusals.
  - **CRLF + BOM variants of every corpus source file:** 1476 single edits. 1459 were written and verified, 15 were `CANNOT_ENCODE` as predicted, and 2 were the text-file refusals. 0 problems.
  - **Through the real save worker** (`scan-host.js` `runJob`, real core, temp project): a Python and a TS save, the `edited` phase, the rescan inventory, and `FILE_CHANGED` for an old hash. No extra file was left.
- **Not done: a copy of jennie.** Copying its source into the scratchpad was refused by the session's permission check (personal data), so the edit runs used the corpus instead. Only jennie's size and file list were looked at (read-only `du` and `find`). Nothing was copied out of it or written into it.
