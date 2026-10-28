# A small prompt editor and a calmer overview

The owner asked for a small window that pops up to edit a prompt and a main screen with
fewer distractions and concrete, readable information. Iris 0.6.2 keeps the main overview
focused on AI jobs and established steps, with one explanation or source excerpt per job.
Cross-job links, possible prompts, variant lists and evidence are expandable. Possible links
retain their labels and no ordering is inferred from a suggested connection.

Edit prompt now opens a centered dialog, capped at 720 by 650 CSS pixels and constrained to
the viewport. The overview is dimmed and inert. The dialog contains the title, actual source
destinations, exact prompt text and editing actions. Branch conditions and shared-text warnings
remain visible where relevant; runtime values remain locked. Supporting discovery, provider
and flow details stay in the reader's disclosures rather than the editing window.

Tab wraps within the dialog. Escape closes editing while retaining drafts, or returns from
review to editing. Closing never saves. Navigation and scan shortcuts cannot interrupt the
dialog; closing is disabled during a write. Review and Save to codebase stay in the same
small window, with internal scrolling for long prompts and a fixed action bar. Successful
save returns to the reader and its existing Undo action. Original source authorization,
hash/encoding checks and atomic saves are unchanged.

Validation uses synthetic fixtures and mocked APIs only, including hidden offscreen Electron
windows. No screenshots, user screen/browser access or user project tests are used. No commit
or push is made.

Validation: `npm test` passed **1,152 tests**, with four skipped and zero failures, followed
by **265/265 corpus cases**. All **41/41 offscreen UI checks** passed. New checks cover the
dialog's dimensions and centering, long-text scrolling, visible actions at widths 600–2560
and native zoom 70–130%, background/keyboard isolation, retained drafts, locked values,
review without writing, source-file saving and return to the reader. Existing source-linked
save/Undo, read-only, conditional/image dataflow and overview checks remain passing.
`git diff --check` passed. Built `dist/Iris Setup 0.6.2.exe` successfully using the installed
Electron distribution. The packaged version and all 13 checked source/editor/interface hashes
match the tested source. After the owner closed Iris and explicitly approved installation,
the silent NSIS installer completed with exit code 0. **Iris 0.6.2 is installed** in
`%LOCALAPPDATA%/Programs/iris`; its version and all 13 checked file hashes match the tested
source. No running app was interrupted and no app was launched by the assistant.
