# d1 Library

**Concept.** The app is a library of the prompts in your code, organised the way you think about the product: workflows (in step order), then features, then a collapsed "In your tests" group. Each row has a plain name and the start of the prompt's text. The status only shows up when it matters. The open prompt reads like a clean document, and you edit it in place. The layout is three columns: list | document | context. At 2000 px and wider, a fourth column shows the actual file, and the home page puts "Couldn't read" next to the workflows.

## Screens (shots in `design/shots/d1-library/`)
1. **Home** (`01`, `06` at 1280x820, `07` at 2560x860) shows the project overview:
   - the status counts;
   - one filled action, which opens the prompt that needs a look;
   - workflow and feature cards with numbered steps;
   - the "Couldn't read" list with plain reasons;
   - the scan facts and keys in the side panel.
2. **Prompt** (`02`) is a document with numbered sections in the order the model receives them (Instructions, User message and so on), each with a one-line plain explanation.
   - Fixed text is editable inline.
   - "Filled in by your code" tokens say where their value comes from, on hover or focus.
   - "Decided when your app runs" blocks give their plain reason and the expression.
   - Shared text gets an "Also used in N other prompts" chip, or an underline when only part of the section is shared.
   - The side panel shows where the prompt lives (file, line, function, model, which call it goes through) and the check status. The code is shown on demand.
3. **Editing and review** (`03`):
   - The bar at the bottom of the document says "Unsaved changes", with Undo and **Review changes**.
   - The side panel live-previews the exact code change, using `RC.spliceLiteral` on the real source. Review widens it, with − and + lines and the changed characters marked.
   - **Save to code** (Ctrl+S) then says "Saved into <file>". The prompt is double-checked again, and Undo puts the file back.
4. **Needs a look** (`04`): the two readings sit side by side. Matching sections are collapsed and the differing part is highlighted. The actions are "Mark as checked", "Open the actual file" and "Back".
5. **First scan** (`05`): "Reading 120 of 340 files…", with prompts appearing in the list as they are found. The side panel shows what happens next, and the page says "Nothing in your project changes".

## Key interactions
- Ctrl+K searches the name, text, group and file.
- The arrow keys move through the list and open each prompt, Enter starts editing, and Esc closes the review or comparison, or goes back.
- Ctrl+S saves. Ctrl+Z (outside the text) undoes the last save.
- The project switcher in the bar works with all five samples. Settings has an "Add/Remove Claude API key" toggle, and without a key every prompt shows "Not checked yet".

## Components to port (all in `app.js`, each returns HTML for one region)
- `buildModel` turns the inventory into named groups: flows matched by file and line, standalone names, feature groups from paths, and tests.
- `nameOf` and `nameFromText` give plain prompt names.
- The list: `Row`, `GroupHead`, `StatusMark` and `Badge`.
- The prompt: `PromptDoc`, `Part`, `Seg` and `Dyn`, plus the tooltips (`tokTip`, `sharedTip`, `plainReason`).
- `EditBar` is the message surface. `ChangeCard`, `Diffs`, `Hunk`, `lineDiff` and `markLines` make the exact code change.
- `CodeExcerpt` is the actual file, with the prompt lines highlighted or the unsaved change applied.
- `CompareDoc` holds the two readings.
- The rest: `HomeDoc`, `HomeCtx`, `ScanDoc` and `ScanCtx`.

The check results are simulated: each project gets one "Needs a look" on a workflow prompt that has a part decided when the app runs. Saving is simulated in memory.
