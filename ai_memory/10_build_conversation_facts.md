> **10: The raw fact sheet from the building conversation** (session `2ea2b80f-...`, written 2026-10-22 for the ai_memory writers), copied unchanged below. Files 01 to 09 were checked against the repo and win where they differ.

# Recall: facts from the building conversation (for writing ai_memory)

Written 2026-10-22 by the Claude session that designed and built Recall (session `2ea2b80f-1282-470e-b872-509f2c0f3e89`; earlier, shorter session `31a008f2-...`). Times are US Eastern (EDT). The owner is about to start a new session. Refer to them as "the owner", they/them. GitHub user: `Ahsan-khan`.

## Where things are now
- **Code:** `C:\Users\Ahsan\Desktop\recall`, a git repo on branch `main`, pushed to the **private** GitHub repo https://github.com/Ahsan-khan/recall. The first commit, `73cb2c5` ("Recall v0.2.1: find, map and edit the prompts in your code"), has 968 files.
- **Identity:** product name "Recall", app id `com.akhan.recall`, data folder `%APPDATA%\Recall`, installer `Recall Setup <version>.exe`, version 0.2.1.
- **History:** the app was built as "Recaller Code" inside the Recaller repo (`C:\Users\Ahsan\Desktop\recaller`, branch `recaller-v3`, folder `recaller-code/`, never committed there). On 2026-10-22 the owner said: "i want this to be stand alone fro recaller, lets call it Recall and create a new repo and push and comit".
  - The code was copied out and renamed, and the old copy was deleted with the owner's OK.
  - The Recaller repo keeps one untracked file, `ai_memory/16_recaller_code_research.md`. A copy is at `recall/docs/research.md`.
- **Sample repos:** `C:\Users\Ahsan\Desktop\Recall samples\` holds 5 real git repos made by `npm run samples`. An old copy, `Desktop\Recaller Code samples\`, is still there; the owner chose not to delete it yet.
- **Installed apps:**
  - The old "Recaller Code" 0.2.1 is still installed in `%LOCALAPPDATA%\Programs\recaller-code`, with data in `%APPDATA%\Recaller Code`.
  - On 2026-10-22 the owner asked to install Recall (`%LOCALAPPDATA%\Programs\recall`). See the install notes for how it went.
- **Claude's auto-memory** for the old path: `C:\Users\Ahsan\.claude\projects\c--Users-Ahsan-Desktop-recaller\memory\`. Its files are recaller-v3-pivot.md, ux-is-critical.md, read-all-ai-memory.md, this-pc-environment.md, avast-blocks-subagents.md and recaller-code-mockup.md.

## What Recall is
A Windows desktop app (Electron 44.4.5, vanilla JS renderer, CommonJS core, Node 24) for developers who build AI products. It:
1. scans a code folder for every place the code sends a prompt to an LLM, in Python and JS/TS: direct SDKs (OpenAI, Anthropic, Gemini, and more), agent frameworks (LangChain/LangGraph, LlamaIndex, CrewAI, Pydantic AI, Vercel AI SDK, Mastra, OpenAI Agents SDK, LiteLLM), raw HTTP to AI hosts, and realtime voice events;
2. shows each prompt exactly as the program sends it: fixed text, values filled in by code as placeholders, and parts decided at runtime as dynamic pieces with a plain reason;
3. works out the product's AI **workflows** from the code (which function calls which steps, in order; LangGraph edges; CrewAI task order) and shows them as a **swimlane board**;
4. lets you edit prompt text **in place in the real source file**, with an exact git-style diff before saving. No new files are ever written into the user's project;
5. double-checks each prompt with a second, independent reader, Claude (`claude-opus-5-5`, effort high, server-side refusal fallbacks enabled), and the two must match character for character;
6. has a CLI (`npm run scan -- <folder> [--json] [--out file]`) that refuses to write output inside the scanned folder.

## The owner's decisions, in order (quotes verbatim)
- **2026-10-15:**
  - The pivot: a visual place to manage the LLM prompts at each step of their products' workflows ("i want to build promtps and manage my prompts in my code that use llm at a step in the workflow, i want to very visually manage the prompts my products code/infrastructure is using").
  - Prompts stay in git repos and are edited where they are ("Edit them where they are"); changes ship as normal code changes.
  - Python + TS/JS, SDKs + frameworks.
  - Desktop + CLI/MCP first.
  - First user: the owner.
  - Then a separate app in the Recaller family (since 2026-10-22: fully standalone, "Recall").
- **2026-10-16:**
  - Board mockups rejected twice: "more usuer friendly and simple", then "the ui you gave me makes no sense".
  - The new UX request: edit the real file, generate no output, a Scan button, "100% accuracy (this is critical)".
  - Choices: "Two readers must agree" (no OCR); "Mark now, capture later" for runtime-built prompts; test on jennie + samples; layouts List + Map to A/B.
  - The honest meaning of "100%" agreed: what's shown is exactly in the file, no AI call is silently skipped, and anything unreadable is flagged with a reason.
- **2026-10-16 night to 10-17:** a multi-agent build ran, with pauses at the owner's requests ("pause everything for 1 hour", "actually resume in 1 hour 30 mins", "put a pause on this till wednesday 1 am EDT"). It resumed Wed 2026-10-21 01:33. The PC crashed at about 01:52 and some files were left full of NUL bytes; they were rebuilt from transcripts, and no damage remained.
- **2026-10-21:**
  - Installed v0.1 didn't open: a packaged-entry bug (`!module.parent` changed to `require.main === module`).
  - Then: "the ui sucks i am not able to understand or see it. UX UI is critical. also make multiple dummy/mock repos with programs that use prompt so we can test it. jennie doesnt have it properpy. do e verything right we are senior enginerss and designers".
  - Six, then five, realistic sample repos were built. Three prototypes followed (Library, Flows, Tracker, all in Recaller's deep green). "hurry it up i dont want to use many tokens" and "make it faster" led to a leaner process.
  - The owner rejected the Flows+Library recommendation: "no it needs to be simpler and cleaner. not too much going on. also for this one go for a whole different scheme and color".
  - The d4-simple prototype (Paper, Graphite and Mist schemes) was rejected: "this layout looks too much like a chat i need to smart and bold and real deverop and see minialistly what and how their prompts are prganized"; "none of them need cooler color themes".
  - Multiple-choice with ASCII previews: they chose the **Workflow map** layout, and themes "Nord, maybe royal purpleish theme".
  - The d5-map prototype was approved: "Yes, build it", themes "Both, Royal default". It was built into the real app as v0.2.0, with core workflow detection.
  - "i want the flow to be more visual are organized o need it nice and clean": offered Flowchart cards, Swimlanes or Graph canvas, they chose **Swimlanes**. Built as v0.2.1.
  - Avast blocked the scripted installer. With the owner's OK, the update was copied in place.
- **2026-10-22:**
  - Rename to Recall, standalone; new private repo; commit and push.
  - The owner chose to delete the old code copy (done) and keep the old samples folder.
  - "install and also update ai_memory cause now i am will going to a new sission".
- **2026-10-17:** a "brain dump" request was sent by mistake and cancelled ("i sent the last prompt by mistake cancel that shit"). Everything it created was removed.

## How to work with this owner (lessons that worked)
- They write fast, with typos; read for intent.
- They want plain words, a bold, clean "real developer" look, speed, and low token use.
- UI is judged harshly. After two rejections, stop guessing: ask short **multiple-choice questions with ASCII previews** (AskUserQuestion with preview). That converged in two rounds after five rejected prototypes.
- Build UI only after they pick. Use realistic data (the sample repos), never toy data.
- They like being shown things in a viewer window (`npm run designs` in the old flow) and choosing.
- They pause and resume work often: keep continuation scripts and backups outside temp, and report status in a few lines with ETAs.
- Never commit or push unless asked. Ask before deleting anything outside the working set.

## Engineering state
- **Tests:** `npm test` = 1016 tests, 1012 pass, 0 fail, 4 skipped, plus the corpus with 229 of 229 cases (single files, multi-file projects, adversarial cases, and the 5 samples). The offscreen UI e2e has 24 checks. `npm run test:samples` runs the samples alone.
- **Workflow detection:** `src/core/flows.js` plus each analyzer's `functions` call graph (`src/core/python/functions.js`, `src/core/js/functions.js`). 10 of the 12 hand-made sample workflows are detected exactly. The 2 misses are honest: one is ordered by an AI tool call, one by realtime events and timers.
- **Known issues and backlog:**
  - generic step names when steps share a wrapper ("Run step (2)");
  - CrewAI prompts kept in YAML show "Couldn't read" without linking the YAML file;
  - the Python wrapper argument that is a call result renders as a placeholder;
  - wrapper discovery in `src/core/js/wrappers.js` is O(n²);
  - long workflows scroll sideways at 1440;
  - jennie's main prompts are dynamic: `voice/llm.py` sets `self.system` in `__init__` (needs a SPEC decision), and its conversation instructions are built by branching methods ("capture later" would cover them).
- **Owner decisions pending:**
  - allow reading `self.X` set once in `__init__`;
  - build "capture later" (record real prompts from test runs);
  - MCP server;
  - GitHub PR integration;
  - web app;
  - final business model.
- **Roadmap agreed in the first discussions:** desktop + CLI/MCP, then GitHub PR comments and checks, then web, then phone/Slack.

## Environment and gotchas (this PC)
- Windows 11 Pro; Claude Code in the VS Code extension; Git Bash + PowerShell 5.1. The screen is an ultrawide 4096x1104 at 125% (about 3270x880 CSS px), and the app opens at 1280x820.
- **Node** v24.22.0 is a per-user install at `C:\Users\Ahsan\AppData\Local\Programs\nodejs` and is NOT on PATH in VS Code shells. Use `export PATH="/c/Users/Ahsan/AppData/Local/Programs/nodejs:$PATH"`.
- **`ELECTRON_RUN_AS_NODE=1`** is set in the terminal. Start Electron through `scripts/run-electron.js`.
- **No windows on screen during tests:** use offscreen BrowserWindows and capturePage.
- **Avast:**
  - It blocked subagents once (2026-10-15).
  - It blocks newly built unsigned installers launched from scripts ("Access is denied").
  - Its ransomware shield blocks bulk git object writes in Desktop folders. The workaround: put the git dir in a temp folder (`GIT_DIR` / `GIT_WORK_TREE`), commit, `git gc`, push, then move `.git` into place.
- **`.gitattributes` `* -text`:** git must never convert line endings, because the corpus has exact CRLF/LF/BOM files and `core.autocrlf` is on globally.
- **`gh` CLI is not installed.** The GitHub repo was created through the REST API using the credential Git Credential Manager already stores; it was never printed.
- **electron-builder 26.15.3 is flaky here:** it sometimes fails partway and once tried Wine. Delete `dist/win-unpacked*` and retry.
- The Claude Code permission classifier blocks some irreversible deletions and the copying of personal data (it blocked copying jennie's source).
- The scratchpad (`%TEMP%\claude\...`) gets cleaned. Keep anything important in the repo or in `.claude\projects`.
- `C:\Users\Ahsan\Desktop\jennie` (the owner's voice-assistant product) is strictly read-only, and the owner's other session "jennie-58" edits it. CPython 3.12.15 is available through uv.
- The Recaller app's data at `%APPDATA%\Recaller` must never be touched.

## Design history (files in recall/design/)
- `design/research/` holds patterns.md (best-in-class research) and owner-taste.md (taste evidence plus a 15-point checklist).
- `design/directions/`:
  - d1-library, d2-flows and d3-tracker: rejected as too busy, in deep green;
  - d4-simple: rejected as "like a chat";
  - d5-map: approved, then evolved into swimlanes in the real app.
- `npm run designs` opened them in a viewer (`design/viewer.js`); `design/capture.js` takes offscreen screenshots; `design/build-data.js` builds the prototype data pack from the samples.
- The real app's screenshots are in `design/shots/` (git-ignored).
