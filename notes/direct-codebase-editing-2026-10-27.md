# Edit prompts directly in their original code files

The owner asked to edit prompts inside Iris, linked to the codebase, with saves going back
into the code itself. The existing editor already writes original files; its Edit action and
actual destination were too hidden. Iris 0.6.1 makes the link and actions visible.

The prompt reader now has a visible codebase/source strip and Edit prompt button. Destination
files come from editable literal SourceRefs and edit locks, rather than the AI call's file.
Imported prompt definitions therefore show their real definition files. The call-site file is
separately labelled Used in under Code details. Read-only text shows its source and reason.

The editing flow remains Edit prompt, change the text, Review changes, then Save to codebase.
Review lists the exact original files being changed. No prompt exports or replacement prompt
files are created. Runtime values remain locked; hash, literal-encoding, rereading and atomic
save checks remain in place, alongside shared-text notices and Undo after save.

The audit found a real save blocker: a catalogue-recognized call with an unresolved field
could suppress the source-grounded rereading of a novel field at that same call. The editor
now omits discovery duplicates only when the independent reader actually recovered those
literal source references. This preserves the existing conditional-prompt safeguards while
allowing exact new fields to save and undo normally.

Synthetic real-worker tests verify both the formerly blocked field and an imported prompt:
only the original definition file changes, caller code stays byte-for-byte unchanged, prompt
identity survives saving, Undo restores the original, no exported/leftover files appear, and
no additional AI requests are made by save or undo. All validation uses synthetic projects
and mocked Claude responses. No user project is used as test data, and no screenshots or
user screen/browser access occur. No commit or push is made.

Final validation: `npm test` passed **1,152 tests**, with four skipped and zero failures;
**265/265 corpus cases** passed. The full synthetic offscreen UI suite passed **39/39**,
including imported-file destination/source distinctions, explicit codebase Save, one primary
action per state, read-only reasons, save/Undo busy-state guards and responsive layouts.
`git diff --check` passed. All source fixtures and model responses were synthetic/mocked.

Built `dist/Iris Setup 0.6.1.exe` successfully using the installed Electron distribution.
The packaged version and all 13 source-check/editor/interface file hashes match the tested
source. After the owner closed Iris and explicitly approved installation, the silent NSIS
installer completed with exit code 0. **Iris 0.6.1 is installed** in
`%LOCALAPPDATA%/Programs/iris`; its package version and all 13 installed file hashes match
the tested source. No app was launched by the assistant. Reopen Iris and scan to use the
visible source-linked Edit prompt → Review changes → Save to codebase flow.
