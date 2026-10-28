# Model input discovery and downstream tracing

The owner reported that Iris missed image prompts held in ComfyUI `CLIPTextEncode`
objects, and clarified that all text going into any AI model counts, however short.
They also want to understand how functions build prompts and how outputs feed later models.

Iris 0.5.0 adds schema-based ComfyUI input entries, rather than judging whether prose
sounds like a prompt. CLIP, SDXL, SDXL Refiner and Flux text fields are supported in
JS/TS and Python. No minimum text length applies; unrelated text/filenames are excluded.

The JS/TS model-input pass follows existing exact bindings/helper evaluation and expands
conditional prompt variants separately. It binds known callers, correlates repeated immutable
guards, preserves runtime placeholders and exact editable source references, and excludes
constant dead branches. Identical literal branch outcomes are read-only, avoiding an edit
that silently changes only half of a supposedly common value. More than 16 variants produces
explicit runtime values and an incomplete-scan issue.

Image titles are short source-derived descriptions such as “Generate image: close-up of a
paper kite” and “Avoid in image: blur”. These are deterministic labels, not a new cloud
AI summarization service. The prompt remains exact and is edited only at its original source.

Explicit graph references are followed from each encoder through conditioning/sampling,
decoding and output stages, including symbolic keys built from immutable template values.
Positive/negative purpose comes from actual input-port links. Duplicate ids, unresolved
keys and separate graph objects cannot establish links. Unknown JS/TS node schemas with
text/prompt fields produce review issues. Python currently gets direct node text recovery;
conditional enumeration and graph/dataflow tracing are JS/TS features.

The JS/TS dataflow pass separately follows model results through immutable aliases,
properties, templates and supported simple project helpers into later prompt inputs.
It respects variants, marks conditional use as possible, stops on unknown transformations,
and keeps expanded HTTP wrapper bodies separate. It never substitutes call order for
output-to-input evidence. ComfyUI construction order is excluded from ordinary call flows.

The UI shows variant conditions, connected AI inputs/outputs, and “What this prompt affects”
image paths. The overview has a separate “Where AI results go next” section; image variants
have useful titles. Source text, shared-edit warnings, review, hash checks, save and undo remain.

Schemas checked against primary source:
- https://github.com/Comfy-Org/ComfyUI/blob/master/nodes.py
- https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_clip_sdxl.py
- https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_flux.py

Validation: `npm test` passed 1,086 tests, with four skipped and zero failures;
265/265 corpus cases passed. The offscreen UI suite passed 33/33 checks, including
a scanner-produced synthetic image workflow with variants, negative prompts, AI result
dependencies, downstream impact, source drilldown and width checks. `git diff --check` passed.

Built `dist/Iris Setup 0.5.0.exe` successfully using the installed Electron distribution.
After the owner closed Iris and explicitly approved installation, the silent NSIS installer
completed with exit code 0. **Iris 0.5.0 is installed** in
`%LOCALAPPDATA%/Programs/iris`. The installed package version and SHA-256 hashes of all 11
new/updated scanner and interface files match the tested source. No app window was opened.
Only synthetic fixtures are used. No user project is scanned or used as test data.
No screenshots, user screen/browser access, real model calls, commits or pushes occur.
