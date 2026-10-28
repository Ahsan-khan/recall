# Selected Prompt library design

The owner asked for a human-readable, easy-to-use interface, selected the Prompt library
direction in the synthetic design preview, and requested installation. Version 0.4.0 implements
that design in the actual app. No cloud AI discovery or semantic naming was added in this UI
update; the existing optional independent reader and exact scanner remain available.

The home screen is now Your AI prompts: a searchable list with readable group headings and an
open prompt pane. Code-established flows provide group names; remaining headings come from
source filenames with separators removed. This provides honest, code-derived organization
without inventing an AI-generated purpose. Original names and exact source records stay intact.
The wide sidebar becomes compact top navigation. How they connect keeps the existing ordered
flow board; Review scan retains unknown request bodies, warnings and test results.

The reader uses ordinary text instead of a numbered code editor. Roles become Rules for the AI,
Message sent to the AI, Earlier AI reply, and Information from a tool. Runtime values display
their existing friendly labels; their original expressions remain available in tooltips. File
locations, function names, model information and independent-check setup are under Where this
lives. Found-in-code definitions explicitly retain their unconfirmed-use status.

Prompts open read-only. Edit prompt enables the existing source-aware editable spans while
preserving runtime values and shared-source locks. Review changes is the primary action after
typing; Save appears in the review. Ctrl+S opens review first and saves from that review. Shared
text has a visible warning during editing. Exact diff, stale-file checks, byte-range editing,
multi-file save and undo continue to use the existing core. Drafts survive view changes.

Implementation: `src/renderer/library.css`, `app.js`, `index.html`, `mapmodel.js`. The old flow
board remains tested. Library selection and vertical keyboard navigation work without requiring
a board element. The top chrome reserves space for Windows title-bar controls.

Only synthetic data was used in tests. No screenshots were taken, no open user app or browser
was controlled, and no real AI API was called. Offscreen UI checks: 28 passed, zero failed,
including read-only defaults, search, editing, review-before-save, keyboard navigation, saved
edits and undo, and layout checks at 900, 1280, 1440 and 2560 pixels.

Full validation: 1,057 tests passed, four skipped, zero failed; all 263 corpus cases passed.
Built `dist/Iris Setup 0.4.0.exe` successfully using the existing local Electron distribution.
Installed silently (exit 0), then verified version 0.4.0 and matching hashes for the library
styles, renderer, markup and scanner files. No commit or push was made.
