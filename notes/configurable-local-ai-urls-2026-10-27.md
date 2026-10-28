# Configurable local AI URLs

The prompt scanner missed raw Ollama HTTP requests whose URL contains a configurable port,
such as a template containing `Number(process.env.PORT || 11434)`. The existing URL reader
replaced that expression with an unknown part, so the catalog's `localhost:11434` and
`127.0.0.1:11434` hosts could not match.

`src/core/js/calls.js` now checks bounded source alternatives when the ordinary URL does not
match an AI host. It follows constants, string concatenation, template expressions, logical
defaults, conditional expressions, and global Number/String conversions. Known conditions
exclude unreachable alternatives, and shadowed conversion functions are not followed.
The scanner does not evaluate the project or read environment settings. Finding an AI default
identifies a possible AI request; it does not establish which host a running app selects.
Prompt text and its runtime-dependent portions still use the existing exact segment reader.

Regression coverage is in `test/unit/js-local-http.test.js`, using only newly written synthetic
source. It covers configurable ports, inline expressions, fallback base URLs, unrelated local
services, unreachable AI defaults, and shadowed conversions. No user app was scanned as a test,
no saved conversations or prompts were loaded, and no browser or screen was accessed.

The package version is 0.3.1 so its installer is distinguishable from the previous build.

Validation: full `npm test` passed (1,047 passed, four skipped; 263/263 corpus cases).
The sandbox prevents hard-link/junction creation, so the full suite ran with filesystem
permissions in an isolated synthetic temporary directory outside this repository. Temporary
directories inside the repository also inherit its Git worktree, invalidating the plain-folder
walk test, so they were not used for the final run. No UI checks or screenshots were needed.

Built `dist/Iris Setup 0.3.1.exe` successfully with the existing local Electron distribution
(`npm run dist -- --config.electronDist=node_modules/electron/dist`). The packaged scanner
has the same SHA-256 as the fixed source. The installer was not run; no commit or push was made.
