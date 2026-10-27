# Iris logo, 2026-10-27

After the rename to Iris the owner asked to "change logo to match as well". Offered four directions with ASCII previews (Iris eye, Iris flower, camera aperture, cards with an iris ring); the owner chose **Iris flower**, then approved the drawing with "Yes, use it".

- Source: `iris-flower.svg` (vector, hand-written, no generated image). The three upright petals are the prompt cards from the Recall logo (denim, coral, and ivory with the burgundy `>_` prompt), with the amber AI chip, two burgundy falls with a coral edge, and a burgundy stem. Same palette as below.
- Render: `node scripts/run-electron.js design/render-logo.js design/assets/iris-flower.svg src/renderer/brand/iris.png 1024` (hidden window, transparent background), then `npm run icon` for `build/icon.png`.
- Previews are in the git-ignored `design/shots/logo/`. Drafts dropped on the way: a sword-shaped leaf on the stem (it read as a blade).

# Recall branding, 2026-10-25 (replaced on 2026-10-27, see below)

The owner chose Stone & burgundy, asked for more colour and a richer arrow emblem, then asked to make AI / LLM prompts explicit. They approved the final logo and interface with "Yes, use this design".

Final generated asset: `recall-ai-prompts.png`. It was the production logo (`src/renderer/brand/recall.png`) until the rename; `npm run icon` prepares `build/icon.png` for packaging. Generation used the built-in image generation tool with a transparent background. Earlier marks and the three flat arrow studies are retained as design history.

## Final prompt

Edit target: `recall-layered-arrow.png` (the preceding generated emblem).

> Edit this Recall emblem to clearly communicate AI / LLM prompts. Preserve the three layered blue, coral and ivory cards, the burgundy returning arrow with coral edge, overall silhouette, angle, crafted depth and transparent background. Replace the plain amber index tab at the upper right with a slightly larger amber AI processor chip integrated at that same position: rounded square, a few short neat connector pins, exact burgundy text "AI" centered and very legible. On the ivory front card, replace the top long horizontal text bar with a burgundy prompt / code glyph: a confident >_ symbol at the left, followed by a short horizontal bar, keeping the two lower text bars. Make these additions feel part of one professionally designed icon, not stickers placed on top. This is for a tool that finds and edits prompts sent to large language models. No other text, no sparkles, no robot face, no background. Keep the palette and other elements unchanged.

The preceding generation requested three layered prompt cards (denim, coral and ivory), short burgundy prompt lines, an amber tab and a sweeping burgundy return arrow with coral edge, composed as one emblem. Palette: burgundy `#702D40`, coral `#D87961`, denim `#6786A0`, ivory `#FFF4E4`, amber `#C9934B`.
