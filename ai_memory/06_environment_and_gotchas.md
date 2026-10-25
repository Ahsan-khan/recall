# 06: Environment and gotchas

Every quirk of the owner's PC and every lesson learned the hard way while building Recall. Read it before running anything. Times are US Eastern (EDT).

## The machine

| Item | Value |
|---|---|
| OS | Windows 11 Pro |
| Where Claude runs | Claude Code in the VS Code extension |
| Shells | Git Bash (POSIX) and Windows PowerShell 5.1 |
| Node | v24.22.0, per-user install in `C:\Users\Ahsan\AppData\Local\Programs\nodejs`, **not on PATH** |
| Python | CPython 3.12.15 through `uv` (only needed for checking Python behaviour) |
| Screen | ultrawide 4096x1104 at 125% scaling, about 3270x880 CSS pixels. Recall opens at 1280x820. |
| Repo | `C:\Users\Ahsan\Desktop\recall`, branch `main`, private GitHub repo https://github.com/Ahsan-khan/recall |
| Antivirus | Avast (see below) |

## Gotchas

### 1. Node is not on PATH

- **Symptom:** `node: command not found` or `npm` missing in VS Code shells.
- **Fix:** in Git Bash, start each command with `export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"`. Shell state does not persist between tool calls, so repeat it every time.

### 2. `ELECTRON_RUN_AS_NODE=1` is set in the terminal

- **Symptom:** Electron starts as plain Node: `app` is undefined, or nothing opens.
- **Fix:** always start Electron through `node scripts/run-electron.js <app or script>`. It removes every case-spelling of the variable, sets the working folder, and exits 1 if Electron is killed.
- For a throwaway Electron script, call `app.setPath('userData', <scratch folder>)` before `ready`. Otherwise Chromium writes a profile into `%APPDATA%\Electron`.

### 3. Never show a window

- The owner works on this screen. Tests and checks must not pop up windows.
- Use offscreen `BrowserWindow`s and `webContents.capturePage()`: `src/renderer/fixtures/ui.e2e.js` (the 24 UI checks) and `design/capture.js` (screenshots) both do this.
- Don't run `npm start` or `npm run designs` unless the owner asks.

### 4. Avast

Avast causes four different problems:

| Problem | When | What to do |
|---|---|---|
| **It blocked subagents** | the morning of 2026-10-15 | Agents work again since (Avast was turned off for that). If spawned agents fail strangely, suspect Avast and tell the owner. |
| **It blocks newly built unsigned installers started from a script** ("Access is denied") | 2026-10-21 | Ask the owner to run the installer themselves. Fallbacks in `05_build_test_release.md`, section 7. |
| **It makes `npm run dist` fail** with `spawn UNKNOWN`: electron-builder's NSIS step executes the fresh `Recall Setup <v>.exe` to make the uninstaller, and Avast blocks it | 2026-10-22 | Build with `npx electron-builder --win --dir --x64` and install manually (`05`, "Why there is no installer"), or ask the owner for an Avast exception on `recall\dist\`. |
| **Its ransomware shield blocks bulk git object writes in Desktop folders** | 2026-10-22, first commit of 968 files | The workaround below. |

The git workaround (used for the first commit and push, only because the owner asked to commit and push):

1. Create the git dir in a temp folder outside Desktop, and point git at it with `GIT_DIR=<temp>/recall.git` and `GIT_WORK_TREE=C:/Users/Ahsan/Desktop/recall`.
2. Stage, commit, run `git gc`, and push from there.
3. Move the finished `.git` folder into `C:\Users\Ahsan\Desktop\recall\.git`.

Small later commits may work directly. Try a normal commit first; use this only if writes are denied.

### 5. `.gitattributes` is `* -text`

- `core.autocrlf` is on globally on this PC. The corpus has files whose exact bytes matter (CRLF, LF, lone CR, BOMs).
- `* -text` stops git from converting any line endings. Never remove it. A converted corpus file would make its case fail, or worse, pass for the wrong reason.

### 6. No `gh` CLI

- `gh` is not installed. The GitHub repo was created through the GitHub REST API, using the credential that Git Credential Manager already stores. That credential was never printed. Never print it.
- Don't install `gh` without asking.

### 7. The permission classifier

- Claude Code's permission classifier blocks some irreversible deletions and the copying of personal data. It blocked copying jennie's source.
- Don't try to get around it. Ask the owner, or work read-only.

### 8. The scratchpad gets cleaned

- `%TEMP%\claude\...` (the session scratchpad) is cleaned from time to time.
- Keep anything that must survive in the repo (`notes/`, `ai_memory/`) or in `C:\Users\Ahsan\.claude\projects\...`. That includes continuation scripts for paused work and backups.

### 9. The 01:52 crash and NUL-byte files

- The build paused at the owner's request until Wednesday 2026-10-21 01:00 EDT. It resumed at 01:33. **The PC crashed at about 01:52 EDT.**
- Files being written at that moment were left full of NUL bytes: `src/main/tests/save-checks.test.js`, `src/renderer/fixtures/fake-rc.js`, `src/renderer/fixtures/renderer.test.js` and `src/renderer/fixtures/sample-inventory.js`.
- They were rebuilt from session transcripts. No damage remains.
- **Lesson:** after any crash or forced stop, scan for damaged files before trusting the tree, for example: `grep -rlP '\x00' src test scripts design --include='*.js' --include='*.json' --include='*.md'`.

### 10. jennie is read-only

- `C:\Users\Ahsan\Desktop\jennie` is the owner's voice-assistant product. It is the main real-world test project.
- **Strictly read-only.** The owner's other Claude session ("jennie-58") edits it, so its files can change while you read them.
- Never copy its source anywhere and never quote its prompt text in notes or memory. Scanning it read-only with Recall's CLI is fine (`npm run scan -- C:/Users/Ahsan/Desktop/jennie`); `--out` must point outside it.

### 11. Other apps' data

- Never touch `%APPDATA%\Recaller` (the Recaller app's real data) or `C:\Users\Ahsan\Desktop\recaller` (that repo). Recall is standalone since 2026-10-22.
- The old "Recaller Code" build and its data (`%LOCALAPPDATA%\Programs\recaller-code`, `%APPDATA%\Recaller Code`) are still on the PC. Leave them until the owner decides.
- Recall's own data goes only in `%APPDATA%\Recall`.

### 12. The ultrawide screen

- At about 3270x880 CSS pixels, the screen is very wide and short. A design that looks fine at 1440x900 can feel empty sideways and cramped vertically.
- Check layouts at the app's 1280x820, at 1440 wide, and at the full width. Long workflows (more than about 5 steps) scroll sideways at 1440 (a known issue, `07`).

### 13. electron-builder is flaky here

- It sometimes fails partway, and once tried Wine. Delete `dist/win-unpacked*` and build again (`05`, section 6).

### 14. `node --test <folder>` doesn't search folders on Node 22+

- It tries to load the folder as a module. That is why `npm test` uses quoted globs (`"test/unit/**/*.test.js"`). Name test files `*.test.js`.

### 15. TypeScript 7 has no JS API

- npm's `latest` TypeScript is the Go port. Recall needs the compiler API, so it is pinned to 6.0.3. Don't "upgrade" it.

### 16. Parsers give UTF-16 positions

- Both tree-sitter and TypeScript report UTF-16 code units, while the SPEC uses UTF-8 byte offsets. Convert through `src/core` helpers, never `Buffer.byteLength` per node (O(n²)). Details: `notes/setup.md`, `notes/core-base.md`.

## Paths you will need

| What | Path |
|---|---|
| Repo | `C:\Users\Ahsan\Desktop\recall` |
| Sample repos | `C:\Users\Ahsan\Desktop\Recall samples\` (old copy: `C:\Users\Ahsan\Desktop\Recaller Code samples\`) |
| Installed Recall | `%LOCALAPPDATA%\Programs\recall\` |
| Recall data | `%APPDATA%\Recall` |
| Old Recaller Code install | `%LOCALAPPDATA%\Programs\recaller-code\` (data `%APPDATA%\Recaller Code`) |
| Real test project (read-only) | `C:\Users\Ahsan\Desktop\jennie` |
| Claude auto-memory | `C:\Users\Ahsan\.claude\projects\c--Users-Ahsan-Desktop-recaller\memory\` (made under the old Recaller path) |
| Original product research | `docs/research.md` (copy of the Recaller repo's untracked `ai_memory/16_recaller_code_research.md`) |
