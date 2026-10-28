# Jobs overview

The owner said the library still did not make the app easy to understand. They chose the
overview priority: "What my app uses AI for, and how those jobs connect."

Version 0.4.1 adds Overview as the default home screen, with no prompt editor open initially.
It summarizes the AI jobs found in the scan, then shows compact code-established step sequences
and the other request-owning jobs. Selecting a job or step opens the exact existing prompt reader.
The library, source-aware editing, review/save/undo, scan details and expanded flow board remain.

`mapmodel.buildOverview` uses the existing traced flows. Requests outside a flow are grouped by
their enclosing function or method, rather than by filename. Multiple request variants in one
function form one job without being given a guessed order. Module-level requests remain separate.
Source-only definitions are kept under an unconfirmed-use disclosure and do not count as jobs.
Unknown request bodies and warnings keep an incompleteness notice visible. Tests do not inflate
the overview. Sharing literal text produces a separate shared-text relationship, never an arrow.

Names are derived from code and descriptions are excerpts of recovered prompt text. No AI-generated
business-purpose summaries or cloud discovery pass were added. Ordered steps establish source call
order, not output-to-input data flow. The overview explains these limits in its evidence disclosure.

Regression tests use only synthetic fixtures. They cover job grouping, exact step order, request
variants, exclusion of tests and unconfirmed definitions, separate shared-text relationships, opening
the source-aware reader, and layout with and without the prompt pane. No screenshots or user app,
screen or browser inspection occurred.

Validation: 1,061 tests passed, four skipped, zero failed; all 263 corpus cases and 30 offscreen
UI checks passed. Built `dist/Iris Setup 0.4.1.exe` successfully.
Installed silently (exit 0); version and all four changed renderer files match the source.
No commit or push was made.
