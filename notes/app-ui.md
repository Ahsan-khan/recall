# app-ui notes

Task: app-ui (2026-10-16, finished 2026-10-17 after the pause). Owner of `src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/app.js`, `src/renderer/fixtures/**` and this file. Built against SPEC.md section 8. The real `src/main/preload.js` / `main.js`, `src/renderer/map.js` and `src/core/**` were read and used, never changed.

## What is there

| File | What it is |
|---|---|
| `index.html` | The shell: CSP (`connect-src 'none'`, scripts only from the app), the monstera sprite, the top bar, the stage, Settings and the question dialog. Loads `map.css`, `map.js`, then `app.js`. |
| `styles.css` | Recaller's Deep look (top bar `#082a1f`, the framed `#145640 → #0e3a2b → #06231a` canvas, white panels, ink `#0c2a1d`), Geist / Instrument Sans / Geist Mono from `./fonts`. |
| `app.js` | One classic script. The first half is pure logic (no DOM), exported under Node for tests; the second half is the page. |
| `fixtures/sample-project.js` | The sample app's source files as lines plus line ending and BOM flags (see "The fixture"). |
| `fixtures/build-sample.js` | Builds the Inventory from those sources; `--check` says whether `sample-inventory.js` is current. |
| `fixtures/sample-inventory.js` | The generated Inventory (SPEC section 2). CommonJS, or `window.RC_SAMPLE_INVENTORY` in a page. |
| `fixtures/fake-rc.js`, `fake-preload.js` | A fake `window.rc` with the real bridge's shapes, in memory only. |
| `fixtures/ui-harness.js` | Drives the page in an offscreen Electron window (never shown). |
| `fixtures/renderer.test.js` | 48 unit tests (`node --test`), two of them against the real core. |
| `fixtures/ui.e2e.js` | 32 checks of the real page with trusted input (`node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js`). |

## This run (2026-10-17): the fixture had drifted from the real core

The paused run had left everything written and passing. Checking it against the real core, which other members had kept building, showed that the fixture modelled several SourceRefs differently from what the core actually gives. The UI was right for the fixture but wrong for real scans:

- **Highlights went missing.** 38 of the 566 segments the real core reads in `test/corpus` got no highlight (never a wrong one), so the code view would have said "N pieces couldn't be lined up". Two reasons:
  - A string split by format fields, `%` fields or template variables gives several text segments with the same token and a content *sub-range*. The UI insisted a plain string's content start right after its quote.
  - JS template chunks use TypeScript's own tokens: the head `` `text${ ``, a middle `}text${`, the tail `` }text` ``. The UI expected every chunk to close with a backtick.
  - Fix: `refLooksRight` now checks each token's real edges (`literalEdges`) and that the content lies between them, in order. All of them now map exactly (689 of 689 at the last run), both with main's byte ranges and from plain lines.
- **The code view would have crashed** on read-only text with no `literal` (the real JS core gives these for a JSON value, a `ts-dedent` whose result depends on its version, the comma JavaScript puts between list items...). Fix: `markOf` outlines where such text comes from (`.hl-ref`) instead of reading a null content range.
- **A BOM'd file's whole-file ref starts at byte 0**, which main's byte ranges put before line 1 (byte 3). Fix: `viewByte` treats byte 0 of a BOM file as its first character, as `core/model.js` does.
- **Wording the real core exposed:**
  - role `'*'` (and JS `'unknown'`) showed as "*". It is now "Messages" or "Prompt", never a guessed role.
  - "Vercel AI SDK · AI SDK text generation" and "Aws-bedrock · Bedrock conversation" were repeating the provider. Provider aliases now drop the repeat.
  - A missing model said "model set at runtime", which was a guess: the core leaves `openai('gpt-4.1-mini')` and `ChatOpenAI(model=…)` unread. It now says "model unknown", with a tooltip.
- **Compare used its own rules.** Fix: it now mirrors `core/compare.js` exactly:
  - role aliases;
  - conversation turns paired in order, field parts paired by role;
  - empty parts dropped;
  - a runtime piece matches one or more values;
  - `normalizeExpr`'s repeated, brace-matched stripping.
  - Its lead sentence comes from the check's own `verification.diff`.
  - A unit test checks that the verdict equals `compare.comparePrompt` on 400 generated readings.
- **Fixture rebuilt to the core's conventions** (and a drift test keeps it there):
  - template head/middle/tail tokens;
  - f-string fields that cover their braces (`{ticket.id}`);
  - CrewAI strings with `transforms: ['template']`;
  - catalog API ids and labels from `core/catalog.js`;
  - the core's issue wording;
  - verifications and the reader-missed finding made by `core/compare.js`'s `compareFile`, exactly as `core/verify.js` makes them.
- **Sample project made real**, so the core reads it as the fixture says:
  - The Python agents moved from `agents/` to `workers/`. A folder named `agents` shadows the OpenAI Agents SDK, and the core missed the Refund agent.
  - `support/legacy.py` now makes a real `possible-call` (urllib3 to api.openai.com).
  - `gateway.ts` imports openai types, so it is an AI file; Claude's reader-missed finding there is realistic.
  - `digest.ts` takes text from `copy.json` (read-only, no literal).
  - `backfill_tags.py` reads `tag_rules.md` without `encoding=` (read-only).
  - The Onboarding dedent is editable, as the core says (the old read-only reason was invented).
- **The core kept changing during this run, and the drift test caught it.** Around 01:00 the core started following `renderTickets(tickets)` into its body in `render.ts`, and pointing the runtime piece at the expression that builds the text there. The fixture now does the same. Code regions are headed by what they hold, so a region with only that runtime piece says "Built while your app runs", not "Prompt text".
- **Also new:**
  - A reader-missed issue shows "What Claude read here", Claude's reading of the prompt it found.
  - `UNKNOWN_SOURCE` offers Scan again, as main's message asks.
  - The code-diff preview mirrors the core's own inverse for `format`, `template` (doubling `{ }`) and `percent` (doubling `%`). JS `template-vars` is mirrored only without braces, since SPEC's fields don't say whether it is f-string or mustache style.
  - When a file's line break isn't known, the plain-lines fallback tries CRLF too, and keeps only an exact match.
  - A focused read-only piece or chip gets a neutral ring instead of the green "editable" one.

## The screens

- **First run:** one filled button, "Open a project folder", and the SPEC sentence. Recent projects below it when there are any (a folder that's gone is greyed out, "Folder not found"). The top bar shows only the mark and Settings.
- **Opening a folder scans it at once** (one press). The first scan has its own calm screen with live progress ("Reading 4 of 26 files…"), a bar and "Reading only. Nothing in your project is changed."
- **Top bar:** mark and "Recall"; the project button (menu: Open another folder…, recent projects); the filled mint **Scan** (an outlined **Stop** while scanning or checking; main's `cancelScan` stops both); the progress text or the summary chips; List | Map; Settings. A 2px progress line runs under the bar.
- **Summary chips** use SPEC's wording ("16 prompts · 11 verified · 2 need a look · 3 built partly at runtime", plus "3 not checked") and filter the list when clicked. When space runs out they give way in this order: built partly at runtime, verified, not checked, need a look, then the total.
- **List view:**
  - search, matching "every word, in any order" over names, files, providers, models and prompt text;
  - folder groups that fold;
  - rows with a dot, the name, the provider and `file:line` (`· via ask()` for wrapper calls);
  - an "Edited" tag on a prompt with unsaved changes;
  - at the end, **"Couldn't be read fully"**: every issue, with its plain title and `file:line`.
  - An issue opens a panel with its message, Claude's reading when it has one, and the code around its line.
- **The prompt panel:**
  - the name;
  - the API words and the model ("model unknown" when the scanner didn't read it);
  - the `file:line` button, which scrolls to the code;
  - "Sent through ask() in support/llm.py:8" for wrappers;
  - the status lines;
  - then the parts as a document, **In the code**, the piece bar and the footer.
- **Map view:** `MapView.render(host, inventory, { selectedId, onSelect })` into `#map-host`; the same panel docks on the right when a prompt is picked (with a close button). Without `window.MapView` the pane shows "The map is on its way" and a button back to the list. `MapView.destroy()` runs when the list comes back.
- **Settings:** the key field (Save key, Remove), the wording from `keySource` / `keyProblem`, "Check every scan with Claude" (off and disabled without a key), and two lines on what the app never does.

## Editing: how it works

- **Pieces.** Every text segment is its own `contenteditable="plaintext-only"` span holding exactly one text node. Placeholders are green chips (template variables are outlined and show `{name}`), runtime pieces are grey chips with their reason. Chips and read-only spans can take focus but are never editable. Text without literal info is read-only: there is nothing to write back into.
- **Every input is cancelled in `beforeinput`** and applied to the piece's value by the app, so the DOM never holds anything but plain text: pieces can't merge, chips can't be deleted, formatting does nothing.
  - A deletion whose target range leaves the span, or Backspace/Delete at a piece's edge, is refused with a hint in the piece bar.
  - IME composition is the one input that can't be cancelled; it is read back at `compositionend`.
- **Paste, drop and cut are plain text** (their own handlers). Copy puts plain text on the clipboard. Line breaks become LF in values; the save writes the file's own newline.
- **Undo is per piece** (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z); typing and holding Backspace group into one step. "Undo this piece" in the piece bar and **Undo changes** in the footer revert to the file's text.
- **Dirty state per piece**, keyed by the literal's identity (`file|start|end|contentStart|contentEnd|transforms`, which is main's source key minus fields that can't differ within one scan). The same literal twice in one prompt (a `'\n'` join separator) is one piece shown twice; both spans change together. A whitespace-only piece with a line break gets a faint ↵.
- **Save to file** groups the dirty pieces by file and calls `rc.saveEdits(root, file, [{ source, newValue }], sha256)` once per file, with the file's scanned `sha256` from `inventory.files`. A text file the code reads isn't listed there; for it the hash `readSource` returned is sent, as main's notes (item 9) expect.
  - The inventory in the reply replaces the old one (or the app scans again when the reply has none), the prompt reloads and the footer says "Saved into workers/refunds.py".
  - A failure shows main's plain message. "Nothing was written" is said only when that is known (never for `SAVE_UNKNOWN`).
  - After `FILE_CHANGED`, `UNKNOWN_SOURCE` and the like, a **Scan again** link rescans and keeps the unsaved text wherever the file still holds the text it started from.
- **One prompt at a time holds unsaved changes.** Leaving it asks "Save your changes first?" with Keep editing / Discard changes / Save to file.
- **Shared text** is tinted blue; focusing it says "Also used by 1 other prompt (Write reply). Changing it changes that one too." **Read-only text** is grey; focusing it (or typing, or pasting) says "Can't be edited here: <readonlyReason>".
- **Compare** shows both readings side by side, paired and matched by `core/compare.js`'s rules. The characters that differ are marked, and a thin bar marks where the other side has something extra. The lead sentence says what the check found (from `verification.diff`).

## The code view

- **Regions:** the call with 6 lines either side, every piece's lines (±1; text, values and runtime pieces, in whatever file they are), and the wrapper's AI call. Regions in one file that touch are merged. Each comes from `rc.readSource`. Each header names what the region holds that matters most: The call, The AI call inside the wrapper, Prompt text, Built while your app runs, or Filled in by your code.
- **Highlights must be exact or absent.**
  - With main's `lineStarts` / `lineEnds` (UTF-8 byte offsets of each line's text) every byte offset is placed directly.
  - Without them (a bridge that returns only SPEC's fields) the app walks from the ref's own line and column, using the file's line break when a literal of the call states it, else LF and then CRLF.
  - Either way the result must agree with facts the ref states independently:
    - the token's edges for its kind (prefix and quote; for a template chunk, `` ` `` or `}` and `` ` `` or `${`);
    - content inside those edges, in order;
    - the start line and column;
    - the end line and the exclusive end column (code points, or UTF-16 units as a checked fallback).
  - Any disagreement means no highlight and a note ("1 piece couldn't be lined up with the file exactly").
  - A file that isn't valid UTF-8 (`invalidUtf8`), or that changed since the scan (its `sha256` differs), gets no highlights and no editing.
- **Marks:**
  - a text piece's content is tinted (blue when shared, grey when read-only);
  - placeholders are outlined green;
  - runtime pieces are outlined grey;
  - read-only text with no literal is outlined dashed where it comes from (`import copy from './copy.json'`).
- **While editing**, regions holding a changed literal show a **before/after diff** (− old line, + new line, changed characters marked, unchanged stretches folded).
  - The new code comes from `previewEncode`, the renderer's mirror of SPEC section 7 and of the core's field-transform inverses.
  - Where it can't mirror exactly (dedent, strip, cleandoc, bytes, a raw string that can't hold the text, JS template variables with braces) the region shows the new runtime text instead, with "The exact code for this change is worked out when you save." The write itself is always core/edit.js's.

## Decisions and deviations from SPEC.md, and why

1. **The dot rule is map.js's** (`MapView.statusOf`):
   - a mismatch is amber;
   - a verified prompt is green, or grey when part of it is built at runtime;
   - everything not checked yet is hollow (a partial prompt that isn't checked is hollow, not grey).
   - SPEC lists the four colours without saying which wins. The two views must agree for the owner's A/B test, and a unit test compares both rules.
2. **The summary chips overlap** (a verified prompt can also be built partly at runtime), like SPEC's example, so they don't add up to the total.
3. **Issues are listed in the List view** ("Couldn't be read fully"). SPEC section 8 mentions issues only on the map; the owner's rule "anything it recognises but can't fully read is listed, with the reason" needs them in both.
4. **Wording** differs slightly from SPEC where a fuller sentence helps:
   - the shared line names the other prompts;
   - the partial line says how many pieces are made at runtime;
   - "Not checked yet" adds the no-key sentence or a Check with Claude button;
   - "model unknown" stands in for a model the scanner didn't read.
5. **Removing the key** sends `setSettings({ apiKey: '' })`; main accepts `''` or `null`.
6. **Checking:**
   - the page calls `rc.verify(root)` after every scan when `verifyOnScan` and `hasKey`, and `rc.verify(root, ids)` after a save for the edited prompt and every prompt sharing its text;
   - results merge as main merges them;
   - prompts a stopped check didn't reach get their last state back.
7. **Colours for contrast:**
   - `--ink-3` is `#5c7768` (4.9:1 on white), darker than Recaller's `#718d7d` (3.6:1), for small text;
   - Save is `#057a55` with white text (5.4:1);
   - Scan on the dark bar is mint `#34d399` with `#04261a` text (8.4:1).
8. **Small windows** (main's minimum is 640×420):
   - the brand name goes under 980px;
   - the List/Map labels become icons under 760px;
   - the idle hint and the quiet footer line go under 760px wide or 560px high.
9. **Tests live in `src/renderer/fixtures/`** because this task owns only renderer files. `npm test` (`test/unit/**/*.test.js`) doesn't run them yet. `renderer.test.js` finds `src/renderer/` by itself, so a copy in `test/unit/` runs unchanged; or add `src/renderer/fixtures/*.test.js` to the glob. `ui.e2e.js` needs Electron.
10. **Prompts that need a look stay editable.** SPEC doesn't say to lock them, and an edit still goes exactly into the literal the user changes.
11. **`readSource` extras** (`lineStarts`, `lineEnds`, `bom`, `invalidUtf8`), `keySource` / `keyProblem`, `recentProjects()[].missing`, save `message` and verify `message` / `warnings` / `aborted` come from main's real bridge (notes/app-main.md). Each is optional: without them the page falls back to SPEC's fields.
12. **The Compare rules are a copy of `core/compare.js`'s.** The renderer has no modules, so it can't import them. A unit test holds the copy to the original's verdicts, so a change there fails the test instead of drifting silently.
13. **Fixture names are the variables the calls are assigned to** ("Refund agent", "Notes task"). The core currently names module-level calls after the module ("Refunds", "Crew (2)"). The drift test compares everything else.

## The fixture

- **The sample sources are kept in a JS module, not as files.** This repository has `core.autocrlf=true`, so real `.py` / `.ts` files would get their line endings rewritten on checkout and every byte offset would silently stop matching. `sample-project.js` stores each file as lines plus `newline` and `bom`. `support/reply.py` is CRLF, `web/src/lib/prompts.ts` starts with a BOM, and the prompts hold emoji, curly quotes and Japanese on purpose.
- **Nothing in the inventory is counted by hand.** `build-sample.js`:
  - finds each literal by its text;
  - takes offsets, lines, columns, ids, labels and names from `core/model.js`;
  - takes API blocks from `core/catalog.js`;
  - makes verifications with `core/compare.js`;
  - decodes values with a small, strict set of escapes: any other escape stops the build instead of being guessed.
  - A test checks that `sample-inventory.js` is exactly what the builder makes.
- **The drift test** copies the sample into a temp folder, scans it with the real core and requires:
  - the same calls;
  - for every fixture segment, a core segment at the same bytes with the same lines, columns, value or expression and literal fields;
  - the same scanner issues in the same words;
  - the same file hashes and AI flags.
  - It skips (never passes silently) when the core can't scan at all, and leaves out only calls the core itself reports it couldn't read.
- **What it holds:** 16 calls in 6 folders:
  - complete, partial (built in a loop, built by a function call) and unresolved prompts, including a runtime piece the core follows into a helper in another file;
  - 2 mismatches with Claude's reading: a missing space between two implicitly joined strings, and `{{` read for `{` in an f-string;
  - shared literals (two Python, two TypeScript);
  - a CrewAI template variable;
  - a wrapper call (`via ask()`);
  - a `'\n'` join separator used twice;
  - an editable whole-file `?raw` prompt;
  - two read-only kinds: a Python text file read without `encoding=`, and JSON text with no literal;
  - a dedent literal;
  - a part with role `'*'`;
  - template head and tail chunks;
  - 3 unchecked prompts;
  - 3 issues: a possible call, unsupported DSPy, and a prompt Claude found, with its reading.
- **The fake bridge** never writes to disk and never calls a network.
  - Its `saveEdits` checks the hash, encodes with `previewEncode`, splices the in-memory bytes, and moves every later offset, line and column of that file like a rescan.
  - Its check answers through `core/compare.js`.
  - Options make a save fail (once or always), a scan or check slow, or `readSource` return only SPEC's fields.

## Checked (2026-10-17)

- `node --test src/renderer/fixtures/renderer.test.js`: **48 passed**. Among them:
  - every SourceRef the real core gives for `test/corpus` (689 segments at the last run, as the corpus keeps growing) maps exactly, both ways, with the highlight covering exactly the right bytes;
  - the fixture matches the real core (drift test);
  - the Compare rules give `core/compare.js`'s verdict on 400 generated readings;
  - every sample segment maps through both paths (LF, CRLF, BOM, emoji, CJK), and a ref one byte, column or line off maps to nothing;
  - every tricky value round-trips through the Python, JS and field-transform encoders;
  - the fake save keeps CRLF and the BOM and leaves every later literal lined up.
- `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js`: **32 passed**, in offscreen windows with trusted key and mouse events. Covered:
  - CSP, the first run, scan progress;
  - exact highlights (CRLF, BOM, template tokens), the JSON piece outlined, model unknown;
  - typing, undo/redo, blocked deletions, plain paste, Enter;
  - shared and read-only pieces, Compare;
  - the Save payload and hash, failed saves and Scan again, Ctrl+S, the unsaved-changes question;
  - filters, search and list keys;
  - the map (real map.js) and its fallback, Settings;
  - checking and stopping it, switching projects mid-scan, edits typed during a rescan;
  - issues, including Claude's reading;
  - the '*' part label and a CrewAI edit's code diff;
  - button names, and no overlap or sideways scroll at 1280 and 900 wide.
- **Read-only real-project check:** the real core's scan of `C:\Users\Ahsan\Desktop\jennie` maps all 60 segments exactly. Nothing was written there: `git status` was the same before and after.
- **Previews** (offscreen, 38 PNGs in the scratchpad's `rc-shots/`, each viewed and fixed until it read right):
  - the five the task names: first run, List view with a verified prompt, a mismatch with Compare open, editing, and Settings;
  - a runtime piece in a helper file;
  - scanning;
  - every diff kind;
  - both read-only kinds;
  - template chunks;
  - an issue with Claude's reading;
  - the map and its fallback;
  - the unsaved-changes question and a failed save;
  - 900×640 and the 640×420 minimum.

## Open

- **For the core** (seen while comparing; not changed here):
  - a project folder named `agents/` (even without `__init__.py`) makes `from agents import Agent` resolve to the folder, so the OpenAI Agents SDK call isn't found, where Python would import the SDK;
  - a urllib request whose whole body is built at runtime gives 4 identical dynamic parts, one per possible slot;
  - module-level calls are named after the module ("Crew (2)"); the variable they are assigned to might read better;
  - `model` stays null for `openai('…')` / `anthropic('…')` model factories and `ChatOpenAI(model=…)` receivers;
  - for a few minutes on 2026-10-17 the core read CrewAI strings as read-only ("not a whole-value transform: template") and failed on the Task (`makeField is not a function`); the drift test reports such a call instead of comparing it.
- **An exact preview of the code change** would need main to expose the encoder (for example `rc.previewEdits(root, file, edits)` returning the new literal text without writing). Until then the diff's code side mirrors SPEC section 7 and the core's field inverses, and anything else shows the new text.
- **npm test** doesn't run the renderer tests yet (decision 9).
- **The Mac** (later): `rc.platform` is available; shortcuts are shown as Ctrl and nothing is behind `is-mac` yet.
- **Closing the window with unsaved changes** isn't asked about: that needs main to handle `beforeunload` / `will-prevent-unload`.
- **A very long whole-file prompt** shows every line in the code view.
- **Owner to confirm:** the plain wording, the mint Scan button on the dark bar, and that a prompt that needs a look stays editable.
