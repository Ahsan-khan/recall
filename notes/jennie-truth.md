# Jennie ground truth notes (the real-project check)

Task: jennie-truth (2026-10-17). This is SPEC section 9's "real-project check (read-only)": an independent, hand-made list of every AI call in `C:\Users\Ahsan\Desktop\jennie`, then a precise comparison with the scanner. This task owns no repository code. Its outputs are in the session scratchpad:

- `jennie-truth.json`: the hand-made list (56 call sites, plus expanded runtime texts, a "not calls" list and an "out of scope" list).
- `jennie-scan.json`: `node src/cli/scan.js C:/Users/Ahsan/Desktop/jennie --json --out ...`.
- Helper scripts (scratchpad only): `lits.js` (prints the cooked value of literals by parsing a file with the TypeScript API; it never runs the file), `make-truth.js` (builds the truth JSON), `show-scan.js`, `compare.js` (matches calls, diffs renders, re-decodes every text segment from jennie's bytes), and `repros/` (minimal repro projects for each finding).

## How the truth was made

1. I listed jennie's code files with `git ls-files -co --exclude-standard` (95 files: JS in `src/`, `scripts/`, `test/`; Python in `voice/`, `tests/`).
2. I grepped for every SDK shape, event type, URL and prompt-like keyword. Then I read each hit and the code around it by eye: `openai.js`, `conversation.js`, `fast-conversation.js`, `meeting-ai.js`, `notes.js`, `meetings.js`, `voice-out.js`, `tts-cache.js`, `tools.js`, `realtime-link.js`, `main.js`, `settings.js`, `scripts/check-openai.js`, `voice/llm.py`, `voice/assistant.py`, and the tests that call the real wrappers (`openai-stream`, `transcription`, `realtime-link`, `false-wakes`, `voice-out`, `helpers/mock-realtime`).
3. Literal values were typed by hand, then checked against the cooked values the TypeScript parser gives (`lits.js`). The one Python prompt was decoded by hand from its raw bytes (`od`), following SPEC's decoding rules.
4. The list was written before the scanner ran.

## Decisions

- **All jennie files are CRLF.** Template literals and the Python triple-quoted string give LF in their runtime values (JS cooks CRLF to LF; Python reads source with universal newlines, so `\` + CRLF is a line continuation).
- **Notation:** SPEC `renderPrompt`. `{{expr}}` is a runtime value or parameter. `⟦*: expr⟧` is not statically knowable; `*` means any plain reason is accepted.
- **Two levels of truth per call:**
  - `render` is what a reader following SPEC section 5 must produce. The strict comparison uses it.
  - `runtimeRender` is the real text behind helpers that SPEC does not require a reader to follow (`Conversation.instructions()`, `buildInstructions()`, `turnNote()`, `buildNotesRequest()`, `buildPrompt()`). It is used only for coverage findings.
- **Wrapper call sites are listed separately from the SDK call inside the wrapper**, because SPEC turns each call of a wrapper into its own call site. Test files count: the scanner scans them, and they really send these texts (to fakes or mock servers).
- **SPEC-allowed alternatives are written into `acceptable`.** Examples: F's own call site dropped once callers are found; `self.system` from `__init__` read as dynamic. These alternatives are not counted as errors.
- **Out of scope:** model-facing text that is not a SPEC prompt slot. Tool descriptions (`tools.js`), function-call outputs, Realtime `conversation.item.create` history items, transcription `keywords`, the `<meeting_records>` fence, and the settings defaults `DEFAULT_PERSONALITY` / `DEFAULT_VOICE_STYLE` (reached only through the settings store) are listed in `outOfScope`. They are not findings.
- **Severity in the report:**
  - high: wrong or lost prompt text, or an AI call path silently dropped;
  - medium: a SPEC-consistent coverage gap that hides a major prompt, or a wrong reason;
  - low: labels, statuses and messages.

## Result in one paragraph

The scanner reports 27 calls; the truth has 56 sites (12 SDK/event + 44 wrapper). Every text segment the scanner shows matches the truth character for character. All 24 text segments were re-decoded from jennie's raw bytes at their `contentStart..contentEnd`, and their line, column and `newline: '\r\n'` were checked: no differences. Of the 27 calls:

- 14 are identical to the truth.
- 6 differ only in role/slot labels or in the wording of a dynamic reason.
- 1 (`scripts/check-openai.js:116`) is better than the SPEC minimum: it shows the full meeting-notes request, exactly right.
- 3 differ:
  - `style || undefined` is shown as a placeholder (twice);
  - `voice/llm.py` shows the system prompt as dynamic.
- 3 are extras that are correct detections: Realtime `conversation.item.create` events.

The 32 truth sites missing from the scan:

- 2 are by design: wrapper F's own sites, replaced by their callers.
- 1 is a Python wrapper site; no text is lost.
- 5 are JS src wrapper sites whose receivers are parameters; no text is lost.
- 24 are JS test wrapper sites that hold literal prompts, which are lost. The cause: `svc.client = new OpenAI(...)` makes the receiver unreadable.

## Deviations

- None from SPEC.md. This task added no repository code, so there are no unit tests of its own. Each finding has a minimal repro project under the scratchpad's `repros/` instead.
- jennie was never written to. One side effect to report honestly: early on I ran plain `git status` in jennie. Git takes `.git/index.lock` for a moment during that command, which changed the `.git` folder's timestamp. The index content and the working tree were untouched: the porcelain status hash was identical before and after the scan. Later git commands used `GIT_OPTIONAL_LOCKS=0`. The scanner itself only runs `git ls-files`.
- Python is not installed on this PC (only the Store alias). The claim that `"<LF>"` is a SyntaxError (repro r13) rests on the language rule, not on a local `compile()` run.
