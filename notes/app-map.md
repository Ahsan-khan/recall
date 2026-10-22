# Map view notes (app-map)

> Superseded on 2026-10-21: map.js and map.css were replaced by the workflow map. See notes/ui-map.md. Kept as history.

Task: app-map (2026-10-16). Owner of `src/renderer/map.js`, `src/renderer/map.css` and this file. SPEC section 8.

## What it is

```js
window.MapView.render(container, inventory, { selectedId, onSelect })   // draw or update
window.MapView.destroy()                                                 // remove, with its observers and listeners
window.MapView.statusOf(call)        // the dot status; app.js uses the same rule (see "Status")
window.MapView.internals             // pure helpers, for the unit tests only
```

- One white box per folder: the first two levels of the file's directory (`web/src/lib/chat.ts` goes in `web/src` as `lib/chat.ts`). Files at the root go in **Top level**; an issue without a file is listed as **Whole project**.
- A file is listed when it has a call or an issue. A file with only issues shows "No prompt read" next to its mark, so nothing the scanner recognised disappears.
- One dot per call site, in file order (line, column, end line, id). Folders and files are in a natural, case-insensitive order that never depends on the locale.
- A file with more than 12 calls shows the first 12 and "+N". "+N" opens the file and becomes "Less". When the selected call sits behind "+N", its file opens by itself.
- A legend on top, small issue marks on files, thin lines between prompts that share text.
- `map.js` is a classic script (no modules, no Node in the page). Under Node it exports through `module.exports`, for the tests. Styles are only set through the CSSOM, so it works under a CSP without `'unsafe-inline'` (tested with a stricter CSP than the app's).

## Status (decided with app.js)

| Dot | When |
|---|---|
| amber `#f59e0b` | the readers disagree (`mismatch`), whatever the prompt holds |
| green `#10a874` | verified, and the prompt is complete |
| grey `#8fa69a` | verified, and part or all of the prompt is built at runtime |
| hollow ring (`#718d7d`) | anything not checked yet |
| hollow green ring, breathing | Claude is checking it (`pending`) |
| hollow amber ring | the check failed (`error`) |

- A filled dot always means "checked". What a dot can't show (the runtime part of a hollow or amber dot) is in its tooltip and its screen-reader label.
- **app.js uses the same rule.** For a while the two files went in opposite directions: app.js first put "built at runtime" before the check, I switched to match, and app.js switched to my first rule at the same time. Both now say "verified first", and app.js says so in its comment. A unit test compares `MapView.statusOf` with app.js's `statusOf` for every combination, so drift fails the tests.
- The ring variants (green, amber) match the List view's `dot-pending` and `dot-error`.

## Lines between prompts that share text

- The groups come from `sharedBy` on text segments, keyed by the literal's source (file + byte range). Ids that aren't on the map, a call's own id, and non-text segments are ignored.
- **Deviation:** each shared literal is drawn as a tree (the shortest lines that connect all its prompts: n − 1 lines), not a line between every pair. A literal shared by 12 prompts would otherwise draw 66 lines. Hovering or focusing a dot lights every line of its groups and rings all its partners. The tooltip says "Shares text with N other prompts" from the full `sharedBy` sets.
- Lines are gentle arcs: mostly horizontal ones bow up, mostly vertical ones bow right (away from the file names), so a line never runs through the dots between its ends.
- A line to a dot folded behind "+N" ends at the "+N".
- Quiet at rest (32% opacity), strong for the dot under the pointer or the keyboard (100%, others dim to 12%), marked for the selected prompt.
- They are drawn over the white boxes but under the text, dots and marks. This needs the boxes **not** to create stacking contexts: no z-index, transform, opacity, filter or `container-type` on `.mapv-folder`.

## Tooltips and the keyboard

- One real tooltip element (`role="tooltip"`), shown on hover (after 60 ms; it switches at once from dot to dot) and on keyboard focus (`:focus-visible` only, with the hint "Arrow keys move between prompts"). The anchor gets `aria-describedby` while it shows. Escape dismisses it. A click on an issue mark pins its tooltip until clicked again (for touch).
- The tooltip has `pointer-events: none`, so it never blocks the dots under it. The trade-off is WCAG 1.4.13's "hoverable" point: the pointer can't rest on the tooltip itself. The same text is in the dot's label and description for keyboard and screen-reader users.
- Roving tabindex: the map is one tab stop (the selected dot, else the last one used, else the first). Arrows move along and between lines (Up/Down stay in the box, then go to the next box), Home/End within the file, Ctrl+Home/End across the map, PageUp/PageDown between boxes. Enter and Space are the buttons' own.

## Selection belongs to the app

- **Deviation from my first version:** a click (or Enter) only calls `onSelect(id, call)`. The ring moves when `render()` is called again with that `selectedId`. app.js can refuse a change ("Save your changes first?" → "Keep editing"), and an optimistic ring would then mark a prompt that isn't open.
- `render()` with the same content (same structure key) only moves the ring and takes the app's new call objects. Different content rebuilds the DOM, but keeps the scroll position, the focus, the opened files and a hover tooltip.
- At 300 calls: a fresh map about 6 ms, an unchanged re-render about 1 ms, a status change about 6 ms (offscreen Electron on this PC).

## Look and layout

- No canvas of its own. The map expects the app's deep-green stage behind it; `--mapv-canvas` on `.mapv` can give it one. The legend is a dark pill, so it also reads on a light background.
- The root fills its host (`flex: 1; width: 100%; height: 100%`). app.js's `.map-host` is a flex row, where a plain block would shrink to its content. The host needs a definite height for the map to scroll inside itself.
- The boxes are packed like a masonry: a CSS grid of 2 px rows, each box spanning its own height (measured in JS). Without the script, or while hidden, it is a plain grid. A ResizeObserver repacks and redraws when the panel docks or fonts load.
- Below 520 px of width, each file's name sits above its dots.
- `.mapv-inner` has `overflow: clip`, and the SVG is sized by CSS, so lines and the tooltip can never widen the scroll area. Before this fix, docking the panel briefly showed a horizontal scrollbar and logged "ResizeObserver loop completed with undelivered notifications".
- File names wrap after `/`, `_`, `-` and inside camelCase words, at most two lines, with the full path in `title`.
- **The legend is a key without numbers.** The top bar already shows counts, and its facets ("3 built partly at runtime" also counts hollow dots) would read as contradicting per-colour counts. The grey entry says "Verified, built partly at runtime", which is exactly what grey means.

## Deviations, and why

1. **Extra exports** `statusOf` and `internals` beyond SPEC's `{ render, destroy }`: one shared status rule for both views, and pure functions the unit tests can reach.
2. **One tree of lines per shared literal**, not every pair: readable at 300 calls (above).
3. **Selection is controlled by the app**, not set by the map on click (above).
4. **Colours:** the task gave grey `#8fa69a`; app.js's List view uses `#9aaba2` for the same dot. My hollow ring is `#718d7d` (about 3.6:1 on white, above the 3:1 WCAG asks for graphics); app.js's is `#8aa194` (about 2.8:1). Both are close, but the two views should share one value; the integrator should pick.
5. **Tests outside `test/unit/`:** I own only `map.js`, `map.css` and this file, so the tests are in my scratchpad (below). Copying them in is a one-step job.

## Tests (all passing)

They lived in a session scratchpad folder (`scratchpad/map/`), which is not kept.

- `map.test.js`: 28 unit tests (`node --test`) of every pure rule: paths and folders, ordering, every status combination, the agreement with app.js's `statusOf`, the model (malformed input never drops a call; files with only issues), shared groups, the structure key, "+N", tooltip text, issue wording and severity, the legend, the minimum spanning tree (checked against brute force), arcs, and arrow-key geometry. Copy it to `test/unit/map.test.js` and it runs unchanged in `npm test`: it finds `../../src/renderer/map.js` and `app.js` by itself (or `MAP_JS` / `APP_JS`).
- `run.js` + `harness.js` + `fixtures.js`: 40 DOM checks and 21 keyboard checks in real Chromium (offscreen Electron, real key and mouse events, focus emulated through the DevTools protocol so no window is ever focused or shown). They check the boxes, dots, colours, tooltips, lines and their end points, issue marks, the legend, the ring, the refused selection, "+N", the packing (no overlaps), narrow widths, re-render state, destroy, the empty states, malformed input, the observer-loop fix, CSP and timing.
  `node scripts/run-electron.js <scratchpad>/map/run.js test` (or `shots`).
- `app-capture.js`: 15 checks of the map inside the real app (index.html, styles.css, app.js and the app-ui member's fake bridge, `fixtures/ui-harness.js`, used read-only): it fills `.map-host`, a click opens the real prompt panel, the ring follows the app's selection, keyboard and Enter work, no page errors.
- Fixtures: the app-ui member's `fixtures/sample-inventory.js` (16 calls) for the small map, plus a deterministic 300-call inventory in 46 files and 15 folder boxes (a 40-call file, a 13-call file, six shared literals, 14 issues, CJK and emoji names), one call, issues only, and malformed input.

## Previews

These are in `scratchpad\rc-shots\map-view\`. Other members clear `rc-shots\` itself, so this subfolder is mine.

- `map-sample-*`: 1280 wide, hover on a shared prompt, an issue tooltip, keyboard focus, a docked panel, and 480 wide.
- `map-large-*`: 300 calls at 1280 and at 2560 wide, opened and hovered, with a panel.
- `map-one`, `map-issues-only`, `map-empty`, `map-not-scanned`.
- `app-map*`: inside the real app.
