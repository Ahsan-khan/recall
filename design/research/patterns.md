# Recall: interface patterns worth borrowing

Design research, 2026-10-21. Written after the owner turned down the v0.1 screens: "the ui sucks i am not able to understand or see it. UX UI is critical."

This file collects concrete interface patterns from tools that do parts of Recall's jobs well. Each pattern has its source and says how it would apply here. It is for the people building the next prototypes (the Library, Flows and Tracker directions), and for the owner.

Read it next to [owner-taste.md](owner-taste.md), which records what the owner likes. Where a pattern clashes with the owner's taste, the owner's taste wins, and the clash is noted.

**How this was made**

- Web research only, on 2026-10-21: product docs, help centres, changelogs and design write-ups. Nothing was installed or signed up for.
- In the "Seen in" lines, text in quotation marks is word for word from the source. In the "For Recall" lines, quoted text is suggested wording for the app.
- A source marked *(search summary)* blocked our page reader, so that point comes from a search engine's summary of the page. Treat those as weaker evidence.
- "v0.1" means the built app the owner rejected. Its screens are in [current/](current/), for example `current/1280x800/04-list-first-screen.png`.
- Nothing here is prompt data. Prototypes must still use the real scan data pack.

## The short version

| Job | The strongest moves |
|---|---|
| 1. Find a prompt among 100–300 | One search box over the prompt's words, names and files, with your recent picks first (Raycast). Rows that show the start of the prompt's text, not only a function name (Apple Mail, Airtable). |
| 2. Read a long prompt | A reading column about 70 characters wide, roomy line spacing, and an outline at the side for long prompts (Baymard, WCAG, Notion). |
| 3. Fixed text vs code values vs runtime parts | Plain text you can edit. Values as labelled pills that say where they come from. Runtime parts as a visibly different block with a plain reason, never guessed text (Zapier, Anthropic, LangGraph Studio's lesson). |
| 4. Edit safely | The change in words and the exact code change side by side. Save names the file. Undo and a history of saves instead of "are you sure?" (GitHub, VS Code, NN/g). |
| 5. Trust and status | Three states at most, each with a word. Colour only for status. Every mark tied to the file version it was made on (GitHub, Temporal). |
| 6. The AI steps as a whole | A vertical list of steps per workflow, repeats grouped, arrows only where the code states the order (Temporal, Langfuse, LangGraph Studio's lesson). |
| 7. Track many prompts | Sections with counts that go to zero, saved views, a "Reviewed" mark that clears when the prompt changes, and "new or changed since the last scan" (Superhuman, Linear, GitHub). |
| 8. First run | Scan at once and say what is happening, offer "Try a sample project", and give tips at the moment of need instead of a tour (NN/g, Linear, Langfuse, Inngest). |

**Already right in v0.1, so keep it** ([notes/app-ui.md](../../notes/app-ui.md)): opening a folder scans it at once; search matches every word in any order over names, files, providers, models and prompt text; value pills can't be typed into or deleted; each edited piece has its own Undo; Save checks the file's hash, and a failed save says "Nothing was written" whenever that is certain; shared text explains itself when focused; the summary chips filter the list.

---

## 1. Find a prompt among 100–300

**Why it matters here.** v0.1 named rows after functions ("Main", "Main (2)" … "Main (6)" in jennie, `current/1280x800/jennie-01-list-first-screen.png`) and grouped them by folder path. No row showed what its prompt says, so telling prompts apart meant opening them one by one. People remember a prompt by what it says, or by which part of the product uses it.

### 1.1 One search box that forgives typos and learns your habits

- **Seen in Raycast.** Root Search is forgiving: "Fuzzy search means you don't need an exact match", so `msg` finds Messages. It learns: "The more often, and the more recently, you pick a result", the higher that result ranks for the same words later. "Favorites appear in a dedicated section above all other results", and they stay on top "when the search bar is empty", along with recently used items. ([Raycast manual: Search Bar](https://manual.raycast.com/search-bar))
- **For Recall.** One search box (Ctrl+K, as in Recaller) over the prompt's words, its name, file and folder, provider and model. Rank prompts the person opened recently higher. Before anything is typed, show "Recently opened" and pinned prompts. Each result shows the sentence of the prompt that matched, with the matching words marked, so the person recognises it at a glance.
- *Directions: Library, Tracker.*

### 1.2 Rows that show the prompt's words, not only a label

- **Seen in Apple Mail and Airtable.** Mail's List Preview setting sets "the number of lines of the message to show in the message list" *(search summary)*. ([Apple: Mail viewing settings](https://support.apple.com/guide/mail/cpmlprefview)) Airtable's Record review layout pairs a list, where people "quickly search or browse/scroll for a certain record", with the record's details, and "was designed to allow you to quickly switch between records with ease". ([Airtable: Record review](https://support.airtable.com/docs/interface-layout-record-review))
- **For Recall.** Each row shows a plain name, then the first line or two of the prompt's real text (values as short pills), then the provider and model in quiet text. `file:line` moves into the prompt's details. A prompt with no readable text says why in the row ("Built while your app runs"). When two prompts share a machine-made name, their text tells them apart.
- *Directions: Library, Tracker.*

### 1.3 Filters you type, not menus you dig through

- **Seen in Linear.** Press F, or just type a property name such as a status, label or person, and Linear offers it as a filter. A filter's operator changes in place, for example from "is" to "is not". Applied filters show in the address, so a filtered list can be shared. ([Linear: Filters](https://linear.app/docs/filters))
- **For Recall.** Typing "anthropic", "needs a look", "billing" or "gpt-4.1" into the same search box offers it as a filter chip above the results: provider, status, folder or model. Backspace removes the last chip. There is no separate filter panel to learn.
- *Directions: Library, Tracker.*

### 1.4 Look without leaving the list

- **Seen in Linear.** Peek shows an issue's details from any list or board without opening it, like Quick Look on a Mac. Tap Space to turn it on and off, or hold Space to see it only while the key is down. It works from the keyboard only *(search summary)*. ([Linear: Peek preview](https://linear.app/docs/peek))
- **For Recall.** Where the prompt isn't already open beside the list (Flows, Tracker), resting the pointer on a row for a moment, or pressing Space, shows the whole prompt in a floating, read-only panel. The owner works mouse-first (owner-taste.md, section 8), so the hover must work and Space is only the shortcut.
- *Directions: Flows, Tracker.*

### 1.5 Group and name by feature, not by file

- **Seen in Langfuse.** Folders come from slashes in prompt names, so `support/triage/classify-intent` sits in a `support/triage/` folder. Its advice is to name prompts by feature and step, not by model or author, and it contrasts that with a name like `gpt4-v3-final`. ([Langfuse: Prompt management at scale](https://langfuse.com/resources/engineering/prompt-management-at-scale))
- **For Recall.** The app can't rename anything in the code, but it can label better: "Support › Extract fields" (the top folder, then the function), with `support/extract.py:10` kept for the details. Prompts from test files go into their own folded "Tests" group. In jennie, 47 of 68 prompts came from `test/` and buried the product's 15 (owner-taste.md, section 2).
- *Directions: Library, Tracker.*

### 1.6 Let developers jump by file or function name

- **Seen in VS Code and GitHub.** "You can open any file by its name" with Ctrl+P. Ctrl+Shift+O jumps to a function in the file, and "By typing : the symbols will be grouped by category". Ctrl+T jumps to a function in any file. ([VS Code: Code navigation](https://code.visualstudio.com/docs/editing/editingevolved)) On GitHub, "You can also open the file finder by pressing `t` on your keyboard." ([GitHub: Finding files](https://docs.github.com/en/search-github/searching-on-github/finding-files-on-github))
- **For Recall.** The owner lives in VS Code. The same search box should also match a file or function name (`extract.py`, `extract_fields`), so someone who knows where a prompt lives gets there in one step. No separate mode, and no shortcut that clashes with VS Code's.
- *Direction: Library.*

---

## 2. Read a long prompt comfortably

**Why it matters here.** Real prompts run to many paragraphs. In v0.1, each part sat in its own box, lines ran well past 100 characters at 1440 pixels wide (`current/1440x900/jennie-03-prompt-meeting-notes.png`), and while editing, the code view took over the screen (`current/1280x800/15b-editing-diff.png`).

### 2.1 A reading column, not a text field

- **Seen in Baymard's research and WCAG.** "The optimal line length for body text is 50–75 characters." Baymard's testing found that "long lines of text are typically perceived by users as intimidating and overwhelming", so users skip them. ([Baymard: Line length](https://baymard.com/blog/line-length-readability)) WCAG 1.4.8 asks that "Width is no more than 80 characters or glyphs (40 if CJK)", and that "Line spacing (leading) is at least space-and-a-half within paragraphs". ([W3C: Understanding 1.4.8](https://www.w3.org/WAI/WCAG21/Understanding/visual-presentation.html))
- **For Recall.** Show the prompt like a page: about 70 characters wide, 15–16px text, 1.5 line height. Keep the prompt's own line breaks and blank lines, because they are part of what the model receives. The owner's screen is very wide (4096×1104 CSS pixels at 125%), so spend the spare width on the code beside the prompt, never on longer lines.
- *Directions: all.*

### 2.2 An outline for long prompts

- **Seen in Notion and Anthropic's docs.** "You'll see a table of contents in the right side of your Notion page by default if your page has two or more headings", and hovering over it shows all of them. ([Notion: Format your page](https://www.notion.com/help/columns-headings-and-dividers)) Anthropic advises structuring long prompts with tags: "Wrapping each type of content in its own tag (for example, `<instructions>`, `<context>`, `<input>`) reduces misinterpretation." ([Claude docs: Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices))
- **For Recall.** When a prompt has several parts, or its text has headings (`#`), tags like `<rules>` or numbered sections, show a slim outline at the side: "Instructions", "Message 1", "rules", "Output format". A click jumps there. Build the outline only from the real text. Short prompts get no outline.
- *Directions: Library, Flows.*

### 2.3 Parts as a conversation, named in plain words

- **Seen in Vellum and LangSmith.** Vellum's prompt editor splits a prompt into blocks such as the system, assistant and user messages. ([Vellum: Prompt engineering](https://docs.vellum.ai/product/prompts/prompt-engineering)) LangSmith's trace view shows each turn of a conversation as one block, keeps the model's thinking collapsed until clicked, and folds repeated calls into one row: "Expand the group to see each individual call." ([LangSmith: View traces](https://docs.langchain.com/langsmith/view-traces))
- **For Recall.** Show the parts in the order the model gets them, as blocks with plain headings ("Instructions to the AI", "Message from your user", "Earlier AI reply"). The slot name (`messages[0].content`) moves to the details, off the main surface. A very long part, such as a whole text file, starts at a fixed height with "Show all 240 lines", as the owner asked for in Recaller ("Limited in the size").
- *Direction: Library.*

### 2.4 Reading controls that stay put

- **Seen in Notion and Promptfoo.** Notion pages have a Full width switch, "Small text", which "helps if you want to fit more on a page", and three fonts: Default, Serif and Mono. ([Notion: Style and customize your page](https://www.notion.com/help/customize-and-style-your-content)) Promptfoo's results table has settings for how much text to show before cutting it, word wrap, and Markdown display. ([Promptfoo: Web viewer](https://promptfoo.dev/docs/usage/web-ui/))
- **For Recall.** A small "Aa" menu: text size, Reading or Wide width, and "Show spaces and line breaks". The app remembers the choice. The default must be good enough that most people never open the menu.
- *Direction: Library.*

### 2.5 Show the characters you can't see

- **Seen in VS Code.** Since version 1.63, "All uncommon invisible characters in source code are now highlighted by default", and "characters that can be confused with ASCII characters are also highlighted". ([VS Code 1.63 release notes](https://code.visualstudio.com/updates/v1_63))
- **For Recall.** Prompts carry trailing spaces, tabs, non-breaking spaces, zero-width characters and curly quotes, and the model receives every one of them. Mark the unusual ones by default (a faint box, with "non-breaking space" on hover), and let "Show spaces and line breaks" mark the rest. This makes the accuracy promise visible: what you see is exactly what is sent.
- *Direction: Library.*

### 2.6 Keep the extras quiet until asked

- **Seen in GitHub.** The redesigned "Files changed" page shows code comments minimized by default (a "Minimize comments" setting, or press `i`), uses more line spacing by default with a "Compact line height" setting, and has a file tree you can resize ("The file tree is now resizable"). ([GitHub changelog, 2025-06-26](https://github.blog/changelog/2025-06-26-improved-pull-request-files-changed-experience-now-in-public-preview/))
- **For Recall.** While someone reads, the code, slot names and check details stay one click away ("Show in code"). Prose gets roomy spacing; the list stays compact.
- *Direction: Library.*

---

## 3. Tell fixed text from code values and runtime-only parts

**Why it matters here.** Every prompt mixes three things ([SPEC section 2](../../SPEC.md)): text written in the code, which can be edited; values the code fills in; and parts only known while the app runs. v0.1 needed a permanent line under every prompt to explain its colours: "Green pieces are filled in by your code; grey ones are built while your app runs." If the screen needs a legend, the shapes aren't explaining themselves.

### 3.1 Use the words the AI vendors use

- **Seen in Anthropic's docs and Console.** Anthropic splits an API call into fixed content (instructions that stay the same on every call) and variable content (parts that change with each request). The Console marks the variable parts with `{{double brackets}}` so they are easy to spot and to try with different values *(search summary; that page has since been folded into Prompting best practices)*. ([Claude docs: Prompt templates and variables](https://docs.claude.com/en/docs/build-with-claude/prompt-engineering/prompt-templates-and-variables))
- **For Recall.** Call them "fixed text" and "filled in by your code". Show a value with braces around a friendly label (`{customer name}`), because developers already read braces as "a slot". The shape and the braces carry the meaning, not colour alone (WCAG 1.4.1).
- *Directions: all.*

### 3.2 Values as pills that say where they come from

- **Seen in Zapier.** "When you type text into a field, every Zap run uses that same static value." A field filled from an earlier step is "shown as a colored pill" and uses "the actual data from each trigger event". "You can use both static and dynamic values in an action." "Fields with outdated mappings display a yellow warning indicator in the Zap editor." ([Zapier: Send data between steps](https://help.zapier.com/hc/en-us/articles/8496343026701))
- **For Recall.** The same idea: fixed text is plain prose, and each value is a pill (a small rounded label) with a friendly name. Clicking or focusing it shows the exact code (`customer.name`) and where that value is set, with a link to the line. Labels made from code can read oddly (jennie shows "long date start zone" and "clock end zone", `current/1440x900/jennie-03-prompt-meeting-notes.png`), so the code must always be one click away. Pills can't be typed into or deleted by accident; v0.1 already gets this right.
- *Directions: all.*

### 3.3 Let people read it with example values they type

- **Seen in n8n, Vellum and Braintrust.** n8n expressions, written as `{{ ... }}`, "provide an immediate preview of the computed values". ([n8n: Expressions](https://docs.n8n.io/data/expressions/)) Vellum lets you "experiment with different values for these variables via 'Scenarios'". ([Vellum: Prompt engineering](https://docs.vellum.ai/product/prompts/prompt-engineering)) Braintrust's "Strict variables" setting stops a run when a test row is missing a value the prompt needs. ([Braintrust: Playgrounds](https://www.braintrust.dev/docs/evaluate/playgrounds))
- **For Recall.** A "Read with example values" switch. The person types a sample for each value and reads the prompt as the model would get it. The samples live in the app's data folder, never in the project. The app never makes samples up, and a value nobody filled stays a labelled gap (the owner's accuracy rule). Capturing real values from test runs is SPEC's "capture later".
- *Direction: Library.*

### 3.4 Runtime parts: an honest gap, with a reason and a way to the code

- **Seen in LangGraph Studio, Vellum and Inngest.** When a LangGraph app decides its next step while it runs, "Since the edges are determined at runtime, Studio can't display the potential connections statically", so those steps float unconnected until the code declares where they can go. ([LangChain forum, July 2025](https://forum.langchain.com/t/visualizing-graph-when-using-command-object-without-edges/760)) Vellum keeps simple substitution ("Rich Text blocks") apart from logic ("Jinja is a powerful templating syntax useful for dynamic content"). ([Vellum: Prompt engineering](https://docs.vellum.ai/product/prompts/prompt-engineering)) Inngest draws waiting steps as grey bars, unlike steps that ran. ([Inngest: Traces](https://www.inngest.com/docs/platform/monitor/traces))
- **For Recall.** A runtime part gets a different shape: a dashed block with its plain reason ("built in a loop", "read from a file chosen while the app runs") and "Show where it's built", which opens that code (every runtime part in the scan records where it comes from). Never fill it with guessed text. Say how much of the prompt it is: "2 parts are built while your app runs."
- *Directions: all.*

### 3.5 Shared text announces itself

- **Seen in Notion.** When you edit a synced block, "you'll see a border around the block". Its top says "Editing in ↙ # other pages", which shows where else it lives and takes you there. The original is marked "ORIGINAL", and a change "will also appear in all other places where that synced block exists". ([Notion: Synced blocks](https://www.notion.com/help/synced-blocks))
- **For Recall.** Text used by several prompts (`sharedBy` in the scan) gets a thin border, and when focused, "Also in 3 other prompts", with their names as links. The Save button counts them: "Save to prompts.py · changes 4 prompts". This is the shared-text risk the first research flagged ([docs/research.md](../../docs/research.md), "Top risks").
- *Directions: Library, Flows.*

---

## 4. Edit safely, with a preview of the exact code change

**Why it matters here.** Save writes into the person's real source file ([SPEC section 7](../../SPEC.md)). They need to see exactly what will change, act on each change, and recover from a mistake, without git and without any new file in their project.

### 4.1 Two views of one change: the words, and the code

- **Seen in GitHub.** For text documents, "The source view shows the raw text that has been typed", while "the rendered view shows how that text would look". The "rich diff" "highlights the code that has been added and removed": removed words are struck out on red, added words sit on green. For changes the reader couldn't otherwise see, "We provide a tooltip describing changes to attributes". ([GitHub: Working with non-code files](https://docs.github.com/en/repositories/working-with-files/using-files/working-with-non-code-files))
- **For Recall.** While editing, the prompt shows the change in its own words (struck out and added), and a "Code change" panel beside it shows the exact lines Save will write, escapes included (`\n`, `\"`, doubled braces). A change that only shows in the code, such as an added escape, is also said in words. Put the two side by side. In v0.1 the code view pushed the prompt off the screen (`current/1280x800/15b-editing-diff.png`).
- *Direction: Library.*

### 4.2 Act on each change; nothing is written until Save

- **Seen in VS Code and Cursor.** VS Code steps through proposed edits with Up and Down, and each edit can be kept or undone with Keep and Undo. Hovering a change lets you "keep or undo that specific change". Files with pending edits get a "squared-dot indicator in the Explorer view and editor tabs", and "The pending state is restored when you reopen VS Code." ([VS Code: Review AI edits](https://code.visualstudio.com/docs/chat/review-code-edits)) A Cursor user, after Cursor moved away from per-change review (May 2026):

  > "Highlighting without a clear per-change Apply is just “show me damage after the fact.”" … "Without that, I lose trust in every Agent run."

  ([Cursor forum](https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856))
- **For Recall.** Each edited piece can be undone on its own (v0.1 already has "Undo this piece"). Rows with unsaved changes get a dot. Unsaved edits survive closing the app, kept in the app's data folder. The project's file is touched only on Save.
- *Direction: Library.*

### 4.3 Save says what it will do; Undo replaces "are you sure?"

- **Seen in GitHub and NN/g.** On GitHub, a reviewer's suggestion is applied with "Commit suggestion", or several are gathered with "Add suggestion to batch" and applied together with "Commit suggestions". ([GitHub: Incorporating feedback](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/incorporating-feedback-in-your-pull-request)) NN/g: "Do not use confirmation dialogs for routine actions." "Be specific and inform users about the consequence of their action." Name buttons by their result ("Delete file", "Keep file"), and "do try your best to offer undo". ([NN/g: Confirmation dialogs](https://www.nngroup.com/articles/confirmation-dialog/))
- **For Recall.** The button names the file and how far the change reaches: "Save to support/reply.py", "Save 3 changes to 2 files". No confirmation box. After saving: "Saved into support/reply.py · Undo", in the toast style the owner kept in Recaller (owner-taste.md, section 7).
- *Direction: Library.*

### 4.4 A history of saves, outside the project and outside git

- **Seen in VS Code.** Local history lets you "Keep track of local file changes independent of source control". It adds an entry "every time you save an editor", and from an entry you can "Compare the changes to the local file or previous entry" and "Restore the contents". ([VS Code 1.66 release notes](https://code.visualstudio.com/updates/v1_66))
- **For Recall.** Keep every Save in `%APPDATA%\Recall`: the text before and after, the file, its hash and the time. A prompt's "History" lists its past saves, with Compare and Restore. Restore is an ordinary, checked save, refused if the file changed since. This gives Undo after saving, with no git and nothing new in the project.
- *Direction: Library.*

### 4.5 Type words; the app does the quoting

- **Seen in JetBrains IDEs.** "Edit <language> Fragment" opens "a dedicated editor section" for the text inside a string. ([IntelliJ IDEA: Language injections](https://www.jetbrains.com/help/idea/using-language-injections.html)) JetBrains' write-up on it: "we can focus on the contents of the string instead of things like escaping, or adding the text we're typing to the correct concatenated string part. PhpStorm will do all that for us." *(search summary)* ([PhpStorm blog, 2014](https://blog.jetbrains.com/phpstorm/2014/09/language-injections-enhancements-in-phpstorm-8/))
- **For Recall.** This is the core promise, and the core already does it: the person types plain words; the app writes the escapes, keeps the quote style and puts each change into the right piece of a joined string. Show the escaping in the Code change panel (4.1) so people can trust it, but never ask them to do it.
- *Direction: Library.*

### 4.6 A note on why, and AI suggestions as proposals

- **Seen in PromptLayer, Anthropic and OpenAI.** PromptLayer shows a diff before saving and says: "Add a commit message that explains why the prompt changed, then save the new version." Its "View Diff" compares versions side by side. ([PromptLayer: Editor and versioning](https://docs.promptlayer.com/features/prompt-registry/prompt-editor-versioning)) Anthropic's prompt improver rewrites a prompt, then asks for feedback on "what is and isn't working" and refines it again. ([Anthropic: Prompt improver, 2024](https://claude.com/blog/prompt-improver)) OpenAI's Optimize returns a summary of its changes and a preview before you apply them *(search summary)*. ([OpenAI Help: Prompt management](https://help.openai.com/en/articles/9824968-prompt-management-in-the-api-platform))
- **For Recall.** An optional one-line note on Save ("Shorter answers for mobile"), kept in the history (4.4) and easy to copy into a commit message later. If AI help with writing is added later (the owner also wants to "build prompts like how recaller does", owner-taste.md, section 4), its suggestions arrive as an ordinary unsaved change with a summary, reviewed like any other edit, and never applied by themselves.
- *Direction: Library, later.*

---

## 5. Trust and status signals

**Why it matters here.** The promise is that every prompt shows exactly what the code sends, checked by two independent readers ([SPEC section 0](../../SPEC.md)). Without an Anthropic key, v0.1 put a hollow ring on every row. Nearly every row said "unknown", and nothing stood out.

### 5.1 Few states, exact meanings, in words

- **Seen in GitHub's commit verification.** A commit is "Verified", "Partially verified" or "Unverified", and each word has a precise definition. Hovering over the Verified badge shows when it was checked. A commit with no signature gets "No verification status": no badge at all, unless the person turns on the stricter "vigilant mode". ([GitHub: Verification statuses](https://docs.github.com/en/authentication/managing-commit-signature-verification/displaying-verification-statuses-for-all-of-your-commits), [About commit signature verification](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification))
- **For Recall.** At most three trust states on the main surface, each a word plus a mark: "Checked" (both readers agree), "Needs a look" (they disagree), and nothing for "not checked". Hover or focus adds "Checked by Claude at 10:42, on this version of the file". When checking is off, don't ring every row. Say it in one place instead ("Turn on double-checking" in the header), and in Settings.
- *Directions: all.*

### 5.2 Colour means status only; "in progress" looks unfinished

- **Seen in Temporal.** Its redesigned workflow view uses colour for status, never for category: red for failed, dashed red for retrying, dashed purple for pending, green for done. Work in progress shows on the item itself, "not as a separate entity in a different area". ([Temporal blog, April 2024](https://temporal.io/blog/the-dark-magic-of-workflow-exploration))
- **For Recall.** Green for checked, amber for needs a look, neutral for everything else. A check in progress is a moving, dashed ring on the row itself. Providers, folders and models never get status colours. Muted tones only (owner-taste.md: no brown, violet or pink), and every colour also has a word or a shape (WCAG 1.4.1).
- *Directions: all.*

### 5.3 A problem opens on the problem

- **Seen in Inngest.** Steps are green when completed, red when failed and grey when cancelled. Each retry is its own bar, and the step shows an "Attempt N" badge. For a failed step, the error details open by default. ([Inngest: Traces](https://www.inngest.com/docs/platform/monitor/traces))
- **For Recall.** Opening a prompt that needs a look lands on the two readings side by side, with the first difference marked. A check that failed (no network, a refusal) is a separate state from "needs a look": it says what happened in words and offers "Try again".
- *Directions: Library, Tracker.*

### 5.4 One word for a comparison

- **Seen in Braintrust and Promptfoo.** In Braintrust's playground, the "base task is the source for diffing outputs", a diff switch marks the differences, and each column compared with the base gets a pill: Improvement, Regression, Tradeoff or Tie. ([Braintrust: Playgrounds](https://www.braintrust.dev/docs/evaluate/playgrounds)) Promptfoo's viewer filters rows to All, Failures, Passes, Errors, Different or Highlights. ([Promptfoo: Web viewer](https://promptfoo.dev/docs/usage/web-ui/))
- **For Recall.** After a save, the re-check answers in one phrase: "Still checked" or "Needs a look". The comparison of the two readings gets a "Show only the differences" switch.
- *Direction: Library.*

### 5.5 Marks expire when the code changes

- **Seen in GitHub and Zapier.** In a pull request, "If the file changes after you view the file, it will be unmarked as viewed." ([GitHub: Reviewing proposed changes](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/reviewing-proposed-changes-in-a-pull-request)) Zapier flags "outdated mappings" with a yellow warning (3.2).
- **For Recall.** Tie every mark (checked, reviewed, saved) to the file version it was made on. The core already keys its checks by the file's hash. When the file changes on disk, the mark turns into "Changed since the last check" by itself. Never show a stale "Checked".
- *Directions: all.*

### 5.6 One place for everything that needs attention

- **Seen in GitHub.** On the redesigned "Files changed" page, "Comment and annotation indicators appear in the file tree", and "A new side panel provides quick access to errors and warnings". ([GitHub changelog, 2025-06-26](https://github.blog/changelog/2025-06-26-improved-pull-request-files-changed-experience-now-in-public-preview/))
- **For Recall.** A "Needs your attention" list with counts: prompts that need a look, prompts the scanner couldn't read fully, possible AI calls, and calls Claude found that the scanner missed. Same-kind items are grouped, so "6 possible AI calls in core/catalog.js" is one row, not six ([app-review finding 6](../../notes/app-review.md)). Small markers in the list point to it.
- *Directions: Tracker, Library.*

---

## 6. See the product's AI steps as a whole (workflows)

**Why it matters here.** The owner's goal is the AI call "at a step in the workflow": classify, then extract, then reply. v0.1's Map drew folders and dots (`current/1280x800/23-map.png`), which shows where files are, not what the product does. The scanner knows each call, its function, its file and the chain of helper functions it goes through; it doesn't yet know the order of the steps.

### 6.1 A list of steps in order beats a free canvas

- **Seen in Temporal and Zapier.** Temporal's Compact view shows a workflow's steps as a plain ordered list; "The Compact view does not take clock time into consideration", and steps of the same kind that start together fold into one line with a count. ([Temporal blog, April 2024](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)) Zapier's editor gives a "panoramic view" where you "clearly see all the different paths an automation could take", with notes on each step. ([Zapier: Visual editor](https://zapier.com/blog/introducing-visual-editor/)) The first research found that free node-and-wire canvases "get messy for real app code" ([docs/research.md](../../docs/research.md), "Insights and gaps from the visual scan").
- **For Recall.** Each workflow is a vertical list of AI steps in code order. Each step is a card you can read: a plain name, a one-line excerpt of its prompt, provider and model, and its status word. A branch is an indented sub-list ("If the ticket is urgent").
- *Direction: Flows.*

### 6.2 Group repeats; open them on demand

- **Seen in Langfuse and LangSmith.** "An **Aggregated / Expanded** toggle sits in the top-left of the graph." Aggregated is "a compact overview" where steps with the same name "collapse into a single node with a counter" (`retrieve_docs (3/3)` "means it ran three times"); in Expanded, "Every call is its own node." "Your choice is remembered across traces." ([Langfuse changelog, 2026-07-13](https://langfuse.com/changelog/2026-07-13-graph-view-modes)) LangSmith folds repeated calls into one row: "Expand the group to see each individual call." ([LangSmith: View traces](https://docs.langchain.com/langsmith/view-traces))
- **For Recall.** jennie has 56 AI call sites, and 44 of them are calls to helper functions that wrap the real AI call ([notes/jennie-truth.md](../../notes/jennie-truth.md)). Show one step per underlying prompt, "used from 9 places", which opens into the list of places. Remember the choice.
- *Directions: Flows, Library.*

### 6.3 Never draw what the code doesn't say

- **Seen in LangGraph Studio.** Routes decided at runtime can't be drawn ahead of time, so Studio leaves those steps unconnected rather than guess (3.4). Studio can edit a step's prompt from the graph ("Studio allows you to edit prompts used inside individual nodes, directly from the graph interface"), but its playground route ends with "Copy updated prompts back to your graph." ([LangSmith: Studio](https://docs.langchain.com/langsmith/observability-studio))
- **For Recall.** Draw an arrow between two steps only when the code shows it: one function calls step A and then step B, or passes A's result into B. Otherwise, list the steps under "Order not known from the code". This needs new analysis in the core. Until then, group steps by the function or route that starts them, with no arrows. Edit in place from the step, with no copying back: that is the whole point of the app.
- *Direction: Flows.*

### 6.4 The flow and the selected step, side by side

- **Seen in Inngest.** Its run view has two panels: the timeline of steps on the left, and the details of the selected step on the right, with a divider you can drag. ([Inngest: Traces](https://www.inngest.com/docs/platform/monitor/traces))
- **For Recall.** The workflow list on the left, the selected step's full prompt on the right, using the same prompt panel as the Library. On the owner's wide screen both fit without stacking.
- *Direction: Flows.*

### 6.5 If there is a map, it needs words on it

- **Seen in GitHub Next and n8n.** GitHub Next's picture of a codebase draws "each file and folder as a circle", each with its name. Its author admits it "might take a minute to wrap your head around", and shows connections only on hover: "I only show connections from & to a file on hover." ([GitHub Next: Visualizing a codebase, 2021](https://githubnext.com/projects/repo-visualization)) n8n added a mini map because "For large workflows, the new mini map feature will make it easier to navigate while dragging the canvas." ([n8n community, 2024](https://community.n8n.io/t/help-us-test-the-new-n8n-canvas-beta/60070))
- **For Recall.** Any map shows each step's name and the start of its prompt on the map itself. Unlabelled dots are what failed in v0.1. Add a mini map only when a flow is taller than the window.
- *Direction: Flows.*

---

## 7. Track many prompts (status, filters, saved views)

**Why it matters here.** The owner asked for a UI "specifcally built for tracking and vissually seeing and also editing prompts". Tracking means answering "what needs me?", "what changed?" and "what have I already looked at?", without stages and without files in the repo.

### 7.1 Sections with counts that go to zero

- **Seen in Superhuman and Graphite.** In Superhuman, the number of conversations shows beside each split of the inbox, the number disappears when a split reaches zero, and Tab and Shift+Tab move between splits *(search summary)*. ([Superhuman: Split Inbox Basics](https://help.superhuman.com/hc/en-us/articles/38449611367187-Split-Inbox-Basics)) Graphite's pull request inbox has sections, starting with "Needs your review". You can add sections, change a section's name and filters behind its ⚙️, choose whether it counts toward the badge, and drag sections into a new order. ([Graphite: Review pull requests](https://graphite.com/docs/review-pull-requests), [Customize your inbox](https://graphite.com/docs/customize-pr-inbox))
- **For Recall.** The Tracker opens on sections with counts: "Needs a look 2", "Changed since last scan 5", "Not checked 31", "All 120". A section with nothing to do shows no number. Show counts only where they ask for action: in Recaller the owner asked for a counter to go ("Remove the counter next to used", owner-taste.md, section 4).
- *Direction: Tracker.*

### 7.2 Saved views: a search, a grouping and the details you want

- **Seen in Linear and Airtable.** Linear saves a filtered list as a view (Alt+V) and lets you star it into the sidebar. Its Display options set the layout, the grouping (group headers show a count), the order, "Show empty groups", and which details appear on each row without hiding any rows. ([Linear: Custom views](https://linear.app/docs/custom-views), [Display options](https://linear.app/docs/display-options)) Airtable views keep their hidden fields, filters, groups, sorts, record colours and row height, and a view can be shared by everyone, personal ("Personal views are views that only you can configure and edit"), or locked. ([Airtable: Getting started with views](https://support.airtable.com/docs/getting-started-with-airtable-views))
- **For Recall.** Ready-made views ("Needs a look", "Built while the app runs", "Edited by me", "Tests"), plus "Save this view" from any search and filters. Group by workflow, folder, provider or status, with group headings that stay in place while scrolling, and empty groups hidden. Views are kept per project in the app's data folder.
- *Direction: Tracker.*

### 7.3 A "Reviewed" mark that clears when the prompt changes

- **Seen in GitHub.** Marking a file Viewed in a pull request: "The file will collapse", a bar "shows how many files you've viewed", and the mark goes away if the file changes (5.5). ([GitHub: Reviewing proposed changes](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/reviewing-proposed-changes-in-a-pull-request))
- **For Recall.** A "Reviewed" tick on each prompt, and "38 of 120 reviewed" at the top. The tick clears when the prompt's text changes in a later scan. It is kept in the app's data folder, under the call's stable id and its text.
- *Directions: Tracker, Library.*

### 7.4 What's new or changed since you last looked

- **Seen in Linear and Inngest.** "Triage is a special inbox for your team": new issues from integrations or other teams land there and are handled with Accept (1), Decline (2), Mark as duplicate (3) and Snooze (H). ([Linear: Triage](https://linear.app/docs/triage)) Inngest's local server "polls your app for function changes". ([Inngest: Dev Server](https://www.inngest.com/docs/dev-server))
- **For Recall.** After each scan, compare with the last one and show "New prompts", "Changed prompts" and "Gone", since a teammate's commit can change a prompt. "Mark as seen" clears them. Scan again by itself when files change: the owner wants what can happen by itself to happen ("I dont want to keep clicking it", owner-taste.md, section 4). This needs the last scan kept in the app's data folder.
- *Direction: Tracker.*

### 7.5 Quick status filters, remembered

- **Seen in Promptfoo.** One control switches the rows between All, Failures, Passes, Errors, Different and Highlights. A result can be marked for review with Highlight, and "Viewer state syncs to the URL", so a filtered view can be bookmarked. ([Promptfoo: Web viewer](https://promptfoo.dev/docs/usage/web-ui/))
- **For Recall.** One status control above any list. The app reopens on the last view, filter and prompt.
- *Directions: Tracker, Library.*

---

## 8. First run and onboarding

**Why it matters here.** The first scan is where the owner decides whether they "understand" the app. They also asked for realistic sample repos to try it on.

### 8.1 Empty screens that say what's happening and what to do

- **Seen in NN/g's research.** Three guidelines: "Use Empty States to Communicate System Status", "Use Empty States to Provide Learning Cues" and "Use Empty States to Provide Direct Pathways for Key Tasks". "Totally empty states cause confusion about how and whether the system is working." ([NN/g: Empty states in complex applications, 2021](https://www.nngroup.com/articles/empty-state-interface-design/))
- **For Recall.** Every empty panel says why it is empty and offers the next step. No project yet: "Open a project folder" and "Try a sample project". No prompts found: "No AI calls found in 214 files", and what was looked for. Checking off: "Add your Anthropic key to double-check every prompt".
- *Directions: all.*

### 8.2 Try it on realistic sample code first

- **Seen in Linear, Langfuse and Promptfoo.** Linear invites new users to "explore our demo workspace to see how issues, projects, and workflows fit together". ([Linear: Start guide](https://linear.app/docs/start-guide)) Langfuse offers "a live, shared project that lets you explore Langfuse's features with real data". ([Langfuse: Example project](https://langfuse.com/docs/demo)) Promptfoo's `promptfoo init --example getting-started` "will create a new directory with a basic example that tests translation prompts across different models". ([Promptfoo: Getting started](https://promptfoo.dev/docs/getting-started/))
- **For Recall.** A "Try a sample project" button that opens one of the realistic sample repos being made in `test/corpus/samples/`, read by the real scanner, with any edits going to a scratch copy. The data must never be faked.
- *Directions: all.*

### 8.3 Scan at once, and say what is happening

- **Seen in Inngest and NN/g.** Inngest's local server "detects apps on common ports and endpoint paths", and then "The **Apps** page should show your app, and the **Functions** page should list its functions." ([Inngest: Dev Server](https://www.inngest.com/docs/dev-server)) NN/g: "Use a progress indicator for any action that takes longer than about 1.0 second", use a percent-done bar for waits of 10 seconds or more, and give "a text explanation of the process," such as "Updating address 3 of 50." ([NN/g: Progress indicators, 2014](https://www.nngroup.com/articles/progress-indicators/))
- **For Recall.** Opening a folder scans it, as v0.1 does. Show progress in words with counts ("Reading 120 of 340 files"), and let prompts appear as they are found: the owner wants results as they happen and keeps asking "whats happening now" (owner-taste.md, section 8).
- *Directions: all.*

### 8.4 Do the first real thing together, on their own prompts

- **Seen in Superhuman and Raycast.** Superhuman's onboarding was a one-to-one video call of at least 30 minutes, in which the specialist had the new user do each action himself, on his own inbox. Its one gap, in the same write-up: "Superhuman never noticed that I wasn't using their software yet." ([Gainsight: Lessons from Superhuman's onboarding, 2019](https://www.gainsight.com/blog/5-lessons-i-learned-from-superhumans-onboarding/)) Raycast's Walkthrough command offers onboarding tasks: "Complete tasks, track your progress, and discover the full power of our action panel". ([Raycast changelog 1.26.0, 2021](https://raycast.com/changelog/1-26-0))
- **For Recall.** After the first scan, a three-step checklist on the person's own prompts: open a prompt; change a word and see the code change; save it, or Undo. Each step ticks itself when it is done. The checklist can be closed, and stays under Help.
- *Directions: all.*

### 8.5 Teach at the moment of need, not with a tour

- **Seen in NN/g's research.** "Tutorials interrupt users, don't necessarily improve task performance, and are quickly forgotten." Help that appears when it is useful, is easy to dismiss and easy to bring back works better. ([NN/g: Onboarding tutorials vs. contextual help, 2023](https://www.nngroup.com/articles/onboarding-tutorials/))
- **For Recall.** The first time someone clicks a value pill, one line: "Filled in by your code. To change it, edit customer.name in billing.py." The first time on shared text: "Also used by 2 other prompts." These replace v0.1's permanent legend line.
- *Directions: all.*

---

## Anti-patterns to avoid

| # | Don't | Why | Instead |
|---|---|---|---|
| A1 | Dots, rings or icons with no words, or labels that appear only on hover. | NN/g: "a text label must be present alongside an icon to clarify its meaning", and "Don't rely on hover to reveal text labels". ([Icon usability](https://www.nngroup.com/articles/icon-usability/)) v0.1's Map was dots (`current/1280x800/23-map.png`). | Every mark has a word next to it; steps show their name and text (6.5). |
| A2 | Information people need, only in a tooltip. | NN/g: "Users shouldn't need to find a tooltip in order to complete their task", and "Tooltips that appear only on mouse hover are inaccessible for users that rely on keyboards to navigate." ([Tooltip guidelines](https://www.nngroup.com/articles/tooltip-guidelines/)) | Put it on the surface, or one visible click away. |
| A3 | Colour as the only signal. | WCAG 1.4.1: "Color is not used as the only visual means of conveying information". ([W3C](https://www.w3.org/WAI/WCAG21/Understanding/use-of-color.html)) | Colour plus a word or a shape (5.2). |
| A4 | A legend people must read before they can understand the screen. | v0.1 needed a line under every prompt to explain green and grey, and a legend on top of the Map. | Shapes that explain themselves, and tips at the moment of need (section 3, 8.5). |
| A5 | Engineering structure first: folder paths, `file:line`, slot names, machine-made names. | The owner's whole answer to a jargon-heavy question was "what?" (owner-taste.md, section 4). jennie's list reads "Main", "Main (2)" … (`current/1280x800/jennie-01-list-first-screen.png`). Langfuse advises naming by feature and step. | Plain names and the prompt's own words first, technical details one click away (1.2, 1.5, 2.3). |
| A6 | Inventing anything: arrows the code doesn't state, example values, a model name. | LangGraph Studio leaves runtime routes unconnected rather than guess (3.4). The owner chose "Mark now, capture later". | An honest gap with a plain reason (3.4, 6.3). |
| A7 | Writing to the file before the person approves, or a diff they can't act on. | "Highlighting without a clear per-change Apply is just “show me damage after the fact.”" ([Cursor forum](https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856)) | Pending edits, Undo per piece, and only Save writes (4.2). |
| A8 | Copying a prompt back into the code by hand, or keeping a second copy as the truth. | LangSmith Studio's playground route ends with "Copy updated prompts back to your graph." Langfuse's GitHub sync "is one-directional", and "Langfuse never reads from your repository." ([Langfuse: GitHub integration](https://langfuse.com/docs/prompt-management/features/github-integration)) | The code is the only truth, edited in place (4.5). |
| A9 | "Are you sure?" on everyday actions. | NN/g: "if you warn people too much, they stop paying attention". ([Confirmation dialogs](https://www.nngroup.com/articles/confirmation-dialog/)) In Recaller the owner kept Undo instead of confirmations. | A Save that names its file, then Undo (4.3). |
| A10 | A tour or slideshow at first launch. | NN/g: tutorials "are quickly forgotten". ([Onboarding tutorials](https://www.nngroup.com/articles/onboarding-tutorials/)) | A sample project, a three-step checklist and tips in context (8.2–8.5). |
| A11 | Stacking everything in one column on a wide screen. | In v0.1, editing pushed the prompt off the screen under the code (`current/1280x800/15b-editing-diff.png`). The owner's screen is 4096×1104 CSS pixels: width is plentiful, height is scarce. | Prompt and code side by side (4.1, 6.4). |
| A12 | Walls of identical rows. | Before the app-review fixes, six rows read "A possible AI call · core/catalog.js:1112"; after them, each still takes a row of its own ([notes/app-review.md](../../notes/app-review.md), [notes/fix-app.md](../../notes/fix-app.md)). | Group them with a count (5.6, 6.2). |
| A13 | Lines of prose longer than about 80 characters. | Baymard: users tire of very long lines, such as "100+ characters". | A reading column about 70 characters wide (2.1). |
| A14 | A free node-and-wire canvas for steps that mostly run one after another. | The first research: such canvases "get messy for real app code". Temporal shows its steps as a plain ordered list in its Compact view. | An ordered list of steps, arrows only where known (6.1, 6.3). |
| A15 | Status marks when nothing is known. | Without a key, v0.1 put a hollow ring on all 68 jennie rows. GitHub shows no badge at all for unsigned commits unless asked to. | Say "not checked" in one place; mark only what was checked (5.1). |

---

## A market note that supports this design

OpenAI is retiring the prompts it stored for people. Its deprecations page, dated June 3, 2026, says "reusable prompt objects are being deprecated", that "The `v1/prompts` API and reusable prompt objects are scheduled to shut down" on Nov 30, 2026, and advises: "move reusable prompt content into your application code." ([OpenAI: Deprecations](https://developers.openai.com/api/docs/deprecations)) Its prompting guide now says: "Use git history, PR review, release tags, and feature flags to review, ship, compare, and roll back prompt changes." ([OpenAI: Prompting](https://developers.openai.com/api/docs/guides/prompting)) Humanloop, whose prompt editor is one of the products studied here, shut down in 2025 ([docs/research.md](../../docs/research.md)). More teams' prompts will live in their own code, which is exactly where Recall reads and edits them.

---

## Which prototype direction uses what

| Direction | Patterns that matter most |
|---|---|
| **Library**: find, read and edit prompts | 1.1, 1.2, 1.3, 1.5, 1.6, 2.1–2.6, 3.1–3.5, 4.1–4.6, 5.1, 5.3, 5.4 |
| **Flows**: the product's AI steps as a whole | 6.1–6.5, 1.4, 2.2, 3.4, 3.5, 5.2 |
| **Tracker**: status, filters, saved views | 7.1–7.5, 1.3, 1.4, 5.1, 5.5, 5.6 |
| **Every direction** | 8.1–8.5, 2.1, 3.1, 3.2, 5.2, and all the anti-patterns |

---

## Sources, and how each was read

All were read on 2026-10-21. "Read" means the page itself was fetched. "Search summary" means the page blocked our reader, and the point comes from a search engine's summary of it.

**Prompt tools**

- Anthropic: [prompt improver](https://claude.com/blog/prompt-improver) (read; Oct 2024), [evaluate prompts](https://claude.com/resources/articles/evaluate-prompts) (read; Jul 2024: "compare the outputs of two or more prompts side by side", grading "on a 5-point scale"), [Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) (read), [prompt templates and variables](https://docs.claude.com/en/docs/build-with-claude/prompt-engineering/prompt-templates-and-variables) (search summary; now redirects into Prompting best practices).
- OpenAI: [deprecations](https://developers.openai.com/api/docs/deprecations) (read), [prompting guide](https://developers.openai.com/api/docs/guides/prompting) (read), [prompt management help](https://help.openai.com/en/articles/9824968-prompt-management-in-the-api-platform) (search summary; blocked).
- Langfuse: [prompt management at scale](https://langfuse.com/resources/engineering/prompt-management-at-scale), [version control](https://langfuse.com/docs/prompt-management/features/prompt-version-control), [graph view modes](https://langfuse.com/changelog/2026-07-13-graph-view-modes), [example project](https://langfuse.com/docs/demo), [GitHub integration](https://langfuse.com/docs/prompt-management/features/github-integration) (all read).
- PromptLayer: [registry overview](https://docs.promptlayer.com/features/prompt-registry/overview), [editor and versioning](https://docs.promptlayer.com/features/prompt-registry/prompt-editor-versioning) (read).
- Braintrust: [playgrounds](https://www.braintrust.dev/docs/evaluate/playgrounds) (read).
- Humanloop: [comparing prompts](https://humanloop.com/docs/guides/evals/comparing-prompts) (read). It shows a table of all versions; pick two rows and "Show diff" marks additions in green and deletions in red. The product shut down in 2025; the docs are still online.
- Vellum: [prompt engineering docs](https://docs.vellum.ai/product/prompts/prompt-engineering) (read). Its product-update blog posts about the prompt editor now return "410 Gone".
- Promptfoo: [web viewer](https://promptfoo.dev/docs/usage/web-ui/), [getting started](https://promptfoo.dev/docs/getting-started/) (read).

**Flow and pipeline tools**

- LangGraph and LangSmith: [Studio overview](https://docs.langchain.com/langgraph-platform/langgraph-studio), [Studio docs](https://docs.langchain.com/langsmith/observability-studio), [forum thread on unconnected nodes](https://forum.langchain.com/t/visualizing-graph-when-using-command-object-without-edges/760), [view traces](https://docs.langchain.com/langsmith/view-traces) (all read).
- n8n: [expressions](https://docs.n8n.io/data/expressions/), [mapping in the UI](https://docs.n8n.io/data/data-mapping/data-mapping-ui/) (dragging a field from the INPUT pane "generates the expression for you"), [new canvas post](https://community.n8n.io/t/help-us-test-the-new-n8n-canvas-beta/60070) (all read).
- Zapier: [mapping fields](https://help.zapier.com/hc/en-us/articles/8496343026701), [visual editor](https://zapier.com/blog/introducing-visual-editor/) (read; the post is undated).
- Temporal: ["Improving the Workflow experience"](https://temporal.io/blog/the-dark-magic-of-workflow-exploration) (read; Alex Tideman, April 2024).
- Inngest: [traces](https://www.inngest.com/docs/platform/monitor/traces), [dev server](https://www.inngest.com/docs/dev-server) (read).

**Review and diff tools**

- GitHub: [Files changed changelog](https://github.blog/changelog/2025-06-26-improved-pull-request-files-changed-experience-now-in-public-preview/), [reviewing changes](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/reviewing-proposed-changes-in-a-pull-request), [suggestions](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/incorporating-feedback-in-your-pull-request), [non-code files](https://docs.github.com/en/repositories/working-with-files/using-files/working-with-non-code-files), [verification statuses](https://docs.github.com/en/authentication/managing-commit-signature-verification/displaying-verification-statuses-for-all-of-your-commits), [about verification](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification), [file finder](https://docs.github.com/en/search-github/searching-on-github/finding-files-on-github) (all read).
- Graphite: [review](https://graphite.com/docs/review-pull-requests), [PR page](https://graphite.com/docs/pr-page-overview), [customize inbox](https://graphite.com/docs/customize-pr-inbox) (read).
- Cursor: [forum thread](https://forum.cursor.com/t/bring-back-per-change-apply-inline-diff-review-you-re-throwing-away-your-best-ux-advantage/160856) (read). Cursor's old review docs now redirect, and the new page doesn't describe per-change review.
- VS Code: [review AI edits](https://code.visualstudio.com/docs/chat/review-code-edits), [1.63 notes](https://code.visualstudio.com/updates/v1_63), [1.66 notes](https://code.visualstudio.com/updates/v1_66), [code navigation](https://code.visualstudio.com/docs/editing/editingevolved) (all read).
- JetBrains: [language injections](https://www.jetbrains.com/help/idea/using-language-injections.html) (read), [PhpStorm blog](https://blog.jetbrains.com/phpstorm/2014/09/language-injections-enhancements-in-phpstorm-8/) (search summary; blocked).

**Lists, tables and documents**

- Linear: [filters](https://linear.app/docs/filters), [display options](https://linear.app/docs/display-options), [custom views](https://linear.app/docs/custom-views), [triage](https://linear.app/docs/triage), [start guide](https://linear.app/docs/start-guide) (read); [peek](https://linear.app/docs/peek) (search summary); [UI redesign post](https://linear.app/now/how-we-redesigned-the-linear-ui) (read; March 2024: it set out to "reduce visual noise", tested with "stress tests" across the main views, and raised contrast).
- Raycast: [search bar](https://manual.raycast.com/search-bar), [action panel](https://manual.raycast.com/action-panel) (read; "Each action shows its keyboard shortcut on the right, so you can learn to trigger them directly over time"), [changelog 1.26.0](https://raycast.com/changelog/1-26-0) (read).
- Superhuman: [split inbox help](https://help.superhuman.com/hc/en-us/articles/38449611367187-Split-Inbox-Basics) (search summary; blocked), [Gainsight on its onboarding](https://www.gainsight.com/blog/5-lessons-i-learned-from-superhumans-onboarding/) (read; Nick Mehta, 2019).
- Airtable: [views](https://support.airtable.com/docs/getting-started-with-airtable-views), [record review](https://support.airtable.com/docs/interface-layout-record-review) (read).
- Notion: [synced blocks](https://www.notion.com/help/synced-blocks), [format your page](https://www.notion.com/help/columns-headings-and-dividers), [style your page](https://www.notion.com/help/customize-and-style-your-content) (read).
- Apple Mail: [viewing settings](https://support.apple.com/guide/mail/cpmlprefview) (search summary).

**Design research**

- NN/g: [empty states](https://www.nngroup.com/articles/empty-state-interface-design/) (Kate Kaplan, 2021), [onboarding tutorials vs. contextual help](https://www.nngroup.com/articles/onboarding-tutorials/) (Page Laubheimer, 2023), [confirmation dialogs](https://www.nngroup.com/articles/confirmation-dialog/) (Jakob Nielsen, 2018), [icon usability](https://www.nngroup.com/articles/icon-usability/) (Aurora Harley, 2014), [tooltip guidelines](https://www.nngroup.com/articles/tooltip-guidelines/) (Alita Kendrick, 2019), [progress indicators](https://www.nngroup.com/articles/progress-indicators/) (Katie Sherwin, 2014). All read.
- [Baymard: line length](https://baymard.com/blog/line-length-readability) (read; 2022). W3C: [WCAG 1.4.8](https://www.w3.org/WAI/WCAG21/Understanding/visual-presentation.html) and [WCAG 1.4.1](https://www.w3.org/WAI/WCAG21/Understanding/use-of-color.html) (read). [GitHub Next: Visualizing a codebase](https://githubnext.com/projects/repo-visualization) (read; Amelia Wattenberger, 2021).

**From this repository**

- [SPEC.md](../../SPEC.md), [notes/app-ui.md](../../notes/app-ui.md), [notes/app-review.md](../../notes/app-review.md), [notes/fix-app.md](../../notes/fix-app.md), [notes/jennie-truth.md](../../notes/jennie-truth.md), [owner-taste.md](owner-taste.md), the v0.1 captures in [current/](current/), and the first research in [docs/research.md](../../docs/research.md). All read only.
