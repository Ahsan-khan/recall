# d3 Tracker

**Concept.** Every prompt in the project sits in one calm, sortable table, organised by status. Each row leads with a plain name and the start of the prompt's words. Workflow and step, provider and model, status, size, how much you can edit, shared text and issues follow as columns. When you pick a row, the prompt opens in a panel on the right and the table stays visible. On wide screens the table narrows to name and status while you read or edit. At 2000px and wider the first prompt opens beside the full table.

Open `index.html` directly. It needs no network. It uses `../../shared/data.js` (the real scans), `rc-helpers.js` and the fonts.

## Screens (`states.js`, shots in `design/shots/d3-tracker/`)
1. `home`, 1440x900: Briefhound, grouped by workflow, with saved views and counts.
2. `long-prompt`: "Revise the draft" opened as a document, with shared text marked.
3. `edit-review`: two words edited, then **Review changes** shows the exact before and after lines from the real `report.py`.
4. `needs-a-look`: "Write the executive summary" (it has a part decided when the app runs), with Recall's reading and Claude's reading side by side and the difference marked.
5. `first-run-scan`: Pipewright on first run. It shows "Reading 19 of 30 files...", the prompts found so far, and a quiet "Not checked yet" notice about the API key.
6. `home-1280`, 1280x820, the app's opening size. Lower-priority columns drop out by container width.
7. `home-ultrawide`, 2560x860: the table and the open prompt side by side, with a facts column.

## Key interactions
- **Saved views:** All, Needs a look, Changed, not saved, and Couldn't read.
- **Table controls:** group by workflow, status or file (or no groups), a provider filter, and sorting by clicking a column header (ascending, descending, off).
- **Keys:** Ctrl+K searches the name, text, file and model. Down or Enter in the search box goes to the results. Up and Down move through the rows (the open panel follows) and Enter opens a row. Esc steps back: search, editing, review or compare, then the panel. Ctrl+S saves.
- **Editing:** click any fixed text to edit it in place. The footer then says "Unsaved changes in N places" and offers **Undo** and **Review changes**. The review shows the exact code lines and marks the changed words. **Save to code** shows the toast "Saved into <file>" with **Undo**. Edits to shared text show up in every prompt that uses that text.
- **Filled in by your code** tokens show their source expression and line on hover or focus. **Decided when your app runs** blocks always give the plain reason.
- **Status:** "Double-checked", "Needs a look" (**Compare readings**, then **Mark as checked**, which you can Undo) and "Not checked yet". Rows from tests show **Check now** on hover.
- **Scan again** runs a live scan, and the project switcher in the top bar lists all five samples.

## Components to port (all in `app.js`, each one returns HTML)
- **Model:** `buildModel`, which does the naming, grouping, editability, shared text, the "Couldn't read" reasons and status. It also uses `plainReason`, `nameFromText` and `featureOf`.
- **Shell:** `ProjectSwitcher`, `ProjectMenu` and `ScanLine`.
- **Tracker:** `Tracker`, `ViewTabs`, `TableOptions`, `ColumnHead`, `GroupHeading`, `Row`, `StatusPill`, `Notices` and `EmptyView`.
- **Detail:** `Detail`, `DetailHeader`, `StatusBanner`, `PromptDocument`, `Part`, `Segment`, `Token`, `DecidedBlock`, `Aside` and `ActionBar`.
- **Code:** `CodeView` ("The actual file"), `ChangeReview` with `Hunks`, `diffLines` and `markPair`, and `applyEdit`/`replaceOnce`. These change only the edited words inside a literal, so line continuations and wrapping stay as they are. The real app should use `core/edit.js`.
- **Checks:** `CompareReadings` and `readings`. Claude's reading is simulated here.

## What is simulated
- The check results: tests are "Not checked yet", one prompt per project "Needs a look", and the rest are "Double-checked".
- The Claude reading and saving, which never touches any file.
