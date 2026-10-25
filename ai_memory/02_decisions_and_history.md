# 02: Decisions and history

What happened, when, and why the app is the way it is. Times are US Eastern (EDT). The owner's words are quoted exactly, typos included; the full messages are in `08_user_messages_verbatim.md`.

Names over time:
- **Recaller** is the owner's older app (a desktop board for storing reusable prompts and notes). It lives in `C:\Users\Ahsan\Desktop\recaller` and has its own `ai_memory/`.
- **Recaller Code** was this app's working name from 2026-10-15 to 2026-10-22, while it was built inside the Recaller repo (folder `recaller-code/`, branch `recaller-v3`, never committed there).
- **Recall** is its name since 2026-10-22: a standalone app in `C:\Users\Ahsan\Desktop\recall`, private GitHub repo https://github.com/Ahsan-khan/recall.

## 1. Timeline

### 2026-10-15 (Thursday): the pivot
1. **00:38** The owner had Claude create the branch `recaller-v3` in the Recaller repo (from `main` at `e096680`).
2. **00:43** The pivot request: "i want to pivot or make this app into an idea that is similar to this, it lets you build prompts and manage prompts but in an organized way [...] kind of like how we have it now, ask me questions to discuss".
3. **00:50** First round of multiple-choice questions (session A): all three kinds of prompts, engineering teams (B2B), a new app built from Recaller, and all four platforms (desktop, web, inside AI tools, phone).
4. **01:06 to 01:07** The antivirus (Avast) interrupted session A. Session B, the one that built the app, started at 01:07; the owner asked it to read all of Recaller's `ai_memory`, then re-sent the pivot message.
5. **01:19 to 01:34** Four rounds of multiple-choice questions settled the product (decision log rows 3 to 17). The turning point was at 01:25: the owner turned down "Agent instruction files" and said the app is for "my prompts in my code that use llm at a step in the workflow".
6. **01:43 to 01:44** A check showed background agents could reach the API again. The owner: "okay install whats needed and do what research needs to be down but do it fast".
7. **About 01:53** A fast market and technical research brief was finished (now `docs/research.md`; first saved as `ai_memory/16_recaller_code_research.md` in the Recaller repo). Finding: no existing tool edits prompts in place in existing code and groups them into workflows.
8. Later that day, a first mockup was made as a private Design-canvas artifact: a Recaller-style board with stage sections, a flow page, an editor and a test page.

### 2026-10-16 (Friday): two mockups rejected, the new UX, the build starts
1. **16:35** First mockup rejected: "i want it to be more usuer friendly and simple [...]". The owner also asked "why do other companies force people to put prompt in their files and not just leave it in how it is?" Research on that question was added to the brief.
2. A second, simpler mockup followed: a start screen ("Open a project folder"), then a board whose columns were workflows.
3. **20:08 and 20:14** The owner asked "so is my idea good?" and "you said desktop, where else?".
4. **20:25** Second mockup rejected: "okay so the ui you gave me makes no sense." The new brief: a UI built for "tracking and vissually seeing and also editing prompts"; edits change the actual file; "no output should be generated"; a Scan button; "100% accuracy (this is critical)". The owner also asked for screenshots plus OCR as a cross-check.
5. **20:35** Choices: List + Map layouts to A/B test, "Two readers must agree" (OCR dropped: it adds errors), "Mark now, capture later" for prompts built at runtime, and testing on jennie plus samples.
   - The honest meaning of "100%" was agreed: every prompt shown is exactly what the file holds, no AI call is silently skipped, and anything that can't be read exactly is flagged with a plain reason.
6. The build contract `SPEC.md` was written, and a multi-agent build started.
7. **22:28** "pause everything for 1 hour", then **22:34** "actually resume in 1 hour 30 mins".

### 2026-10-17 (Saturday): build, a mistaken message, a long pause
1. **About 00:05** The build resumed on schedule.
2. **03:35** The owner sent a "brain dump" request to write an `ai_memory` into another folder, then at **03:51**: "i sent the last prompt by mistake cancel that shit". Everything it had created was removed.
3. **04:17** "put a pause on this till wednesday 1 am EDT".

### 2026-10-20 to 2026-10-21 (Tuesday night to Wednesday): v0.1, redesign, v0.2.0, v0.2.1
1. **2026-10-20 23:20** A pasted message about Recaller features, withdrawn at 23:21 ("ignore the message i just sent").
2. **2026-10-21 01:32** "resume". The build continued.
3. **About 01:52** The PC crashed. Some files were left full of NUL bytes. At **01:57** the owner said "resume"; the damaged files were rebuilt from the transcripts, and no damage remained.
4. **About 03:39** The build finished as v0.1.0: `npm test` green (975 pass, 4 skipped, 224 of 224 corpus cases), with a List view and a Map view.
5. **15:40** "lets install it". **15:42** "anti virus blocked": Avast blocked the scripted installer. **15:55** "the app isnt opening": the packaged app started with no window, because `src/main/main.js` used `!module.parent`. It was changed to `require.main === module`.
6. **16:15** v0.1's UI rejected (the third rejection): "the ui sucks i am not able to understand or see it. UX UI is critical. also make multiple dummy/mock repos [...] jennie doesnt have it properpy. do e verything right we are senior enginerss and designers".
   - Response: realistic sample repos with answer keys (six planned, five kept: helpdesk-ai, recipe-studio, research-agents, sales-copilot, voice-concierge), and design research (`design/research/patterns.md`, `design/research/owner-taste.md`).
7. **17:03** "pause for now". **19:27** "resume". **19:37** "hurry it up i dont want to use many tokens", **19:39** "make it faster": the process was made leaner.
8. **About 19:57** Three clickable prototypes (`design/directions/d1-library`, `d2-flows`, `d3-tracker`, all in Recaller's deep green) were shown in a viewer window.
9. **20:06** The recommendation (Flows + Library) was rejected: "no it needs to be simpler and cleaner. not too much going on. also for this one go for a whole different scheme and color".
10. **About 20:14** `d4-simple` (themes Paper, Graphite, Mist) was shown. **20:16** Rejected: "this layout looks too much like a chat [...]" and "none of them need cooler color themes".
11. **20:18** Multiple-choice questions with ASCII previews: the owner chose **Workflow map** and "Nord, maybe royal purpleish theme".
12. **About 20:29** `d5-map` was built. **20:57** Approved: "Yes, build it", "Both, Royal default".
13. **About 21:47** d5-map was built into the real app with workflow detection in the core (`src/core/flows.js` plus each analyzer's call graph). Installed as **v0.2.0** at about 21:50 (`npm test`: 1009 pass, 229 of 229 corpus cases; 10 of 12 hand-made sample workflows detected).
14. **21:57** "i want the flow to be more visual are organized o need it nice and clean". **22:00** Offered Flowchart cards, Swimlanes or Graph canvas, with ASCII previews: the owner chose **Swimlanes**.
15. **About 22:23** The swimlane board replaced the workflow map in `src/renderer`: **v0.2.1** (`npm test`: 1012 pass, 0 fail).

### 2026-10-22 (Thursday): v0.2.1 installed, renamed to Recall, handoff
1. **00:06** "Update in place (Recommended)": Avast blocked the new unsigned installer, so the installed app's files were replaced in place (old files backed up to `%LOCALAPPDATA%\recaller-code-backups\app-0.2.0`). Windows' Apps list may still say 0.2.0.
2. **00:16** "i want this to be stand alone fro recaller, lets call it Recall and create a new repo and push and comit".
3. **About 00:26** The rename was done in `C:\Users\Ahsan\Desktop\recall`: product name Recall, app id `com.akhan.recall`, data folder `%APPDATA%\Recall`, environment variable `RECALL_DATA_DIR`, own `README.md`, `CLAUDE.md`, `.gitignore`, `.gitattributes` (`* -text`), and `docs/research.md`.
4. **00:28** First commit `73cb2c5` "Recall v0.2.1: find, map and edit the prompts in your code" (968 files) on `main`, pushed to the new private repo. Avast blocks bulk git writes in Desktop folders, so the git dir was made in a temp folder and moved into place (see `06_environment_and_gotchas.md`).
5. **01:12** The owner chose "Delete old code copy": the old `recaller\recaller-code` folder was deleted (1.3 GB freed) after checking every file was in `recall`. Kept by choice: `Desktop\Recaller Code samples` and the installed "Recaller Code" app.
6. **01:59** "install and also update ai_memory cause now i am will going to a new sission". Recall 0.2.1 was put into `%LOCALAPPDATA%\Programs\recall` at about 02:04 as a copy of `dist\win-unpacked\` (no uninstaller, no Apps-list entry; `Recall.lnk` shortcuts on the Desktop and in the Start menu), and it has run (`%APPDATA%\Recall` was created). No installer file was left in `dist\`. The old "Recaller Code" app is still installed. This `ai_memory/` folder was written for the new session.

## 2. Decision log

Status values: **Holds** (in force), **Built** (done and in force), **Replaced** (by a later row), **Not built** (agreed, not done yet), **Pending** (the owner must decide).

| # | Date | Decision | The owner's words | What it replaced | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | 2026-10-15 00:43 | Pivot: a proper, visual app to manage the prompts "in your infrastructure", in the spirit of Recaller | "i want it to be a proper app that manages all your prompts in your infrastructure in a nice UX and visual way, kind of like how we have it now" | Recaller only (Recaller itself stays as it is) | Holds, narrowed by row 5 |
| 2 | 2026-10-15 00:50 | Long-term audience is engineering teams; run on desktop, web, inside AI tools and phone; a new app built from Recaller | "Engineering teams (B2B)"; "Desktop app, Web app, Inside AI tools, Phone"; "New app built from Recaller" | - | Holds as the long-term aim; first user is the owner (row 14) |
| 3 | 2026-10-15 01:19 | Prompts live in the team's own git repos | "In your git repos (Recommended)" | Self-hosted cloud or a hosted service | Holds |
| 4 | 2026-10-15 01:19 | Main screen a board like Recaller's | "Board, like now (Recommended)" | - | Replaced by row 23, then rows 27 and 28 |
| 5 | 2026-10-15 01:25 | Focus: the prompts in product code, one at each LLM step of a workflow, not coding-agent files | "no i want to build promtps and manage my prompts in my code that use llm at a step in the workflow, i want to very visually manage the prompts my products code/infrastructure is using and then also build prompts like how recaller does" | Claude's recommendation "Agent instruction files" | Holds; "build prompts like how recaller does" not built |
| 6 | 2026-10-15 01:19 | Building prompts: combine pieces, variables and templates, AI writing help, test before publishing | "Combine pieces into a prompt, Variables and templates, AI writes and improves, Test before publishing" | - | Not built |
| 7 | 2026-10-15 01:25 | Stage names: kitchen names with a plain hint (Cooking, Cooked, Served) | "Kitchen names + hint (Recommended)" | - | Replaced: no stages since 2026-10-16 |
| 8 | 2026-10-15 01:25 | Ship the desktop app and a CLI first | "Desktop app + CLI (Recommended)" | Web first; CLI and MCP first | Built (desktop + `npm run scan`); MCP server pending |
| 9 | 2026-10-15 01:25 | Team features: shared library, review before live, history | "Shared team library, Review before it goes live, History and undo" | - | Not built |
| 10 | 2026-10-15 01:29 | Edit prompts in place in the code; never move them into prompt files | "Edit them where they are" | Claude's recommendation "Find, then move to files" | Built; core rule |
| 11 | 2026-10-15 01:29 | A prompt change reaches the product as a normal code change | "As a normal code change (Recommended)" | Live, without a deploy | Holds |
| 12 | 2026-10-15 01:29 | Board columns are workflows | "Workflows (Recommended)" | Repos or services | Holds in spirit: each swimlane is a workflow |
| 13 | 2026-10-15 01:29 | Support Python and TS/JS, direct SDKs and agent frameworks | "Python, TypeScript / JavaScript, Direct SDK calls, Agent frameworks" | - | Built |
| 14 | 2026-10-15 01:33 | First user: the owner, on their own products | "Me, on my own products (Recommended)" | Friendly teams; public launch | Holds |
| 15 | 2026-10-15 01:33 | Workflows: Claude proposes, the owner confirms, saved in a small repo file | "Claude proposes, you confirm (Recommended)" | Arrange by hand; from real runs | Replaced: workflows are worked out from the code (`src/core/flows.js`), and no file is written (row 17) |
| 16 | 2026-10-15 01:33 | Test inputs typed by hand or generated by Claude | "Typed or pasted by you, Generated by Claude" | Saved test cases; captured runs | Not built |
| 17 | 2026-10-15 01:34 | A second, separate app in the Recaller family | "Keep it Recaller"; "A second app, also named Recaller" | Growing Recaller into it | Replaced by row 30 |
| 18 | 2026-10-16 16:35 | The UI must be friendlier and simpler | "i want it to be more usuer friendly and simple [...] and organized it and visually see." | First mockup | Holds as a principle |
| 19 | 2026-10-16 20:25 | A new UI just for tracking, seeing and editing prompts; edits change the real file; no output in the project; a Scan button; 100% accuracy | "lets make a new different ux and ui specifcally built for tracking and vissually seeing and also editing prompts. when making changes to the prompt it should edit the actual file not have it generate a new file. like no output should be generated [...] 100% accuracy (this is critical)" | Second mockup (the workflow board) | Built; core rules |
| 20 | 2026-10-16 20:35 | Two independent readers (parser and Claude) must agree, character for character | "Two readers must agree (Recommended)" | The owner's screenshot + OCR idea | Built |
| 21 | 2026-10-16 20:35 | Prompts built at runtime are marked now and captured from runs later | "Mark now, capture later (Recommended)" | - | "Mark now" built; "capture later" pending |
| 22 | 2026-10-16 20:35 | Test on jennie plus test samples | "jennie + test samples (Recommended)" | Only samples | Holds; realistic samples added by row 24 |
| 23 | 2026-10-16 20:35 | Two layouts to A/B test: List and Map | "lets do both 1 and 3 (and I will A B test on me)." | A single layout | Replaced by row 27 |
| 24 | 2026-10-21 16:15 | v0.1's UI rejected; build realistic mock repos to test on | "the ui sucks i am not able to understand or see it. UX UI is critical. also make multiple dummy/mock repos with programs that use prompt so we can test it." | v0.1 List + Map UI | Built (5 sample repos, `npm run samples`) |
| 25 | 2026-10-21 20:06 | Simpler and cleaner, and a whole new colour scheme (not Recaller's green) | "no it needs to be simpler and cleaner. not too much going on. also for this one go for a whole different scheme and color" | Flows + Library prototypes in deep green | Holds |
| 26 | 2026-10-21 20:16 | Not a chat-like layout: smart, bold, real developer; cooler themes | "this layout looks too much like a chat i need to smart and bold and real deverop and see minialistly what and how their prompts are prganized"; "none of them need cooler color themes" | d4-simple (Paper, Graphite, Mist) | Holds |
| 27 | 2026-10-21 20:18 to 20:57 | Workflow map; themes Royal (default) and Nord | "Workflow map"; "Nord, maybe royal purpleish theme"; "Yes, build it"; "Both, Royal default" | Rows 23 and 25's prototypes | Map replaced by row 28; themes hold |
| 28 | 2026-10-21 22:00 | Workflows shown as swimlanes | "i want the flow to be more visual are organized o need it nice and clean"; "Swimlanes" | The workflow map of v0.2.0 | Built (v0.2.1); current UI |
| 29 | 2026-10-22 00:06 | Update the installed app in place | "Update in place (Recommended)" | Running the installer | Done |
| 30 | 2026-10-22 00:16 | Standalone app named Recall; new repo; commit and push | "i want this to be stand alone fro recaller, lets call it Recall and create a new repo and push and comit" | Row 17 (a Recaller-family app) | Done |
| 31 | 2026-10-22 01:12 | Delete the old code copy; keep the old samples folder and the old app (the "Install Recall" option was not picked then) | "Delete old code copy" | - | Done |
| 32 | 2026-10-22 01:59 | Install Recall and update ai_memory for a new session | "install and also update ai_memory cause now i am will going to a new sission" | - | Done (copied in about 02:04, no uninstaller; this folder) |

## 3. Decisions still waiting for the owner
- Allow reading `self.X` that is set once in `__init__` (jennie's `voice/llm.py` sets `self.system` there).
- Build "capture later": record the real prompts from test runs.
- An MCP server.
- GitHub PR integration (comments and checks).
- A web app.
- The business model.
- Deleting `Desktop\Recaller Code samples` and uninstalling the old "Recaller Code" app.

Details, options and recommendations are in `07_backlog_and_open_questions.md`.
