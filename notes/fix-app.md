# fix-app notes

Task: fix the app findings from the app review (renderer and main). Files owned: `src/main/**` and `src/renderer/**` (not the fonts).

## Resuming after the crash (2026-10-21)

The earlier run of this task stopped at about 01:52 local time. The machine went down, and files written in its last minutes came back **filled with NUL bytes**: same size, no content. Mine were:

- `src/renderer/fixtures/renderer.test.js`
- `src/renderer/fixtures/fake-rc.js`
- `src/renderer/fixtures/sample-inventory.js`
- `src/main/tests/save-checks.test.js`

The core fixer had the same damage in `src/core/js/calls.js` and `resolve.js` and restored those itself.

How I rebuilt them, without guessing:

- **`renderer.test.js` and `fake-rc.js`:** replayed from the session transcripts. I started from each file's last full Write, then applied every later Edit, sed and node edit in order, run against a scratch copy. Line-numbered `grep` and `sed -n` outputs from later in those transcripts match the rebuilt files line for line. The rebuilt `fake-rc.js` has the same byte size as the lost one (16482).
- **`sample-inventory.js`:** regenerated with `node src/renderer/fixtures/build-sample.js`, which survived the crash. It has the same byte size as the lost file (82091).
- **`save-checks.test.js`:** the transcript's Write plus its sed, then `edit11.js` from the scratchpad, which survived. All 7 of its tests pass.
- **The map tests:** the scratchpad no longer had them, so I replayed `map.test.js` from the transcripts too.

The last minute of the earlier run's transcript is NULs as well. It had started moving the text-file hashes from `literal.sha256` to `inventory.textFiles`. I finished that change:

- `fake-rc.js` updates `textFiles` after a save;
- the renderer save test now checks `textFiles`.

## Findings, and what was done

1. **B4: one literal read two ways (medium).** Fixed: such a literal is split into pieces, and each piece is read-only.
   - `lockedPieces()` follows main's `buildSourceIndex` rule over the whole inventory: a literal is editable only when every place, in every prompt, is editable and reads the same.
   - `piecesOf()` gives each distinct reading its own piece, keyed `<pieceKey>#2` and so on. `pieceAt()` finds the piece for a place.
   - So every place shows exactly what the program sends there. It is read-only with main's words: "This text is read in more than one way…".
   - `test/unit/edit-adversarial.test.js` B4 now passes.
2. **A text-file prompt saved over a change made after the scan (high).** Fixed.
   - After every scan and every save rescan, `scan-host.js` (`recordTextFileHashes`) lists each text file a prompt reads whole in `inventory.textFiles: [{ path, sha256, size }]`.
   - A file is listed only if the core's own reader still reads its bytes as the scanned text. If it doesn't, the text becomes read-only.
   - main's `checkScannedHash` requires that hash for a `kind: 'file'` edit: no hash gives STALE, a different hash gives FILE_CHANGED.
   - The page sends the scan's hash, never one it read later. `fileChangedSinceScan` now also covers text files, so the code view says "This file changed since the scan" and the text is read-only.
   - Checked in the real app: both hashes are refused with FILE_CHANGED, and the change on disk is kept.
3. **One save reset every other prompt to "Not checked yet" (medium).** Fixed. main's `carryVerification` keeps each call's check, and Claude's reader issues, when everything that file's check depends on is unchanged. That covers file hashes, text-file hashes, calls, wrapper lines and scanner issues. The page re-checks only the calls left unchecked (`recheckAfterSave`).
   - In the real app: 22 verified; after editing "Triage ticket" and saving, 21 verified and 1 needs a look (failed on purpose by the capture's fake reader). Claude's possible-prompt issue was kept.
4. **The unresolved wording (medium).** Fixed. The prompt header now says: "None of its text could be read from the code: it is built while your app runs, or in code the scanner couldn't follow". A call with no prompt part says "The scanner found no prompt in this call". The map's tooltip says the same in both cases.
5. **Renderer and map tests outside npm test (medium).** Partly fixed:
   - The map unit tests are now in the repo at `src/renderer/fixtures/map.test.js` (29 tests).
   - `renderer.test.js`, `map.test.js` and `src/main/tests/save-checks.test.js` find the project folder themselves, so copies in `test/unit/` would run unchanged.
   - `package.json` and `test/unit` aren't mine, so npm test still doesn't run them (see Open).
6. **The Save key button and a refused key (low).** Fixed. The field is cleared only when the save succeeds, and the button is disabled then. A refused key stays in the field next to the reason.
7. **"0 of 0 files" (low).** Fixed: a check shows "Checking with Claude…" until it knows the file count.
8. **Wrapper chains (low).** Fixed.
   - The header reads "Sent through extractFields() → callLLM() · the AI call is in …llm.ts:10".
   - Each step's region is labelled: "Inside extractFields(): calls callLLM()", then "The AI call, inside callLLM()".
   - The row shows `via a() → … → z()`.
9. **Issue rows that look alike (low).** Fixed. Each row has a subtitle taken from its message ("Mentions api.groq.com"). The issue panel lists the file's other issues.
10. **The grey dot on the runtime chip (low).** Fixed. The chip, and the runtime line in the header, use a neutral `<>` mark instead of a status dot. I also kept that line's text next to its mark in the narrow docked panel; before, it wrapped under the mark.
11. **Toasts over the footer, and an old "Saved into…" note (low).** Fixed.
    - Toasts sit at the top, under the bar.
    - `applyInventory` clears `saveNote`. save() sets its own note after the rescan.
12. **CSP 'unsafe-inline' (low).** Fixed: it is now `style-src 'self'`.
13. **Folder names breaking mid-word (low).** Fixed.
    - The text can break only after a slash (one span per folder, with `<wbr>` between).
    - A folder name too long for the row ends in an ellipsis. The whole path is in the tooltip.
14. **The map opened with a docked panel, and issues couldn't be opened from it (low).** Fixed.
    - The automatic first-prompt pick happens in the List view only. The map opens whole, and the List view picks again when you go back.
    - A map issue mark calls `onIssue`, and the app opens the same issue panel the list does.

## Deviations from SPEC.md

- **`inventory.textFiles`** is a new inventory field, added by `scan-host.js`; the core's output is unchanged. SPEC section 2 has no place for the scan-time hash of a text file, and section 7 needs one: the expected sha256 of the file being saved. The SourceRefs stay exactly as the core makes them, because `core/edit.js` compares them field by field.
- **Toasts** are at the top, under the bar. SPEC says nothing about where they go. At the bottom they covered the footer note.

## Tests

- `node --test "src/main/tests/*.test.js" src/renderer/fixtures/renderer.test.js src/renderer/fixtures/map.test.js`: 92 pass.
- `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js`: 36 pass, in offscreen windows. New checks cover:
  - the map opening whole, and issues opening from it;
  - a refused key staying in the field, and Save key disabled after a save;
  - no "0 of 0";
  - the old save note cleared, and no toast over the footer;
  - folder names, the runtime chip, and issue subtitles.
- `npm test`: the remaining failures are core findings (B1, B2, B3a–c, B5, B6, and one in `files.test.js`), which the core fixer owns.

## Real-app captures

`scratchpad/cap/capture.js` runs the real app offscreen:

- main.js, preload, scan-host and src/core;
- `BrowserWindow` replaced by a subclass that is offscreen and never shown;
- a folder picker that answers a scratch copy of `test/corpus/projects` plus a B4 file;
- a fake second reader (`cap/fake-core/verify.js`) that wraps the real `core/verify.js` with a fake client and never touches the network.

The PNGs are in `scratchpad/rc-shots/fix-app/`:

- 01 first run
- 02 List view
- 03 wrapper chain
- 04 unresolved words
- 05b map whole, 05c map docked
- 06 an issue opened from the map
- 07 an edit in progress
- 08 after a save
- 09 the Stop toast
- 10 text file changed after the scan
- 11 B4
- 12 640×420 folder names
- 13 issue rows

## Open

- **npm test** should also run `src/renderer/fixtures/*.test.js` and `src/main/tests/*.test.js`. Change the `package.json` glob, or copy the files into `test/unit/`; that's for setup or the owner.
- **Toasts** now sit at the top, so for their few seconds they can cover part of the panel title.
- **The map's DOM harness** (the scratchpad's `harness.js` and `run.js`) wasn't brought back. One of its transcript edits no longer applies. `ui.e2e.js` covers the map inside the app.
- **A full Scan** still starts every prompt as "Not checked yet" until its check comes back. The verify cache answers unchanged files quickly. Only saves carry checks over.
