# d5 "Workflow map"

The owner chose this option: "home is a bold, minimal map of how your prompts are organized". Their words for the feel were "smart and bold and real developer".

- **Top bar:** the `{ }` mark and the app name, the project switcher, Ctrl+K "Jump to a prompt" (a command palette), Scan, and a small theme toggle. Nothing else.
- **Home is the map:**
  - Each workflow has a tracked uppercase label, its step count and entry function in mono, and a one-line description.
  - Then comes a line of step nodes in run order. Each node shows the step name and its provider in lowercase mono.
  - Workflows that don't fit the width wrap onto the next row with a rounded turn. The SVG wires are drawn from the real node positions.
  - Below the workflows: Standalone, Other prompts (no hand-made workflow) and a collapsed In tests.
  - A quiet stats line stays at the bottom.
- **Node states:**
  - normal: a filled dot;
  - needs a look: a ring in the status colour;
  - couldn't read: a hollow, dashed dot;
  - selected: larger, in the accent colour, with a soft halo;
  - edited but not saved: a small accent dot.
- **Hover:** a node shows the first line of its prompt and its file:line, and lights up every node that shares text with it.
- **Keys:** Left and Right follow run order. Up and Down go to the nearest node above or below. Enter opens a node and Esc closes it. Once the panel is open, the arrow keys move between nodes and update the panel live.
- **Prompt panel (split):** the map compresses on the left. On screens 2200px and wider, the split is a true side-by-side (46% map).
  - The header shows the step name, the workflow and step number, `provider · model`, file:line (opens the file in your editor) and a quiet status: "✓ double-checked", "● needs a look · compare", "not checked yet" or "couldn't read".
  - A step with two calls, such as the executive summary, gets a small version switch.
  - The editor surface has sections labelled System, User and Assistant, a line-number gutter and Geist Mono 14px at line-height 1.6.
  - Values filled in by your code are `{expr}` tokens.
  - Runtime parts are shown as `// decided when your app runs: …` comments.
  - Shared text gets a thin gutter bar; hover it for "Also used in N other prompts".
  - **Editing:**
    - Type straight into the text. Changed lines get a git-style accent bar.
    - A slim bar shows "N changes · Undo · Review diff · Save". Ctrl+S also saves.
    - Review diff is a unified diff of the real source file, built with `RC.spliceLiteral`. It has old and new line numbers, an `@@` header and intra-line marks.
    - After saving, the bar says "Saved into <file>" and offers Undo.
  - **Compare** shows the two readings side by side, simulated on one prompt per project, with "Mark as checked".
- **First run:** Ctrl+O, or "Open another folder…" in the project menu, shows a bold centred "Open a project folder". Next comes "Reading N of 340 files…", with map nodes appearing as they are found.
- **Themes:** they are set on `html[data-theme]` and switched with the toggle, Alt+1 or Alt+2.
  - **Nord** (default) uses the real palette. The accent is Frost `#88C0D0`; Aurora gives the status colours.
  - **Royal** is deep purple `#160F2E`, with a `#9B7BFF` accent and `#6E4BE8` fills.
  - Each theme has one accent, and colour is used only for meaning.

The default project is Briefhound (`research-agents`), which has the richest map: a 7-step workflow and several prompts that couldn't be read.

Screenshot hooks are on `window.D5`: `project`, `open`, `close`, `theme`, `step(name)`, `look`, `edit`, `review`, `compare`, `jump`, `cursor`, `hover`, `save`, `firstRun` and `scanning(read, total)`.

To capture, run `node scripts/run-electron.js design/capture.js d5-map` from `recall/`.
