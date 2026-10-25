# 01: The product and the owner

## 1. What Recall is

Recall is a Windows desktop app for developers who build AI products. It finds every prompt their code sends to an LLM, shows the product's AI workflows as a swimlane board, and lets them edit a prompt in place, in the real source file.

In one breath:
1. Open a project folder and press **Scan**.
2. Recall reads the Python and JavaScript/TypeScript files and finds every AI call: direct SDKs (OpenAI, Anthropic, Gemini and more), agent frameworks (LangChain/LangGraph, LlamaIndex, CrewAI, Pydantic AI, Vercel AI SDK, Mastra, OpenAI Agents SDK, LiteLLM), raw HTTP to AI hosts, and realtime voice events.
3. It works out the workflows from the code (which function calls which steps, in order; LangGraph edges; CrewAI task order) and shows one lane per workflow, with the steps as cards in shared Step 1, Step 2... columns.
4. Click a card to see the prompt exactly as the program sends it: fixed text as text, values the code fills in as placeholders, and parts decided at runtime marked as dynamic, with a plain reason.
5. Edit the text, review an exact git-style diff, and save. Only the characters inside the affected string change, in the existing file. Recall never writes any other file into the project.
6. A second, independent reader, Claude (`claude-opus-5-5`, effort high), reads the same code. The two readings must match character for character, or the prompt is marked "needs a look".

There is also a CLI: `npm run scan -- <folder> [--json] [--out file]`. It refuses to write its output inside the scanned folder.

Technology: Electron 44.4.5, a vanilla JavaScript renderer, a CommonJS core (`src/core/`, no Electron imports), Node 24. Version 0.2.1. Details are in `03_architecture.md` and `04_ui.md`; the build contract is `SPEC.md` in the repo root.

## 2. Why it exists

**The problem.** In a real AI product, the prompts are scattered through the code: a system prompt in one file, a classifier prompt in another, pieces joined by helper functions, values filled in at runtime. Nobody can see them all in one place, see which step of which workflow uses which prompt, or change one safely without hunting through files.

**What the competitors do.** They make you move the prompts out of your code (research in `docs/research.md`, "Why other tools make people move prompts out of their code"):
- **Prompt registries** (Langfuse, PromptLayer, Braintrust, LangSmith, Agenta, Vellum, Portkey; Humanloop shut down in 2025) keep prompts in their cloud, and the app fetches them at runtime. Their reason: non-engineers can change a prompt without a deploy. The costs: a runtime dependency, two sources of truth, edits that skip code review, and lock-in.
- **Code-first file formats** (BAML, Dotprompt, Prompty, GitHub `.prompt.yml`, Promptfoo, blogus) keep prompts in the repo, but in their own files and formats. You must rewrite your code to load them.
- **Code readers** (Codag, LangGraph Studio, the AgentFlow paper) can draw calls or graphs from code, but are read-only, framework-bound, or research only.

**What Recall does instead.** It keeps the prompts in the code, where they already are. It finds them, shows them visually by workflow, and edits them in place, so a change is a normal code change with normal review. No runtime dependency, no new files, no vendor lock-in. The 2026-10-15 research found no existing tool that does all of this.

The owner's question that set this direction (2026-10-16): "why do other companies force people to put prompt in their files and not just leave it in how it is?"

## 3. Users, platforms and roadmap

| | Now | Later |
| --- | --- | --- |
| **Users** | The owner, on their own products ("Me, on my own products"). Their main product is jennie, a voice assistant in `C:\Users\Ahsan\Desktop\jennie` (read-only for Recall's work). | Engineering teams building AI products (the owner chose "Engineering teams (B2B)" on 2026-10-15). The business model is not decided. |
| **Platforms** | Windows desktop app, plus the CLI. | macOS from the same code (SPEC section 0), an MCP server for coding agents, a web app, phone and Slack. |
| **Languages** | Python and JavaScript/TypeScript. | - |

The roadmap agreed in the first discussions, in order:
1. Desktop app + CLI, then an MCP server.
2. GitHub pull-request comments and checks.
3. A web app.
4. Phone and Slack.

Also agreed but not built: team features (a shared library, review before live, history), prompt building like Recaller's (combine pieces, variables, AI writing help, testing), and "capture later" (recording the real prompts that are only complete at runtime). The open questions are in `07_backlog_and_open_questions.md`.

## 4. The owner

### Who they are
- A developer who builds AI products: Recaller (their prompt-and-notes desktop app, used daily), jennie (a voice assistant), and now Recall. GitHub user `Ahsan-khan`. Refer to them as "the owner" (they/them).
- They work on this Windows PC (an ultrawide screen, 4096x1104 at 125% scaling, about 3270x880 CSS pixels) and in VS Code with Claude Code. Recaller also has a Mac edition; Recall is Windows only so far.
- They run several Claude sessions at once. Another session ("jennie-58") edits jennie, so never change jennie.

### Their goals for Recall
- **See** their products' prompts: "i want to very visually manage the prompts my products code/infrastructure is using" (2026-10-15).
- **Understand how they are organized**, by workflow and step: "see minialistly what and how their prompts are prganized" (2026-10-21).
- **Edit them where they are**, with no extra files: "it should edit the actual file not have it generate a new file. like no output should be generated" (2026-10-16).
- **Trust what they see**: "100% accuracy (this is critical)" (2026-10-16).
- **Quality like a real product**: "UX UI is critical [...] do e verything right we are senior enginerss and designers" (2026-10-21).

### Their taste
The full evidence and a 15-point checklist are in `design/research/owner-taste.md` (written 2026-10-21, before the last two design rounds). The short version, updated with what happened after it was written:

1. **Lead with the prompts and their organization,** not with engineering structure. The first thing on screen should be readable prompts and workflows, in words.
2. **Smart, bold, minimal, "real developer".** Not chat-like, not busy. Rejected: "too much going on", "looks too much like a chat".
3. **Visual and organized.** They chose the swimlane board: one lane per workflow, steps lined up in shared columns.
4. **Colour: cool, bold themes.** For Recall they asked for "a whole different scheme and color" from Recaller's green and chose **Royal (purple, the default) and Nord**. This overrides two items of the taste checklist, which were based on Recaller: item 4 (Recaller's Deep green look) and the "no violet" part of item 5. The rest of item 5 still holds: colour should mean something (status, grouping), never decoration.
5. **One job per screen, one filled main action** (Scan, Save to file). Helpers appear on hover or when needed.
6. **Their words, not engineering words.** Prompt, step, workflow, scan, the actual file. Keep slot names, "wrapper", "unresolved", `file:line` labels and machine-made names off the main surface. Jargon earns a "what?".
7. **Sharp, readable type.** Bold headings in dark ink; no small grey text for anything that matters; mono only for code.
8. **Fast and direct.** One click for the frequent thing; Save ends the edit and says where it saved; Undo instead of "are you sure?"; automatic where possible.
9. **Say what's happening, live.** Every wait shows what is being done.
10. **Accuracy shown plainly.** Show exactly what the code sends, mark runtime parts with a reason, and say that nothing changes until Save.
11. **Judge on realistic data and their screen.** Use the sample repos, never toy data, and check at their window size.

### How they communicate
- They type fast, in lowercase, with typos, and sometimes dictate. Read for intent ("deverop" is "developer", "sission" is "session"). If a reading is uncertain, say back what you understood.
- Short messages, often one line: "resume", "whats happening now", "make it faster".
- They answer multiple-choice questions quickly and well, often by writing their own answer in place of the options.
- They overrule recommendations that miss their idea (2026-10-15: "no i want to [...]"; 2026-10-21: "no it needs to be simpler and cleaner").
- They pause and resume work often, sometimes for days ("put a pause on this till wednesday 1 am EDT").
- They care about cost: "hurry it up i dont want to use many tokens".
- A message can be sent by mistake; they say so ("i sent the last prompt by mistake cancel that shit"). Undo it fully.

## 5. How to work with them: lessons that worked

1. **Read all of `ai_memory/` first.** The owner asks for this at the start of sessions (2026-10-15: "make sure you read all the documents in ai_memory").
2. **For UI, stop guessing after two rejections. Ask.** Five Recall UIs were rejected (two mockups, v0.1, the three-prototype recommendation, d4-simple). What converged in two rounds was short multiple-choice questions with **ASCII previews** of each option (AskUserQuestion with `preview`). Then build a prototype on real data, show it, and ask "Yes, build it / Yes, with changes / Not yet".
3. **Build UI only after they pick it.** A choice made from a written description is not approval of the screen; show the screen.
4. **Show, don't describe.** They liked choosing from prototypes in a viewer window (`npm run designs` opened `design/viewer.js`; only run it when they ask, because it shows a window).
5. **Use realistic data.** The five sample repos in `C:\Users\Ahsan\Desktop\Recall samples\` (made by `npm run samples`), never toy data. jennie alone is a poor test: most of its prompts are tests or are built at runtime.
6. **Be honest about accuracy.** Never claim "100%" that wasn't measured. The agreed meaning: what's shown is exactly in the file, no AI call is silently skipped, anything unreadable is flagged with a reason.
7. **Be lean.** Read what you need, avoid long reports, and keep status updates to a few lines with an ETA.
8. **Expect pauses.** Keep continuation scripts and backups outside the temp folder (it gets cleaned), so work can resume after a pause or a crash.
9. **Ask before anything irreversible.** Never commit or push unless asked. Ask before deleting anything outside the working set, and offer a multiple-choice list (as on 2026-10-22: "Delete old code copy / Delete old samples / Install Recall / Nothing for now").
10. **Report short and plain.** One line per thing they asked for, what changed, where it is, and what is untested.
