# Stone & burgundy prototype

Chosen by the owner on 2026-10-25. Cream paper, warm stone, ink, and burgundy; readable prompt excerpts on the workflow cards. Real scanned sample data from `design/shared/data.js`. Click a step to read it, switch to all prompts, or try another sample. This is a preview and cannot write to a project.

Logo: a new bookmark / lowercase r mark made with the built-in image generation tool. Prompt: "A distinctive, beautifully proportioned lowercase r monogram as a folded bookmark ribbon, suggesting returning to a saved passage. Flat editorial identity, one deep burgundy color (#702D40), transparent background, clear at 24px. No wordmark, tile, gradients, shadows, AI symbols, or green."

Capture offscreen: `node scripts/run-electron.js design/directions/d6-stone/capture.js`. Screenshots: `design/shots/d6-stone/`.

The owner approved the revised interface and final AI-prompt logo on 2026-10-25 ("Yes, use this design"). The production implementation is in `src/renderer/workspace.css`, the renderer shell and app logic, and `src/renderer/brand/recall.png`. The final emblem combines layered prompt cards, a return arrow, a prompt glyph and an AI chip. See `design/assets/README.md` for the asset and generation prompt. The simpler arrow studies and first two generated marks were rejected.
