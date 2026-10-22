# d4 "Simple"

The owner's brief was "simpler and cleaner, not too much going on, a whole different colour scheme".

- **Top bar:** the app name, the project switcher, search (Ctrl+K) and Scan. Nothing else.
- **Left:** prompt names grouped under workflows, with step numbers. Other prompts sit under "Other prompts". Test prompts sit under a collapsed "In tests". A dot shows only on a prompt that needs attention: a filled dot for "Needs a look", a ring for "Couldn't read".
- **Main:** the prompt and little else:
  - the name and one quiet line ("Step 6 of 7 · Research report");
  - a plain numbered row of the workflow's steps, where you can click a step to open it;
  - the text as a document: 17px, line-height 1.7, about 72 characters per line.
  - Role headings are one word ("Instructions", "Message").
  - Values filled in by your code are soft inline tokens. Hover or focus one to see "Filled in by your code: <expr>".
  - Parts decided while the app runs are one grey line.
- **Details:** one button opens a popover with the file, line, model, how the prompt is sent, its check status and any shared text.
- **Needs a look:** one calm line above the text, with a "Compare" link. The link opens a side-by-side overlay with "Mark as checked".
- **Editing:**
  - Click the text and type.
  - A slim bar appears: "1 change · Undo · Review · Save".
  - Review shows the exact before and after source lines, using `RC.spliceLiteral` on the real file.
  - After saving, the bar says "Saved into <file>" and offers Undo. Ctrl+S also saves.
- **First run:** a centred "Open a project folder" button, then one progress line ("Reading 120 of 340 files…"). Opening a project selects its first prompt; there is no overview page.
- **Colour schemes:** Paper (warm white and blue), Graphite (charcoal and sky blue) and Mist (cool grey and teal). They are CSS variable themes on `html[data-scheme]`. Switch them at the bottom left (marked "Preview only") or with Alt+1, Alt+2 and Alt+3. Each scheme has one accent, used only for the attention dot, links, value tokens and the main button.

Keys: Up and Down move through the list, Ctrl+K searches, Ctrl+S saves, Ctrl+Z undoes a save and Esc closes things.

Hooks for screenshots: `window.D4` (`project`, `open`, `scheme`, `longest`, `look`, `edit`, `review`, `compare`, `details`, `firstRun`, `scanning`).

To capture, run `node scripts/run-electron.js design/capture.js d4-simple` from `recall/`.

Known limit: prompts whose source text is hard-wrapped at about 90 characters (the helpdesk sample) wrap again inside the 72-character column. The text is shown exactly as sent, so the original line breaks are kept.
