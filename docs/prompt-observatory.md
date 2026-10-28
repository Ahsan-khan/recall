# Iris Prompt Observatory

A separate local research worker that studies how software supplies prompts to models.
It watches public SDK/framework releases, MCP prompt APIs, documentation and public
GitHub code. It proposes narrow extraction methods, challenges them in a separate
model context, and checks them with Iris's real parsers and source reader.

## Run on this PC

Node and Ollama are already installed. The local configuration selects the existing
`qwen3-14b-longrun-agent:latest` model. The driver reports an RTX 5080 with 16,303 MiB
VRAM; the owner specifies 64 GB system RAM. Readiness confirms the model is installed.
After the owner's approval the hidden worker was started (PID 45552). `doctor` confirms
the full model resident on the GPU: 10,315,743,887 bytes, about 9.6 GiB, at 16K context.
This is an observed memory reading, not a speed or quality benchmark.

Iris 0.7.0 is installed with the discovery integration. The installed executable and
ten checked research/integration source files match the tested package. Reopen Iris
and scan to use current accepted guidance from the shared research store.

From the Iris repository:

```powershell
npm.cmd run research -- doctor --config config/prompt-observatory.local.json
npm.cmd run research -- enqueue --url https://modelcontextprotocol.io/specification/latest/server/prompts --config config/prompt-observatory.local.json
npm.cmd run research -- once --config config/prompt-observatory.local.json
npm.cmd run research -- daemon --config config/prompt-observatory.local.json
npm.cmd run research -- status
```

`once` processes one due job. `daemon` continues processing and schedules new sweeps
every six hours and method audits every seven days. Its lifetime is the Node process:
it does not install a Windows service, register startup tasks or use Codex reminders.
For a foreground worker, Ctrl+C saves work; restart the same command to resume. A queued job can be cancelled
with `cancel --id <job-id>`. An active worker owns an exclusive lock; stop that process
before using a mutating CLI command from another terminal. Iris can read accepted
guidance while the worker runs.

The approved hidden run has PID 45552. To stop that particular run, verify it is still
the same Node process before using `Stop-Process -Id 45552`; forced stops resume from the
last saved checkpoint. This PID is a session fact and can be reused by Windows later.

The portable default is `qwen3.5:9b`; this is a starting configuration, not a measured
performance promise. No command downloads a model or installs a dependency. Model
requests are sequential, with a 16K context and 4K output budget by default. Researcher
and challenger use distinct prompts, seeds and conversations with the same local model.
They do not require two copies of the weights in VRAM.

## Public source tools

The host provides public GitHub repository search without credentials. Optional GitHub
code search requires an explicitly supplied token. Searches are restricted to public
repositories. General web search uses Brave Search with an explicitly configured token:

```json
{
  "model": { "model": "qwen3-14b-longrun-agent:latest" },
  "sources": {
    "braveToken": "YOUR_BRAVE_SEARCH_TOKEN",
    "githubToken": "YOUR_OPTIONAL_GITHUB_TOKEN",
    "githubSearch": "repositories"
  }
}
```

Keep a configuration containing tokens outside the repository. Pass its path with
`--config`; existing environment credentials and Windows credential stores are never
read automatically. With no Brave token, seed URLs and public GitHub research remain
available. Models can request at most two follow-up URLs/queries per job, at depth at
most two. The host validates and schedules those requests; model output cannot execute
tools or arbitrary code.

Source URLs require HTTPS and an exact host allowlist. Defaults cover GitHub and major
SDK/framework/MCP documentation. Add a new official documentation host through
`sources.allowedHosts` when needed. Configured DNS hosts are trusted to remain public;
this is not a general browser or an unrestricted web crawler. Redirects, credentials in
URLs and literal IP source addresses are blocked. GitHub files carry immutable blob
revisions. Response size, request time and retries are bounded; provider rate limits
delay retries. Coverage of search results and fetched documents is explicitly limited.

## A finding's path

1. Fetch a public source and save its URL, exact text, retrieval time, hash and revision.
2. Split long documents into overlapping 5K-character passages, preserving the entire
   fetched parent snapshot and offsets. Save a checkpoint after each passage.
3. The researcher proposes a precise SDK/version/language/API scope, import/call/field
   selector, limitations, quotations and at least two positive and two negative
   synthetic fixtures. Unsupported or insufficient evidence may produce no proposal.
4. The challenger reads the evidence in a fresh context, tries to disprove the claim,
   and contributes a distinct synthetic positive and near-miss negative case.
5. Host validation binds the review to the proposal hash, checks citation/hash/freshness
   and fixed version scope, parses every fixture, compares exact expected expressions,
   and runs Iris's independent source-grounding reader. Fixture code never executes.
6. A passing finding becomes an **accepted research hint**. Rejected findings retain
   their reasons. New revisions of the same method supersede older accepted guidance.
7. Re-audits re-fetch evidence, challenge and rerun tests. Findings are quarantined
   before auditing; failed audits and expired findings cannot guide discovery.

An accepted hint is a synthetically tested hypothesis. Exact quotations and agreement
between two contexts cannot establish the real SDK's semantics with certainty. Both
roles can share a model's blind spots. The deterministic tests add a different check,
but their synthetic examples do not execute a real provider or prove universal coverage.

## How Iris uses the findings

Desktop scans read current, accepted, hash-bound findings from the shared store. At
most 16 hints / 16K characters enter the AI discovery data bundle. Their language,
package/version/API scope and limitations travel with them. The bundle labels them
untrusted guidance, and changed/expired guidance changes the discovery cache key.

Iris still reviews all listed supported source and unions AI proposals with its code
scanner. Learned guidance does not change the catalogue, assign source-check status,
create prompt text, enable editing or bypass exact-expression/source/edit checks.
Runtime and unsupported forms retain their existing uncertainty notices. The CLI
scanner's behavior is unchanged; core callers can pass canonical `discovery.methodHints`.

Learning means updating reviewed knowledge and synthetic evaluations. This worker does
not fine-tune Qwen weights or autonomously rewrite Iris. New extraction algorithms
outside the supported selector language require an ordinary implementation and review.
Initially supported methods cover direct ES/Python imports, namespaces, simple
constructor receivers and explicit JS option/Python keyword/dictionary fields.
Factories, dynamic reflection, arbitrary wrappers, external runtime prompts and other
unsupported forms remain research gaps. Never missing a prompt is the direction;
complete static coverage of arbitrary programs cannot be guaranteed.

## Shared records and long jobs

Default runtime data is `%APPDATA%\Iris\prompt-observatory`, outside scanned projects:

```text
state.json       atomic checkpoint, queue, findings, recent events and coverage
worker.lock      single-process ownership; dead-worker recovery is serialized
evidence/        content-hashed full snapshots and passage records
reports/         finding JSON, original review, source references and audit history
jobs/            archived terminal jobs after the active ledger grows past 600
```

`report --id <finding-id>` prints the finding plus its passage and full parent evidence.
`export --out <absolute-file>` writes a portable JSON ledger with source snapshots for
other agents. Export into the live store is refused, including aliases through a
junction. Other agents should check the live finding status, expiry, scope, evidence,
validation and audit history before using any conclusion. Old exports are snapshots;
they cannot reflect later quarantine.

Jobs checkpoint after gathering, proposing, each finding and each passage. Restarting
continues from the saved stage. Ctrl+C does not consume a failure attempt. Source/model
errors retry with backoff; context/output overflow records an explicit unreviewed passage
and proceeds to later passages. Partial coverage never becomes a completed-source cache
entry. Unchanged sources are reconsidered after the audit interval or a model-tag change.

Storage fails closed on invalid checkpoints, uncertain lock ownership or full capacity.
The hot ledger permits 2,000 active jobs / 1,000 findings and a 32 MiB checkpoint; full
capacity requires archiving reviewed findings before more work. No records are silently
promoted when storage or validation fails. Keep backups of the runtime data directory.

Tests use synthetic source and mocked providers exclusively. The repository test suite
does not call a live model, search provider or user codebase. No screenshots or browser
control are needed for this worker.

## References

- [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)
- [Ollama chat API](https://docs.ollama.com/api/chat)
- [Ollama Qwen 3.5 model sizes](https://ollama.com/library/qwen3.5)
- [GitHub search API limits](https://docs.github.com/en/rest/search)
- [MCP prompt protocol](https://modelcontextprotocol.io/specification/latest/server/prompts)
