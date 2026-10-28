# Claude-led discovery with exact source checks

The owner approved using Claude first to discover prompts and understand their purpose and
connections, followed by code checks. Unfamiliar AI integrations must not require a new
catalogue rule before their prompts can appear. The independent scanner remains a second
discovery path. The source text and safe in-place editing remain exact.

Iris 0.6.0 adds `src/core/discover.js`: every listed Python/JS/TS source file is reviewed,
regardless of AI-prefilter flags. Requests contain bounded source chunks, a source index and
related import/helper context. Code/comments/embedded prompts are explicitly untrusted data.
Responses are strict proposals with exact source expressions, purpose titles, summaries,
classification confidence, file/line evidence and suggested upstream relationships.

`src/core/discovery-source.js` uses existing language parsers/evaluators to find those actual
expressions, recover exact text and source references, and verify the input/anchor structure.
No API catalogue match is required. Source checks do not independently establish an unknown
vendor's AI semantics. Unlocatable or uncertain candidates stay visible and read-only, with
actual local code evidence; model-written runtime prose never becomes editable prompt text.

The core scan now performs Claude discovery, source grounding, and the independent code scan,
then unions findings. Known calls get titles/summaries without duplicate cards; a Claude
omission cannot delete scanner findings. Unknown likely grounded inputs use the normal prompt
reader. Suggested relationships are explicitly possible; code-proven data dependencies retain
their own evidence. Uncertain candidates do not hide or lock independently editable definitions.

The reader caches only outside the project, keyed by discovery/schema/model version and the
full listed-source snapshot. Changed helper code invalidates prior results. Requests use
bounded concurrency and honor cancellation. Coverage states, source/chunk counts, context
limits, API failures and missing-key behavior are explicit. Reviewed source is not a promise
that every prompt or runtime path was discovered. Configuration-only and unsupported-language
prompts remain outside this source-discovery pass and may require review.

Desktop scans enable discovery by default using the configured Anthropic API key. The key
stays in the main/worker boundary and never reaches the page. The new setting can disable
discovery. Missing credentials or API failure shows code results with a setup/coverage notice.
The old automatic second-check control is removed from the UI; explicit per-prompt independent
checking remains. Scan progress distinguishes Claude discovery from source validation.

For edits, trusted parser-derived descriptors are carried from the stored scan into the editor
and save worker. Before/after rereading and destination/source guards protect novel prompts
without invoking Claude during a write. A post-save banner explains that exact text was
rechecked and earlier AI explanations require a full rescan to refresh.

All tests use synthetic projects, fake Claude responses and isolated test folders. No real
model calls or user project scans are used. No screenshots or user screen/browser access occur.
No commits or pushes are made. Final validation/build/installation results are recorded below.

Final validation: `npm test` passed **1,148 tests**, with four skipped and zero failures;
**265/265 corpus cases** passed. The full synthetic offscreen UI suite passed **38/38**.
`git diff --check` passed. Coverage includes unfamiliar API inputs, all-source discovery order,
source-coordinate failures, exact JS/Python recovery, imported helpers, complete-expression
guards, changed-destination signatures, same-anchor sibling edits, real worker save/reread,
unknown-schema recoveries alongside unresolved catalogue readings, preservation of known flows,
possible-finding authorization/lock boundaries, cache invalidation, API failures, cancellation,
coverage notices, escaped titles/evidence and no duplicate automatic verifier requests.

The existing Claude Opus 5.5 API model id was checked against the official models overview:
https://platform.claude.com/docs/en/models/overview
Live model behavior/account access was not tested; no user's API key or source was used.

Built `dist/Iris Setup 0.6.0.exe` successfully with the installed Electron distribution.
The packaged version and SHA-256 hashes of all 13 discovery/source-check/worker/interface
files match the tested source. After the owner closed Iris and explicitly approved installation,
the silent NSIS installer completed with exit code 0. **Iris 0.6.0 is installed** in
`%LOCALAPPDATA%/Programs/iris`; its package version and all 13 installed file hashes match
the tested source. No app was launched by the assistant. Reopen Iris and rescan to use it;
Claude discovery requires an Anthropic API key configured in Settings.
