# Local prompt-method research worker, 2026-10-27

Owner of src/research, src/cli/research.js, research unit tests, discovery guidance
integration and this note. Existing uncommitted Iris changes were preserved.

The owner requested a separate local Qwen agent that researches evolving prompt
construction/extraction, uses web/GitHub, challenges discoveries through another agent,
documents useful findings and handles long jobs and sharing. Added Prompt Observatory:
researcher → fresh-context challenger → deterministic synthetic AST/source evaluation →
accepted research hints → periodic re-audit/quarantine. It learns a reviewed knowledge
base; it does not fine-tune weights or claim complete coverage.

No new dependencies or UI. Native Node fetch talks to loopback Ollama and configured
public research services. Brave/GitHub tokens are explicit optional config. Public-only
GitHub search, allowlisted source hosts, deadlines, byte/context limits, sequential model
calls, immutable evidence and hash-bound reviews constrain the research loop. Follow-up
searches have depth/breadth limits. All validation inputs are synthetic virtual projects.

Durable state, full-source/passage evidence, report histories, retries, cancellation,
atomic checkpoints, serialized dead-lock recovery and resolved-path guards are included.
Accepted guidance enters desktop AI discovery as bounded untrusted data; exact grounding,
catalogue, parser union and save safeguards remain authoritative. Model/policy-aware TTL
dedup allows improved agents to reconsider unchanged sources. Stale, failed or overbroad
findings cannot become current guidance. Reports expose original and later reviews.

Independent agents implemented clients, validator and hint integration; cross-reviews
found and fixed lock races, path aliases, lost follow-ups, report repair, stale audit
reports and provenance loss. Supported selector forms are deliberately narrow; unknown
forms remain research gaps for subsequent ordinary implementation and review.

Local readiness: nvidia-smi reports RTX 5080 / 16,303 MiB VRAM / driver 617.42. Ollama has
qwen3-14b-longrun-agent:latest (~9GB), selected in config/prompt-observatory.local.json.
Read-only doctor initially confirmed installed:true. After final checks, the owner
explicitly approved starting the hidden background worker. It is running as Node PID
45552, with records under %APPDATA%/Iris/prompt-observatory. Production research has begun
on public sources. Doctor confirms gpuVerified:true and the full model in GPU memory
(10,315,743,887 bytes, ~9.6 GiB, 16K context). Initial unsupported proposals were rejected
by the gate despite model support. This was production research, not a test using user
data. No model download occurred. The generic default remains qwen3.5:9b.
See docs/prompt-observatory.md for operation.

Tests use only synthetic fixtures and mocked APIs. Sandbox temp-file renames and child
interpreters initially failed; the full suite runs with TEMP/TMP in workspace/tmp and
normal approved process/filesystem access. Final counts are recorded in ai_memory.
No screenshots, user screen/browser access, real project scans, commit or push.

Release: bumped package/lock to 0.7.0. Built dist/Iris Setup 0.7.0.exe (118,169,936
bytes). Packaged version and ten source hashes match the tested repository.

The owner explicitly approved installation of Iris 0.7.0. Confirmed Iris was closed,
then ran the installer silently with a hidden process. NSIS exited 0. Installed at
%LOCALAPPDATA%/Programs/iris; version 0.7.0, the executable hash and all ten checked
research/integration source hashes match the package. Iris was not launched. The
approved background research worker (Node PID 45552) remains running. Reopen Iris;
new desktop scans now load current accepted research guidance from the shared store.
