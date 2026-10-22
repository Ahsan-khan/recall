# d2 "Flows": see your product's AI as workflows

**Concept.** The home screen draws each AI workflow as a pipeline of step cards in run order, for example Plan the research, then Search the library, then Draft the report. Each card shows the step's plain name, the first words of its prompt, the provider and model, and its status. Prompts that run on their own, other prompts, "Couldn't read" items and test prompts sit beside the workflows (on screens 2200px wide or more) or below them. Projects without hand-made workflows get plain groups by file or folder, with no arrows and a note that says so.

Clicking a step opens the prompt document in a side sheet. Below 1900px the workflows fold into a dark rail of numbered steps. The rail becomes numbers only when the code review or the comparison is open. At 1900px or more the full pipelines stay beside the sheet.

**Screens** (`states.js`, shots in `design/shots/d2-flows/`):
1. Home, Briefhound, 1440x900.
2. A long prompt open, with a "Filled in by your code" token showing where its value comes from.
3. Editing, with "Review changes" showing the exact before/after lines of `report.py`.
4. "Needs a look": your copy and Claude's reading side by side, with the one difference (a part decided when the app runs) highlighted on both sides.
5. First run: "Reading 18 of 31 files…" and the prompts found so far.
6. Home at 1280x820.
7. Home at 2560x860: the 7-step pipeline fits on one row, the short workflows sit side by side, and the side lists get their own column.

**Key interactions.**
- Fixed text is edited inline. "Unsaved changes" then "Review changes" shows the exact code change, made with `RC.spliceLiteral` on the real source, keeping the indentation of indented multi-line strings. "Save to code" (simulated) then shows "Saved into <file>" with Undo. Undo in the edit bar takes back the last edit.
- Shared text has a faint blue tint. When you focus it, a note says "Also used in N other prompts" and names them.
- Tokens show on hover or focus which code fills them in. "Decided when your app runs" blocks give a plain reason and the expression.
- When one step has several versions (Gemini or LiteLLM), a toggle in the sheet header switches between them.
- Keys: Ctrl+K search (the arrow keys move, Enter opens), the arrow keys move through the cards and rail steps, Enter opens, Ctrl+S reviews and then saves, Esc closes the review, then the sheet.
- "Scan again" runs a live scan and reports progress in plain words. Statuses are simulated: Briefhound and Pipewright are checked, with one "Needs a look" each, and the other projects show "Not checked yet".

**Components to port** (all in `app.js`, small functions that return HTML):
- `model(project)` builds the workflows, the prompts on their own, the other prompts and the test prompts, plus plain names (`derivedName`) and "where" labels.
- Home and its parts: `TopBar`, `ProjectMenu`, `Home`, `WorkflowPanel`, `PipeRows`, `StepCard`, `Row`, `ListPanel`, `IssuesPanel`, `TestsPanel`, `Status`.
- The sheet: `Rail`, `Sheet`, `Doc`, `Legend`, `Parts`, `Segment` (fixed text, token, decided-when-your-app-runs block).
- Editing and checking: `EditBar`, `ReviewPane` (`changesByFile`, `rawFor`, `lineDiff`), `ComparePane` (`claudeTarget`).
- Other screens: `ScanScreen`, `Palette`, `Toast`.
- Plain-language helpers: `plainReason`, `unreadReason`, `firstWords`.
