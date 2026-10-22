# The owner's taste and expectations

Design research for Recall, written on 2026-10-21, after the owner turned down the built v0.1 screens. That was the third Recall UI they rejected. This file collects what the owner has said, chosen and kept, in Recaller (from 2026-09-23) and in Recall (from 2026-10-15), so the next designs start from their taste and not from guesses. It is for the people designing the next UI, and for the owner to correct.

Recaller is the owner's other app; this product was called Recaller Code at the time. References like `ai_memory/09` point to Recaller's own notes, which are not part of this repository.

**How to read it**

- Quotes are word for word, with typos kept; many were dictated. `[…]` marks a cut. Text in square brackets is mine.
- Times are the owner's local time (Eastern: on 2026-10-17 they wrote "wednesday 1 am EDT"). Recaller's first session ran from 2026-09-23 past midnight, so its quotes are dated "2026-09-23/24".
- Each point says how strong its evidence is:
  - **Said**: the owner's own words.
  - **Chose**: an option the owner picked from choices we offered.
  - **Kept**: built and used with no complaint. This is weaker: silence isn't praise.
  - **Inferred**: my reading of the evidence. Check it with the owner before relying on it.

## 1. The short version

- **They want to see their prompts.** "visual", "visually" or "vissually" is in four of their Recall messages (2026-10-15 and 2026-10-16), and the latest rejection says "i am not able to understand or see it" (2026-10-21).
- **Simple and friendly beats complete:** "a simple ticketing desktop app" (2026-09-23), "more usuer friendly and simple" (2026-10-16), "na no extras" (2026-09-30).
- **Recaller's look is home:** deep green, calm, slim, clearly separate regions, one obvious main action. They want the new app "kind of like how we have it now" (2026-10-15).
- **Colour is muted and "adult":** no brown, violet or pink, no heavy dark bands, nothing bright.
- **Fast and direct:** a click does it, right-click edits, saving ends the edit, things happen by themselves, and Undo replaces "are you sure?".
- **Accuracy is the promise:** show exactly what the code sends, change only the real file, and write nothing else.
- **They decide by seeing:** options side by side, "I will A B test on me", and a few multiple-choice questions.

## 2. Three Recall UIs, three rejections

| # | Rejected on | What they were shown | Their words |
|---|---|---|---|
| 1 | 2026-10-16 16:35 | The first mockup, four screens: a board with stage sections, a flow diagram, an editor and a test page. | "i want it to be more usuer friendly and simple, remember the goal is to create a app that can manage your prompts in your code and products seemlessly and easily and organized it and visually see." |
| 2 | 2026-10-16 20:25 | A simpler second mockup: an "Open a project folder" start screen with live progress, then a board whose columns were workflows. Each prompt appeared once, in run order, with a Cooking/Cooked/Served label, and opened over the board to edit, try and "Send for review". | "okay so the ui you gave me makes no sense. i think for this lets make a new different ux and ui specifcally built for tracking and vissually seeing and also editing prompts. when making changes to the prompt it should edit the actual file not have it generate a new file. like no output should be generated […]" |
| 3 | 2026-10-21 16:15 | The installed app, v0.1. A List view: prompts grouped by folder, the selected prompt as editable pieces, its code below. A Map view: one box per folder, one dot per prompt. | "the ui sucks i am not able to understand or see it. UX UI is critical. also make multiple dummy/mock repos with programs that use prompt so we can test it. jennie doesnt have it properpy." / "do e verything right we are senior enginerss and designers" |

On 2026-10-15 the owner had **chosen** "Board, like now (Recommended)" and "Workflows (Recommended)" for the columns. Seeing that board on 2026-10-16, they rejected it. A choice made from a written description is not a verdict on the screen; show the screen.

### What we know about round 3

- **Their screen.** The app ran on this PC: one 5120×1440 screen at 125% scaling, which gives 4096×1152 CSS pixels (4096×1104 above the taskbar). Recall opens at 1280×820 unless a size was saved (`src/main/main.js`).
- **The look was already Recaller's.** v0.1 used Recaller's Deep colours and fonts (SPEC section 8). The owner's words are about understanding and seeing, not about colour or type.
- **Without an Anthropic key,** every prompt says "Not checked yet" and gets a hollow ring (SPEC section 6). On the Map, that is rings with no words. Whether the owner had added a key isn't known.
- **What jennie looks like in the app.** A scan of jennie saved during the build (2026-10-21 03:34, near the end of the scanner fixes; the installed app may differ slightly) lists 68 prompts:
  - 47 come from jennie's `test/` folder, named like "Openai stream test (27)" (36 of them) and "Transcription test (9)" (10 of them);
  - 6 come from `scripts/` and are named "Main" to "Main (6)";
  - only 15 come from the product itself (`src/` and `voice/`), and 10 of those have no readable text, because jennie builds them while it runs;
  - all the readable prompt text together is 3,177 characters.

### Inferred

- **"understand":** the screens led with engineering structure, before any prompt a person would recognise: folder paths, `file:line`, slot names such as `messages[0].content`, wrapper chains, four check states, and two views.
- **"see":** most text on screen (the list, labels, chips and file paths) was 11.5 to 13.5px. The prompt itself was 14.5px, but split into pieces and chips. The Map showed dots instead of words.
- **jennie made both worse:** most rows were tests or empty prompts. We read "jennie doesnt have it properpy" as "jennie isn't a good project to judge the app on". That is why realistic sample repos are being made.
- **The common thread in all three rounds:** each one led with a structure (stage sections, workflow columns, folders and files) instead of the prompts themselves, in plain words.

## 3. What they praised and chose

| When | Kind | Their words | What it tells us |
|---|---|---|---|
| 2026-09-23 | Said | "i was the user to open the app and then see a project as a column in a sexy ui, and then the list on notes/promots as rows below it but not like excel but sexy" | Good-looking and visual from the very first brief. A plain grid or table is the wrong feel. |
| 2026-09-23/24 | Said | "i liked the previous deep green you had before this" | The Deep theme is theirs. (Nothing had changed: they had seen Soft-theme test windows.) |
| 2026-09-24 | Said | "[…] All the colors are girly, but the background color is nice." | Keep the dark green canvas. The bright accent was the problem. |
| 2026-10-15 00:43 | Said | "i want it to be a proper app that manages all your prompts in your infrastructure in a nice UX and visual way, kind of like how we have it now" | Recaller's look and feel is the reference for the new app. |
| 2026-10-15 01:06 | Said | "i liked the questions you asked me before the norton interrupct" | A few multiple-choice questions work well for big decisions. |
| 2026-10-15 01:25 | Chose | "Kitchen names + hint (Recommended)", over plain names or no stages | Character is welcome when a plain hint comes with it. (Stages are not in v0.1.) |
| 2026-10-15 01:29 | Chose | "Edit them where they are", over our recommended "Find, then move to files" | They overrule a recommendation that would change how their code is written. |
| 2026-10-16 20:35 | Chose | "lets do both 1 and 3 (and I will A B test on me)." Option 1 was "Prompt list + editor" and option 3 "Map of your code". Not chosen: "Code explorer" (like VS Code) and "Table". | A simple list plus a visual picture, compared by themselves. Passing on the table fits "not like excel". |
| 2026-10-16 20:35 | Chose | "Two readers must agree (Recommended)", over the screenshot OCR they had asked for ten minutes earlier | They take the better option when the trade-off is put plainly. |
| 2026-10-16 20:35 | Chose | "Mark now, capture later (Recommended)" | An honest "this part can't be read yet" is fine. Guessing is not. |
| since 2026-09-24 (1.6) | Kept | (no quote) Instrument Sans for column titles, picked after nine fonts were compared on real headers | No complaint since, but `ai_memory/01` says title-font taste "isn't settled yet". |
| since 2026-09-24 (1.13) | Kept | (no quote) Ocean blue for Cooked, as a light section | No complaint, never confirmed. |
| 2026-09-26 (1.16) | Said | "yes i meant the whole space not the arror i mean the board frame" | They wanted a slim, crisp frame that organises the whole space. It was built and kept. |

## 4. What they rejected or complained about

### In Recaller

| When | Their words | What changed, and the lesson |
|---|---|---|
| 2026-09-23/24 | "the columns seem too big and take too must real estate need to some how slim it dow" | Columns went from 340px to 268px. No wasted space. |
| 2026-09-23/24 | "it transcribed correctly but it didn't show up till i clicked saved and then it saved" | Text now streams in while they speak. They need to see results as they happen. |
| 2026-09-23/24 | "the font for the column headings is not clear to me" and "i still dont like the column name font, its not clear and sharp cool and modern enough" | Bigger, bolder headings, darker labels, no text shadow, and a title-font picker. |
| 2026-09-23/24 | "The new prompt button needs to be more. Easier to access […] Slightly more visible. It should not be next to the header name" | The main way in must be visible and easy to reach. |
| 2026-09-23/24 | "Column header is too long, and for longer column header names, it's getting blocked by the options." and "Fix the copy all button that copy all text is overlapping the button." | Nothing may overlap, or hide behind a button. |
| 2026-09-24 | "Remove the counter next to used. / Remove the copy all button. From used. […] Remove the project plus button in the very top bar of the application." | Less chrome: drop what isn't needed. |
| 2026-09-24 | "The combined color. The combined column section color is too weird. Make it more modern and adult, not this much brightness. Come on. All the colors are girly, but the background color is nice." | Violet out; muted and "adult" in. |
| 2026-09-24 | "The final. Section in the column has to be. Limited in the size. […] It's too big if everything is combined" | Long text starts at a fixed size and opens on demand. |
| 2026-09-24 | "When I have too many columns, it seems cluttered. Is there any way to Make it visually seem less cluttered and nice and open feeling without taking up more space." | Repeated parts became plain and uniform; colour stays where it means something. |
| 2026-09-24 | "You can highlight the served section less because. It will always be served" | Emphasis goes to what still needs attention. |
| 2026-09-24 | "I don't want edit anymore because I can. Right click to edit. And basically highlight the move to cooked option, because that's what I'm clicking 90% of the time." | One filled button for the most frequent action; right-click edits. |
| 2026-09-24 | "Change cooked colors to something nicer. Current one is too ugly." | The slate band went. |
| 2026-09-24 | "The cooked color is still too ugly. It looks like shit. It literally looks like shit. Why did you pick brown?" | No brown, and no colour picked for a metaphor ("cooked = brown"). |
| 2026-09-26 | "The right arrow. For scrolling to the right. Should not always be present. It's kind of annoying." | Helpers appear only when needed. |
| 2026-10-01 | "does it auto backup? I dont want to keep clicking it, like i want it to be auto synced" | What can happen by itself should. |

### In Recall

| When | Their words | The lesson |
|---|---|---|
| 2026-10-15 01:19 | "what?" This was their whole answer to "Which one should the first release do really well?", whose options were "Coding-agent files", "Team prompt library", "Prompts apps fetch live" and "A thin slice of all three". | Jargon loses them. If a label could earn a "what?", rewrite it. |
| 2026-10-15 01:25 | "no i want to build promtps and manage my prompts in my code that use llm at a step in the workflow, i want to very visually manage the prompts my products code/infrastructure is using and then also build prompts like how recaller does" | They turned down our recommendation and restated the goal: their products' prompts, seen visually. |
| 2026-10-16 16:35, 2026-10-16 20:25, 2026-10-21 16:15 | The three rejections in section 2. | |

## 5. Theme and colour

### Recaller's looks

Recaller has two themes, set as a class on `<body>`: **Deep** (`theme-deep`), the default since 1.2, and **Soft**, the light base values in `:root`.

| Part | Deep (default) | Soft |
|---|---|---|
| Top bar | #082a1f, light text #ecfdf5 | #fbfdfc, dark ink |
| Canvas | 165° gradient #145640 → #0e3a2b → #06231a; white dots at 3.5%; faint monstera leaves in #6ee7b7 at 5 to 7% | #e4efe8 → #dce9e1 → #cddfd4; dark dots at 7% |
| Board frame (1.16) | 1px gradient edge: bright mint at the top-left, settling to an even emerald at 32 to 40%; a faint glow; inset 12px | an emerald edge at the top-left fading to a faint ink line |
| Column body | #eef2f0, with a strong drop shadow | #f6f8f7 |
| Column header | a solid gradient of the project colour, white title | a 15% tint of the project colour, a 3px colour line, dark title |
| Cards | white, no border, soft shadow | white, #dfe9e3 border |
| Main accent | emerald #10a874 | emerald #0e9f6e (deep #057a55) |
| Toasts | light mint #f0fdf6, dark text | dark #0c2a1d, light text |
| Ink (both) | #0c2a1d, #3c5a4b, and muted #718d7d | the same |

Other colour sets:

- **Stages.** Cooked is a light section in a picked palette: Ocean (the default: accent #3a6fb5, label #1d4f8c, block #e9f1fb), Teal, Midnight or Graphite. Served is light sage (#e4eee8, label #0b5a3f).
- **18 project colours,** all mid-to-dark so white header text reads: emerald #0e9f6e, sky #0284c7, sun #d97706, orchid #9333ea, lime #65a30d, blossom #db2777, teal #0d9488 and bark #78716c, then indigo, ember, lagoon, ruby, forest, fuchsia, slate, mustard, navy and wine.
- **Highlights:** amber #f59e0b "Check again", rose #f43f5e "Important", sky #0ea5e9 "Idea", lime #65a30d "Ready".
- **Danger** #dc4f3a, for deleting and errors only; **recording** #e5484d.

### Which theme they use

- **Deep, per the record.** They asked for it ("make it more deeper color", 2026-09-23/24) and defended it ("i liked the previous deep green you had before this"). On 2026-10-06, `ai_memory/09` notes that Deep is "what the owner uses".
- **Not checked on this PC.** Recaller's settings are in `%APPDATA%\Recaller`, which this research doesn't open. Ask.
- Recall v0.1 used Deep's colours (SPEC section 8).

### Colour requests over time

| When | Version | Their words | What changed |
|---|---|---|---|
| 2026-09-23 | 1.0 | "color scheme, nature, light green, monstera" | A light monstera theme, Fraunces serif titles, 340px columns. |
| 2026-09-23/24 | 1.1 | "i want a bit more modern green its. the colors need to be such that there i can see differences in the sectors and columns" | An emerald redesign, with a different colour for each column. |
| 2026-09-23/24 | 1.2 | "make it more deeper color" | Deep became the default. |
| 2026-09-23/24 | 1.3 | "i liked the previous deep green you had before this" | Deep kept. |
| 2026-09-23/24 | 1.4 | "We need different, slightly different contrast or colors for used and augmented and the current or the new ones." | Indigo and deep-green stages. |
| 2026-09-24 | 1.6 | "Still need. Slightly more visual difference between. The new prompts, the used and the augmented ones in column sections" and "Add more color options to the columns" | An indigo band with a lavender note; 18 column colours. |
| 2026-09-24 | 1.7 | "[…] too weird. Make it more modern and adult, not this much brightness. Come on. All the colors are girly, but the background color is nice." | Violet became a muted slate-navy. |
| 2026-09-24 | 1.9 | "[…] it seems cluttered. […] less cluttered and nice and open feeling without taking up more space." | One neutral surface for every column; colour only in headers and thin bars. |
| 2026-09-24 | 1.10 | "You can highlight the served section less […] Less deeper color or lighter color." | Served went from a deep green block to light sage. |
| 2026-09-24 | 1.12 | "Change cooked colors to something nicer. Current one is too ugly." | Slate became caramel (a brown), with a picker. |
| 2026-09-24 | 1.13 | "The cooked color is still too ugly. It looks like shit. […] Why did you pick brown?" | Cooked became a light section in Ocean blue; the browns left the picker. |
| 2026-09-26 | 1.16 | "[…] It kind of needs a border to organize everything. So make it a very sleek, very... Very modern, very, very. Aesthetic border." then "yes i meant the whole space not the arror i mean the board frame" | The board became a framed panel with a slim emerald edge. |

### What follows from it

- **Dark green outside, light inside.** The dark canvas holds light panels, and text sits on light surfaces in dark ink. (Kept since 1.2.)
- **Muted and "adult".** Low saturation for every accent. The only strong colours are the project colours they picked. (Said, 1.7.)
- **Never brown, violet or pink** as a UI accent, and **no heavy dark bands**: all three rejected Cooked looks had one. (Said, 1.7 to 1.13.)
- **Different areas must look different,** through surface and edge rather than loud colour. (Said, 1.1, 1.4 and 1.6.)
- **Emphasis follows attention:** what needs action is strongest, and what is done is quiet. (Said, 1.10.)
- **Edges slim and crisp, but visible.** On their 100%-scale screen, hairlines under about 15% opacity vanished; the frame needed 30 to 40% to read. (Kept, 1.16.)
- **No colour by metaphor.** Judge colours on the real screen, as a set. (Said, 1.13.)
- **After two rejections, stop guessing.** Render the options side by side and add a picker. (Recaller lesson 40, `ai_memory/07`.)

## 6. Typography and density

### Type

- **Recaller's fonts,** all bundled:
  - Geist for all UI text;
  - Instrument Sans for column titles (16px, weight 650, no extra letter-spacing; since 1.6);
  - Geist Mono only for small figures (times, counts, key caps).
  - Body text is 14px and card text 13px. Stage labels are 11.5px bold capitals in dark ink. Muted meta text is 10.5 to 12px in #718d7d.
- **How it got there:**
  - Fraunces, a soft serif (1.0 to 1.2), then "make the font more modern and sharp" brought Geist.
  - "the font for the column headings is not clear to me" made headings bigger and bolder, with neutral spacing and darker labels.
  - "i still dont like the column name font, its not clear and sharp cool and modern enough": ten fonts were compared, Sora was picked, a picker was added and the text shadow removed.
  - "Try new sharper cleaner font for new column header name.": nine more were compared on real headers, and Instrument Sans won.
- **Rejected along the way:** a soft serif, tight negative letter-spacing, small grey section labels, and a shadow behind white titles. Each read as "not clear".
- **Recall v0.1** used the same fonts. The prompt's title was 20px and its text 14.5px, but the list, labels, chips and file paths were 11.5 to 13.5px, with file paths, `file:line`, slot names and code in Geist Mono throughout.

### Density

- **They want no wasted space,** not small text: "the columns seem too big and take too must real estate" (2026-09-23/24), a reset button "like in a slim way" (2026-09-24), and long text "Initially fixed in size" (2026-09-24).
- **And calm at the same time:** "less cluttered and nice and open feeling without taking up more space" (2026-09-24).
- Recaller offers Compact (236px), Slim (268px, the default) and Roomy (330px) columns. Nothing records them changing it.
- **Inferred for Recall:** a prompt is a long paragraph read on a wide screen, not a 13px card. Keep the chrome dense, and give the prompt text room and a real reading size.

### Their screens

- **This PC (2026-10-21):** one 5120×1440 screen at 125%, so 4096×1104 CSS pixels above the taskbar. Very wide and not very tall: height is the scarce direction, width is plentiful.
- **The PC that `ai_memory` describes (to 2026-10-06):** 5120×1392 at 100%, probably the same kind of 32:9 screen (1392 is 1440 minus a taskbar). Recaller's look was tuned there.
- **MacBook Pro:** a Retina screen at 2× (1512×982 points), where thin edges read stronger.
- **Recall opens at 1280×820** unless a size was saved: less than a third of this screen's width.

## 7. Wording

- **How they write:** lowercase, quick, with typos, often dictated ("is there ano other thing", "whats haopening"). Read for intent, say back what you understood, and let them correct it.
- **Their words for this product** (2026-10-15 to 2026-10-21): "prompts", "my code", "products", "infrastructure", "workflow", "a step in the workflow", "scan the entire codebase", "a button", "the actual file", "the real prompt", "edit", "tracking", "visually seeing", "organized", "simple", "user friendly". Use them on screen.
- **They name things themselves:** "recaller"; Recaller's stages were renamed three times (Used and Augmented, then Final and Combined, then Served and Cooked, plus Cooking); and they chose "Kitchen names + hint" for the first Recall plan (2026-10-15). Treat names as theirs, and pair any character with a plain hint.
- **Jargon loses them:** "what?" (2026-10-15; see section 4).
- **Keep off the main surface (Inferred from v0.1 and the jennie scan):** slot names (`messages[0].content`, `system`), "reader", "wrapper", "unresolved", "dynamic", "call site", "inventory", machine-made names like "Main (4)" or "Openai stream test (27)", and a bare `file:line` used as a label. Keep these one click away for when they're needed.
- **Recaller's house style, kept without complaint:** short, plain sentences; toasts like "Note deleted · Undo"; "needs a look" instead of "error"; one-line empty states ("Nothing cooking yet. Click New prompt or Dictate."); a help page closed with "Got it".

## 8. Interaction expectations

### Speed

- "i want it to be robust and fast" and "the user can click copy fast" (2026-09-23).
- "do it fast" (2026-10-15 01:44), "speed it up" (2026-10-01) and "why is it taking so long i dont get it" (2026-09-30).
- The most frequent action gets one click: moving a prompt on was "90% of the time" (2026-09-24), so it became the one filled button.

### Simplicity

- "create a simple ticketing desktop app" and "organize per project, on same page" (2026-09-23): one page, not many.
- "Make the UI, the user interface better, more friendlier. More modern. And easier to use. Just overall good." (2026-09-24)
- Saving ends the edit: "when I press save, It should close the text field. And open up the buttons again." (2026-09-24)
- What can run by itself should: "I dont want to keep clicking it" (2026-10-01).
- Nothing they didn't ask for: "na no extras" (2026-09-30).
- In Recaller, deleting a note or a project never asks "are you sure?". It happens at once, with Undo, and the owner kept it that way. (Kept.)

### Mouse and keyboard

- **Mouse first.** A click does the main thing, and right-click edits: "By right-clicking on a prompt or cooked note or a served note, I should be able to edit it." (2026-09-24). Hover shows the few actions; dragging moves things.
- **Ctrl+click like File Explorer.** Their only keyboard requests were "option to hold control on keyboard and click multiple notes/promtps" and "when i hold ctrl down and click multiple notes it doesn't copy them together" (2026-09-23/24).
- **Recaller's keys,** offered and kept: Ctrl+K search, Ctrl+N new, Ctrl+M dictate, Ctrl+Enter save, Esc close, Enter copy, ↑ and ↓ to move, F1 or ? for help, and Ctrl+Alt+R to show or hide it from anywhere.
- **They live in VS Code,** so no shortcut may clash with it. Recaller avoided Ctrl+Shift+Space for that reason (`ai_memory/11`, decision 18).
- **They dictate about half of what they write in Recaller:** "Half the time I'm going to be triggering with a mic." (2026-09-24)

### Feedback and progress

- Results should show as they happen: "it didn't show up till i clicked saved" (2026-09-23/24).
- During long work they ask again and again: "whats happening now" and "keep showing me progress" (2026-09-29), "keep updating me" (2026-09-30), "whats haopening" (2026-10-16), "whats happening now" (2026-10-17). Anything that makes them wait should say what it is doing.
- Recaller's feedback is quick and brief: most animations take 0.2 to 0.4s, and toasts offer Undo.

### How they decide

- **By seeing:** "and I will A B test on me" (2026-10-16). Side-by-side sheets settled the title font (1.6), the Cooked colour (1.12 and 1.13) and the frame edge (1.16).
- **A few multiple-choice questions** for a big new direction (2026-09-29 and 2026-10-15).
- **They overrule recommendations** that go against their idea (2026-10-15), and they correct misreadings without fuss.
- **Their bar:** "UX UI is critical" and "do e verything right we are senior enginerss and designers" (2026-10-21).

## 9. Questions to ask the owner

1. Which Recaller theme do you use on this PC: Deep or Soft?
2. When you couldn't "see it": was the text too small or too faint, or was it hard to tell what you were looking at?
3. Was the window maximised on the wide screen, or at the size it opened at?
4. Which folder did you open: jennie, or another one?
5. What should the main picture show: the steps each feature runs in order, your files, or a readable library of prompts?
6. Should Recall use the kitchen words at all, or plain words only?
7. Would you like to dictate prompt edits, as you do in Recaller?

## 10. Design for this owner: a checklist

1. **Lead with the prompts, in words.** After a scan, the first thing on screen is prompts a person can read and recognise: a plain name, what it is for, and the start of its text. Folders, `file:line` and check states come second. *Evidence: four messages about seeing prompts visually (2026-10-15, 2026-10-16); "not able to understand or see it" (2026-10-21).*
2. **One job per screen, one filled main action.** Each screen answers one question and has one filled, labelled button (Scan, Save to file). Everything else stays quiet. *Evidence: the "↓ Cooked" button for "90% of the time"; "simple" (2026-09-23, 2026-10-16).*
3. **Their words, not engineering words.** Say prompt, step, workflow, scan, the real prompt, the actual file. Keep slot names, "reader", "wrapper", "unresolved" and machine-made names off the main surface, one click away. If a label could earn a "what?", rewrite it. *Evidence: "what?" (2026-10-15).*
4. **Recaller's Deep family look.** A dark green shell (#082a1f bar; #145640 → #0e3a2b → #06231a canvas), light panels with dark ink (#0c2a1d), emerald #10a874 as the one accent, and Geist, Instrument Sans and Geist Mono. *Evidence: "i liked the previous deep green you had before this"; "kind of like how we have it now".*
5. **Muted, adult colour that means something.** No brown, violet or pink accents, no bright fills, no heavy dark bands. Colour marks status or grouping, never decoration, and is never picked for a metaphor. *Evidence: Recaller 1.7, 1.12 and 1.13.*
6. **Every region visibly different.** The list, the prompt, the code and messages each get their own surface and a clear edge, so the eye tells them apart at once. *Evidence: "see differences in the sectors and columns"; "Slightly more visual difference".*
7. **Calm: plain repeated parts, helpers on demand.** Rows and boxes that repeat stay plain, empty states are quiet, and secondary controls appear on hover or when needed. *Evidence: "cluttered […] nice and open feeling"; "Should not always be present. It's kind of annoying."*
8. **Sharp type, sized for reading.** Headings are 15px or more, bold, in dark ink; no text shadows; no small grey text for anything that matters. Prompt text gets a real reading size and a capped line length, and mono is only for code. *Evidence: three complaints about heading fonts; "not able to […] see it".*
9. **Dense chrome, generous content, nothing overlapping.** Slim bars and lists; long names wrap, then end with "…"; nothing hides behind a button; long text starts at a fixed size and opens on demand. *Evidence: "the columns seem too big"; the overlap complaints; "Limited in the size".*
10. **Fast and direct.** One click for the frequent thing, right-click to edit, Save ends the edit and says where it saved, Undo instead of "are you sure?", and automatic where possible (scan when a folder opens, check after a scan). *Evidence: "robust and fast"; Recaller 1.10 and 1.11; "I dont want to keep clicking it".*
11. **Keys like Recaller's, clear of VS Code's.** Ctrl+K search, ↑ and ↓ to move, Enter to open, Ctrl+S or Ctrl+Enter to save, Esc to close, and Ctrl+click to pick several, like File Explorer. *Evidence: the Ctrl+click requests; they live in VS Code.*
12. **Say what's happening, live, in plain words.** Every wait shows what is being done and how far it has got ("Reading 120 of 340 files…"), and results appear as they arrive. *Evidence: "keep showing me progress", "whats happening now"; "it didn't show up till i clicked saved".*
13. **Show accuracy plainly, and change only the real file.** Show exactly what the code sends, mark parts made while the app runs with a plain reason, never guess, and say "Nothing in your project changes until you save" and "Saved into <file>". *Evidence: "100% accuracy (this is critical)" and "edit the actual file not have it generate a new file. like no output should be generated" (2026-10-16).*
14. **Judge on realistic projects and on their screen.** Review with the realistic sample repos, not the test corpus or jennie alone. Check at 4096×1104 (maximised at 125%), at the 1280×820 opening size, and at 2× for the Mac. Use the width: side by side beats stacking in the short height. *Evidence: "make multiple dummy/mock repos with programs that use prompt so we can test it"; this PC's screen.*
15. **Let them choose by seeing.** Show two or three clickable options side by side before building anything, give taste questions a picker, ask a few short multiple-choice questions for big directions, and stop guessing after two rejections. *Evidence: "I will A B test on me"; "i liked the questions you asked me"; Recaller lesson 40.*

## Sources

- `ai_memory/`, read only: 01, 04, 05, 10, 11 and 16 in full; the README, 07, 08, 09 and 13 in full or in their parts about taste and the owner; 14 and 15 searched for the owner's statements.
- Recaller's `src/renderer/styles.css`, read only: the `:root`, Cooked palette, title font, density and `body.theme-deep` blocks.
- `recall/`: `SPEC.md` and the notes `app-ui.md`, `app-map.md`, `app-review.md`, `fix-app.md`, `setup.md`, `jennie-truth.md` and `app-main.md`.
- The Claude Code session transcripts for this repo, 2026-10-15 to 2026-10-21: only the owner's own messages and multiple-choice answers, with their timestamps. One message of 2026-10-20 is left out, because the owner withdrew it 21 seconds later ("ignore the message i just sent").
- A scan of jennie saved during the build (2026-10-21 03:34) and screenshots of the v0.1 screens, both in the build's scratch folder, not in the repo.
- This PC's display settings, read once.
