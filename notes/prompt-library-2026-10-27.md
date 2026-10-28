# Prompt library and scan isolation

The owner wants to scan a codebase, isolate the messages it sends to AI, organize them, and
see their flow only where a flow exists. They explicitly chose every message role, including
user and assistant messages, rather than only system instructions.

The main views now use a focused prompt model. All prompts is grouped by source file. Projects
without a readable sequence open there. Workflows shows sequences established by the existing
call graph, followed by independent prompts grouped by file. A source definition keeps its
source-only notice; its place in a file does not imply execution order. Unknown request bodies,
warnings and test prompts remain accessible in Scan details and do not inflate the main count
or appear in its jump search. Known runtime placeholders and all message roles remain visible.

The scanner excludes known Ollama management routes and model-list endpoints: requests for
server status or loading a model do not supply a prompt. It still reads unknown request paths
and preserves unreadable requests in scan results. Generated `output` and `.output` folders
join the existing exclusions for `dist`, `out`, dependencies and build artifacts, preventing
old generated copies from appearing as application prompts.

JavaScript/TypeScript now recover named module prompt definitions through the same evaluator,
source ranges and save validation used for calls. This fills the previous Python-only source
template gap without executing the project. Definitions already read in a call are not repeated.
HTML/SQL templates and unknown conditional definitions are excluded.

Tests use synthetic sources only. Added regression coverage checks message-role preservation,
management-route exclusion, output-folder exclusion, JS/TS source templates and exact editing,
main-view isolation, file grouping, test classification and source-established flows. Offscreen
UI tests exercise the revised navigation, details, grouping, editing, diff, save and undo without
taking screenshots or accessing the user's open apps or browser. No user project was used as
test input and no real AI API was called.

Version: 0.3.2. The earlier 0.3.1 URL discovery fix is retained.

Validation: 1,055 tests passed, four skipped, zero failed; 263/263 corpus cases passed;
all 26 offscreen UI checks passed. Installer built successfully at `dist/Iris Setup 0.3.2.exe`.
Installed silently (exit 0); version and all nine changed application files match the source.
No commit or push was made.
