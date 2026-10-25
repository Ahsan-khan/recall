# Build and install, 2026-10-24

User request: "build and install".

- Workspace: `C:\Users\User\Documents\GitHub\recall`.
- Installed the locked dependencies with `npm ci --no-audit --no-fund` using Node 24.19.0 and npm 11.17.0. No dependency versions changed.
- `npm test`: 1016 tests, 1012 passed, 4 skipped, 0 failed; 229 corpus cases passed.
- `node scripts/run-electron.js src/renderer/fixtures/ui.e2e.js`: 24 passed, 0 failed, all offscreen.
- `npm run dist` succeeded. Installer: `dist\Recall Setup 0.2.1.exe`.
- Ran the installer silently with `/S`; exit code 0.
- Installed to `C:\Users\User\AppData\Local\Programs\recall`, including `Uninstall Recall.exe`, a per-user Windows Apps entry, and `Recall.lnk` on the Desktop and in the Start menu.
- Verified the installed version is 0.2.1 and the installed executable's SHA-256 matches `dist\win-unpacked\Recall.exe`.
- Verified the installed core scans `test/corpus/samples/helpdesk-ai`: 16 prompts and 3 workflows, with no parse or read errors.
- No application code changed. Did not open the application window, commit, or push.

The older Ahsan account paths in project memory describe the previous environment. This account's installer completed successfully; no manual-copy fallback was needed.
