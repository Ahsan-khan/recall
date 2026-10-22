# app-main notes

Task: app-main (2026-10-16). Owner of `src/main/main.js`, `src/main/preload.js`, `src/main/scan-host.js` and `test/unit/main-*.test.js`.

## What was built

- **`scan-host.js`** runs `src/core` in worker threads.
  - Each job gets a fresh worker. Its memory is freed when the job ends, and a stuck job can be terminated.
  - The file is both the host (loaded by main.js) and the worker script (loaded again with `workerData.rcCoreJob`).
  - Jobs:
    - `scan` runs `scanProject(root, { onProgress, signal, verify: false })`.
    - `save` runs `applyEdits(root, file, edits, { expectedSha256 })`, then `scanProject` again, in the same worker.
    - `verify` runs `verifyInventory(inventory, { root, apiKey, cacheDir, concurrency: 4, callIds?, onProgress, signal })`.
  - Core modules load inside the worker, only when a job needs them. A missing `edit.js` or `verify.js` fails only that job, with a plain message such as "Saving is not available yet: src/core/edit.js is missing."
  - `CoreHost` decides the order of jobs (see "Order of jobs").
- **`main.js`** is the Electron main process: the window, IPC, settings, recent projects and every input check. It autostarts only as Electron's entry script (`process.type === 'browser' && !module.parent`). Tests and harnesses call `start({ electron, coreDir })`.
- **`preload.js`** exposes the `window.rc` bridge. It runs sandboxed and requires nothing but `electron`.

## The window.rc bridge as built

| Call | Resolves with | Notes |
|---|---|---|
| `openProject()` | `{ ok: true, root, name }` or `{ ok: false, canceled: true }` or `{ ok: false, code, message }` | Never rejects. A picked folder becomes a recent project. |
| `recentProjects()` | `[{ root, name, lastScan, missing }]` | `missing`: the folder is gone (for example, a USB drive). |
| `scan(root)` | the Inventory | Progress comes through `onScanProgress`. |
| `cancelScan()` | `true` if anything was running | Stops the scan, the rescan after a save (never the write itself) and any check with Claude. |
| `onScanProgress(fn)` | an unsubscribe function | `fn({ phase, done, total, file?, root, job: 'scan'|'save' })`. |
| `verify(root, callIds?)` | `{ calls: [{ id, verification }], issues, stats, aborted?, message?, warnings?, files? }` | Progress comes through `onVerifyProgress`. |
| `onVerifyProgress(fn)` | an unsubscribe function | `fn({ phase, done, total, file?, root })`. |
| `readSource(root, file, startLine, endLine)` | `{ lines, startLine, endLine, totalLines, lineStarts, lineEnds, sha256, size, bom, invalidUtf8 }` | |
| `saveEdits(root, file, edits, expectedSha256)` | `{ ok: true, sha256, changed, inventory }`, or `{ ok: true, sha256, changed, message }` when the rescan failed, or `{ ok: false, code, message }` | Never rejects. |
| `getSettings()` | `{ hasKey, keySource, verifyOnScan, view, keyProblem? }` | `keySource` is `'saved'`, `'session'`, `'env'` or `null`. Never the key. |
| `setSettings({ apiKey?, verifyOnScan?, view? })` | the same as `getSettings()` | `apiKey: ''` or `null` removes the key. `verifyOnScan: null` goes back to the default. |
| `platform` | `process.platform` | |

- **Errors:**
  - Every other call rejects with an `Error` whose message is plain and can be shown as it is.
  - Only the message crosses the context bridge. I checked this in Electron 44: `code` and a custom `name` are lost.
  - A stopped scan rejects with "The scan was stopped."
- **IPC channels** are `rc:*`.
  - Main replies `{ ok: true, value }` or `{ ok: false, code, message }`, and the preload unwraps the reply.
  - Handlers never throw. A thrown handler would give the page "Error invoking remote method …".

## Checks on every input

- **root** must be a folder the owner opened with the picker, or one in recent projects.
  - Recents are saved in settings, so they stay allowed after a restart.
  - The comparison ignores case on Windows only.
  - The folder must still exist.
- **file** must be project-relative.
  - Refused: absolute paths, drive letters (`C:x`), UNC paths, empty parts, `.` and `..` parts, and NUL.
  - Also refused on Windows: `:` (it would open an alternate data stream), `<>"|?*` and control characters, a part ending in a dot or space, and device names (`NUL`, `con.py`, `COM1`…).
  - After links are followed (`realpath`), the file must still be inside the project's real path.
  - It must be a regular file.
  - For a save, the file itself must not be a link: the atomic rename would turn the link into a copy.
- **readSource** also checks:
  - lines are whole numbers from 1 to 10,000,000, with `end >= start`;
  - the file is 8 MB or less.
  - The line range is clamped to the file.
- **saveEdits** accepts only text the last scan found and marked editable.
  - Each edit's `source` is looked up in main's copy of the last scan. The key is file, start, end and the literal's lang, kind, prefix, quote, content range, transforms and newline.
  - The scan's own SourceRef object goes to `applyEdits`. The page's copy is used only to find it.
  - Results:
    - unknown text → `UNKNOWN_SOURCE`;
    - not editable → `NOT_EDITABLE` with the segment's `readonlyReason`;
    - two different new values for one place, or overlapping content ranges → `INVALID_INPUT`;
    - unchanged text is dropped, so a save of only unchanged text writes nothing and returns `unchanged: true`.
  - `newValue` must be a string of at most 4,000,000 characters, with no lone surrogates (`isWellFormed`). Edits per call: at most 500.
  - `expectedSha256` must be 64 hex characters. When the scan listed the file in `inventory.files`, it must equal that hash, otherwise the reply is `FILE_CHANGED`. Byte offsets are only valid for the bytes the scan read.
  - Without a stored scan of the project → `NOT_SCANNED`.
- **verify**: `callIds` must be an array of up to 50,000 strings, each 1–64 characters. Unknown ids are ignored.
- **setSettings**: an unknown field is refused. Every field is checked before anything changes.
  - The key must be printable ASCII with no spaces, at most 512 characters.
  - `view` must be `'list'` or `'map'`.
  - `verifyOnScan` must be a boolean or `null`.
- **The sender**: IPC is answered only from the main window's top frame with a `file:` URL. Anything else gets `NOT_ALLOWED`.

## Security

- **The window:**
  - `contextIsolation`, `sandbox` (also `app.enableSandbox()`), no Node in the page, workers or subframes, `webviewTag: false`, `navigateOnDragDrop: false`;
  - `devTools` only when not packaged (F12 / Ctrl+Shift+I).
- **Every webContents:**
  - `will-navigate`, `will-frame-navigate`, `will-redirect` and `will-attach-webview` are prevented;
  - `window.open` is denied. An `https:` link opens in the owner's browser; nothing else opens.
- **The session:**
  - every permission is refused except `clipboard-sanitized-write`;
  - downloads are cancelled;
  - `webRequest.onBeforeRequest` cancels every http, https, ws, wss and ftp request (on top of the page's CSP `connect-src 'none'`);
  - it also cancels `file:` URLs outside the app folder, so the page reads the project only through `readSource`.
- **The API key** never reaches the page.
  - It is not in any reply, not even its last characters, and is replaced by `[API key]` if an error message ever contains it.
  - On disk it is `{ enc }` from `safeStorage` only.
  - When the OS can't encrypt, the key is kept in memory for the session (`keySource: 'session'`) and never written.
  - `ANTHROPIC_API_KEY` is used only when the app is not packaged.

## Order of jobs (CoreHost)

- One scan or save runs at a time.
  - A scan of the same folder joins the running one.
  - A scan of another folder stops the running scan first.
  - A save while a scan or save runs is refused with `BUSY` ("A scan is running. Save again when it finishes."). It is not queued.
- A scan or save stops a running check. Its result would describe the old files, so it rejects with "Checking with Claude was stopped." This holds even when the verifier answers with partial results.
- Checks run one after another, each after the running scan or save finishes.
- **Stop (`cancelScan`):**
  - a check resolves with core/verify.js's partial result, `aborted: true`;
  - a scan rejects;
  - a save's rescan stops, but never its write.
- **Stopping jobs:**
  - A stopped job that hasn't finished after 3 s is terminated.
  - A save is never terminated before its write is over (the worker reports the `edited` phase). Terminating it could leave a half-written file or a temporary file in the project.
  - Quitting waits up to 15 s for a write in progress.
- **When the outcome of a save is unknown** (the worker died mid-write, or `applyEdits` threw), main:
  - says "the file may or may not have changed. Scan again to check it";
  - forgets its stored scan, so no further save can use stale offsets.
  - It does the same after `FILE_CHANGED`.
- **Progress** is throttled in the worker:
  - a new phase or `done` is sent at once;
  - other events at most about 12 a second, the latest one winning.

## verify, and core/verify.js

- **The verifier gets:**
  - the whole stored inventory, because it needs every file's scan hash;
  - with earlier reader findings removed, because they aren't the scanner's;
  - `callIds` when the page asked for some calls. core/verify.js then checks every call in those files; without `callIds` it checks every AI file.
  - Sending a subset of calls instead would make Claude's reading of the other calls look like missed prompts.
- **Merging, in main's copy:**
  - every returned call's verification is set;
  - reader findings are replaced only for the files Claude read in this check (`files[].state` `checked` or `cached`). A file it stopped before, or couldn't read, keeps its earlier findings;
  - issues are sorted by file, then line;
  - `stats.verified`, `mismatch`, `unchecked` and `issues` are recounted (`pending` and `error` count as unchecked).
- **The reply's `issues` are the findings this check added**, the same as `VerifyResult.issues`. The renderer merges them into its own copy the same way.
- **Without a key** main doesn't start the verifier. It replies with every asked-for call `unchecked`, `issues: []` and the SPEC message "Add your Anthropic API key in Settings to turn on the second reader."
- `cacheDir` is `userData/verify-cache`, created before the first check.

## Settings

`%APPDATA%\Recall\settings.json`:

```json
{ "version": 1, "apiKey": { "enc": "…" } | null, "verifyOnScan": null | true | false, "view": "list" | "map",
  "recentProjects": [{ "root": "C:\\…", "name": "…", "lastScan": "ISO time" | null }], "bounds": { … } | null, "maximized": false }
```

- **Writes are atomic:** a new `settings.json.tmp-<random>` (mode 0600) is written and fsynced, then renamed over the file, with retries for antivirus locks. The temporary file is removed on failure.
- **Backups:** a `.bak` copy is taken each time the file reads cleanly at start-up. A broken file falls back to `.bak`, then to the defaults.
- **Reading:** values from disk are sanitized. A plain-text key is never accepted.
- **Recents:** at most 12.
- **`lastScan`** is updated after every successful scan and save.
- **Window bounds** are saved on move, resize (debounced 400 ms), close and Windows session end. They are reused only while they are still on a screen.

## Deviations from SPEC, and why

1. **`RECALL_DATA_DIR`** moves the data folder in development runs only; it is ignored when packaged. My windowless Electron smoke test needed a scratch data folder rather than the owner's real `%APPDATA%\Recall`. Recaller has the same pattern (`RECALLER_DATA_DIR`).
2. **Extra reply fields** (additive; nothing in SPEC changed shape):
   - `openProject().name`;
   - `recentProjects()[].missing`;
   - `readSource()`: `endLine`, `totalLines`, `lineStarts`, `lineEnds`, `size`, `bom`, `invalidUtf8`;
   - `verify()`: `stats`, `aborted`, `message`, `warnings`, `files`;
   - `getSettings()`: `keySource`, `keyProblem`;
   - `saveEdits()`: `changed`, `unchanged`, `message`.
3. **`verify().issues` holds this check's findings, not the whole issue list.** SPEC's `{ calls, issues }` doesn't say which. core/verify.js returns new findings only and app.js merges them that way. Returning the whole list would show every scanner issue twice.
4. **`cancelScan()` also stops checks** and the rescan after a save. The page has no separate stop for checks, and to the owner checking is part of the scan.
5. **A save during a scan is refused (`BUSY`), not queued.** The renderer disables Save while scanning anyway.
6. **When the OS can't encrypt** (Linux without a keyring; Windows always can), the key lives for the session only. SPEC allows only `{ enc }` on disk.
7. **`readSource` lines** have no line breaks and no BOM. Lines break at LF, CRLF and a lone CR, the same rule as `core/model.js`.
8. **Deviations are recorded here.** SPEC section 1 says `NOTES.md`; this task named this file.
9. **The hash for text-file prompts** (`literal.kind: 'file'`): main can check the page's `expectedSha256` against the scan only for files listed in `inventory.files`. For other files it uses the page's hash: app.js sends the one `readSource` or the last save gave it.
   - To close this gap, the core could put the text file's scan-time sha256 in the inventory (a `files` entry, or `literal.sha256`). Main would then check it the same way. Not done yet.
10. **The window icon** is used only if `build/icon.png` exists. It doesn't yet, so the window shows Electron's default icon.

## Heads-ups for other members

- **core (files.js):**
  - Run `git` with `windowsHide: true`. Electron's main process has no console, so without it a console window flashes for every git call, even in development.
  - The scanner runs inside a worker thread with the process's environment.
- **core (scanProject):**
  - Honour `signal`: throw an `AbortError`, or anything once `signal.aborted`. A scan that ignores it is terminated 3 s after Stop.
  - Return plain data (structured-cloneable; no functions or class instances), or the result can't leave the worker.
- **core (edit.js):**
  - It runs in a worker. It may be sync or async.
  - It gets the scan's own SourceRef objects and the trimmed relative `file` as the inventory spells it.
  - It is never terminated while writing.
  - A throw counts as "outcome unknown"; return `{ ok: false, code, message }` for refusals.
- **renderer:**
  - For exact byte positions, use `readSource`'s `lineStarts[i]` and `lineEnds[i]`: the byte offsets of line i's text, BOM included. They also cover files with mixed line endings or a lone CR, where an assumed newline width would be off.
  - `verify()` resolves with `aborted: true` and partial results after Stop. Its `files[]` give each file's state and message, for example a network error.
  - Links that should open in the browser need `target="_blank"` and `https:`.

## Tests

- `node --test "test/unit/main-*.test.js"` gives 80 tests: 79 pass, 0 fail, 1 skipped.
  - The skipped one is the real file-symlink variant. Windows makes file links only in Developer Mode.
  - The same rule is also tested with a simulated link, and the junction (directory link) test runs.
- Scans, saves and checks in the tests run in real worker threads, against a fake `src/core` written to a temp folder. No test calls the Anthropic API.
- **Electron smoke test** (throwaway, in the scratchpad): the real main.js ran in Electron 44.4.5 with a hidden offscreen window, a scratch data folder and a fake core, loading the real renderer page.
  - `window.rc` had exactly the bridge, and the page had no `require` or `process`.
  - An unopened folder was refused, and so were traversal and absolute paths.
  - Scan, `readSource` (emoji and CJK byte offsets) and a save round trip worked, with no new file in the project. An old source after the save gave `UNKNOWN_SOURCE`.
  - `fetch` to https was blocked, and so was a `file:` image outside the app. `window.open` was denied; the https link was only recorded. Navigation was blocked: the URL was unchanged.
  - Geist, Geist Mono and Instrument Sans loaded.
  - Screenshot: `scratchpad/rc-shots/app-main-smoke.png`.
- **The real core/verify.js through `runJob`** (throwaway, in the scratchpad), in a worker, against a local fake Messages server on 127.0.0.1 (`ANTHROPIC_BASE_URL`; no real API call):
  - the first run was `verified`, with the file `checked`;
  - the second run came from the cache (one request in all);
  - a Stop mid-request resolved in about 0.3 s with `aborted: true` and "Stopped before Claude finished reading this file."
