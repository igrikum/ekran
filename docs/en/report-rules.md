# Report rules

A report is an answer to a request, not a log of the work. First decide **what kind of task this is**, then choose the form. Blocks and types are in `src/types.ts`; an example file is in `docs/en/data-schema.md`.

## In short (since 2026-11-19 — this takes priority over everything below, decision 92)

Reports must be four times shorter and ten times clearer. The side labels ("You asked", "Result", "Your move", "Answer", "Look"…) are no longer on the screen. A report looks like this:

1. **The one-line answer** — `tldr`, in large type.
2. **What is needed from the user** — one line, and only if it is really needed. The buttons are on the right.
3. **The content** — up to three parts and up to 700 characters: one drawing about this task and a couple of sentences. The program will not accept more without `--long "why"`.
4. **The collapsed part** — one stack of lines: "Not verified", details (`"role": "more"`), "Verified", "Removed".

The `role` field still sets the order of the parts and what is collapsed (`more`), but it is not shown as a label on the screen.

**A drawing in code is an `art` block.** `{"type": "art", "src": "folder/name.html", "caption": "…"}` or `"html": "<style>…</style><div>…</div>"`. The file is a piece of HTML: `<style>` and markup. **Words go only in markup** (`div`, `span`, a grid): they wrap by themselves and never land on each other. `<svg>` is only for shapes without words (a ring, an arrow, an icon; set its size explicitly with `width`/`height` and `!important`, or it stretches to full width). `<text>` inside `<svg>` does not wrap: a long label runs off the edge or onto its neighbour. Before "done", open the report and look at the drawing. It is drawn right in the report: it inherits the font and the colors of the screen — `var(--ink)`, `var(--ink-2)`, `var(--ink-3)`, `var(--accent)`, `var(--ok)`, `var(--warn)`, `var(--work)`, `var(--fill)`, `var(--card)`, `var(--hairline)`. Scripts do not run, CSS animations work. Draw the subject of the task itself: tracks, a layout, a chart, the bubble itself. Identical boxes with arrows are not allowed.

**A live scene is built from ready parts (2026-12-13, bubble art-mech).** Drawings came out tasteless because each one started from a blank page with colours written from memory. Now every `play` scene gets the kit `public/kit/ek.html` in Ekran's glass by itself. The scene root is `<div class="ek-scene">`, then one line per part: the Claude window with chat groups `ek-claude` (`data-groups`, `data-open`, `data-chats`, `data-cur`) with `ek-msg`, `ek-msg me` and the Ekran summary `ek-note` inside; the Ekran graph `ek-graph`, a bubble `ek-bubble` (`data-h`, `data-x`, `data-y`), a phone `ek-phone`, a folder or file `ek-folder`, a command answer `ek-term`, a card `ek-card`; the step line `ek.steps(…)`, a show with "Again" `ek.show(…)`, a pointing hand `ek.hand(…)`, a row that flies into the graph and becomes a bubble `ek.fly(…)`. Sample: `public/kit/example.html`. Draw the story — what the person will see and do, step by step — not the things of the task. When you write a new or changed drawing, `report` and `finish` capture the report in the light and dark theme and print the paths to the snapshots: open both and look before you answer (a snapshot on its own: `node screen/tools/shot.mjs <bubble>`).

## How a report is built (since 2026-11-18, decision 74)

The screen sets the order of the parts, and it does not change. Since 2026-11-19 the parts have no labels on the screen (see "In short" above), but the roles still decide what is in view and what is collapsed.

| Part | Where it comes from | Rule |
|---|---|---|
| **You said** | the user's latest words on the task (a message or a comment) | The report answers them, not the first request |
| **Result** | `tldr` | One or two short sentences. Better up to 160 characters; the program will not accept more than 220 |
| **Your move** | the bubble status, `--needs`, the `needs` block | Questions with options are shown **on the right**, above the single input field. There are no input fields in the body of the report |
| the middle | blocks with a `role` label | see the vocabulary below |
| **Not verified** | the items not done in the "What was checked and how" block | Always in view. Write honestly and in human words: what you did not check and what that means for the user. The first item also stands next to the Accept button — write the most important one first |
| **Check it yourself in a minute** | the `try` field of the same block | One step of up to 160 characters: where to press and what to see. It stands next to the Accept button. Nothing to check by hand — do not write it |
| **More** | the done check items, `files`, `timeline`, `sources`, blocks with `role: "more"` | Collapsed |

**The label vocabulary** — the `role` field of a block. A label tells the user what is in front of them before they read it. Set a label only when there is something to say.

| `role` | On the screen | What is inside (you choose the block type yourself) |
|---|---|---|
| `answer` | Answer | a direct answer to a question: the `answer` block |
| `look` | Look | `gallery`, `compare`, `video`, `diagram` |
| `change` | Was → now | `wasnow`, `compare`, `diff` |
| `numbers` | Numbers | `stats`, `chart`, `table` |
| `options` | Options | `table` with `pick` and `verdict` |
| `steps` | How to | `timeline` or `text` with steps |
| `why` | Why | `text`: the reasons, if the decision is not obvious |
| `note` | Note | `text` |
| `more` | More | everything that not everyone needs |

If no label is set, the screen picks one by the block type (this is how old reports moved to the new look), and blocks with `level: "brief"` go to the middle. In new reports set `role` explicitly: then everything except `more` goes to the middle.

**Passes.** One task is discussed several times. Each time is a pass: the user's words and your answer. If a report already existed, the command will require `--what "what changed in this pass"`: one phrase in plain words. It goes into the feed of passes on the right, next to the user's words.

**New things in the old place (since 2026-11-19, decision 84).** The user remembers the report the way it was read. If the user comes back and everything is rearranged and rewritten, the user is lost. So:

- **Do not touch the old.** The parts the user read stay word for word and in their places.
- **Add the new where it belongs.** Submit not the whole report but an addition — a file without `blocks`:
  ```json
  { "tldr": "Explained the second step and added how to bring back the previous version.",
    "add": [
      { "under": "b2", "ask": "I did not get the second step", "type": "text", "md": "…" },
      { "after": "b2", "type": "text", "role": "steps", "title": "If you did not like it", "md": "…" }
    ] }
  ```
  `under` is a **footnote**: it goes under the part the user asked about, with the user's words in `ask`. When the user asks "explain in more detail", it is always a footnote, not new text in place of the old. `after` is a new part after the named one; without `after` and `under` it goes to the end. The part names (`b1`, `b2`…) are shown by `screen show <id>`. To move a part — `"edit": [{"id": "b5", "after": "b2"}]`, to the very top — `"first": true`; its words stay as they are.
- **The result (`tldr`) and the state change freely:** questions (`needs`), "What was checked and how", `files`, `timeline`, `sources`, parts with `role: "more"`. In an addition, edit them through `"edit": [{"id": "b5", "items": […]}]`.
- **The old became wrong** — then edit it (`edit`) or remove it (`"drop": ["b4"]`) and say why: `--rewrite "The previous steps described the old command"`. The command will not accept it without a reason. The screen will show the reason, the corrected part will have a link "how it was", and the removed one will stay in the "Removed" part.
- Until the user has opened the bubble after your last write, you can edit freely: the user has not read it yet.
- You can also submit the whole report (`blocks`): a part that matches word for word stays the same part. But that way it is easy to touch the old — an addition is safer.

On the screen: on coming back, the user sees a strip "Since you last looked: added 2 parts", the new is highlighted, what was read is dimmed and stands where it stood. On the right any pass can be pressed — what was added then is highlighted.

**Is the task finished** — the main question of someone who comes back. When you set `done`, say in `--note` what exactly is finished: the screen will show it in the "Your move" part next to the words "The task is finished. Just accept it". The program will not accept `done` without a check: it needs a `checklist` "What was checked and how" with at least one done item (what was not done — `done: false` with a note) and, if there is something to check by hand, `try`. An answer report (`form: answer`) needs none; otherwise `--unverified "why"` — the reason shows on the screen.

**A complaint from a project** (a message headed "A remark about the program from the project «…»" or a journal line) makes `done` mean "fixed here", not "fixed for you"; the line under the bubble says so. "Reached you" is `screen reached <bubble> --in "<project>" "what you pressed and saw"`, only after a release and that project's update. **The summary is not stronger than the check:** "surely", "stable", "no longer", "in all projects" are refused while the check has a "not checked there" item or the fix has not reached the complaint's project. **"Again" in the bubble's words** — first a part "Why the previous fix didn't hold"; in the main Ekran also an item about a selftest probe that repeats the case (`--first-time` if it really is the first time). A week after "fixed here" `obey` looks for the same complaint; if it came, a red bubble "Didn't hold" appears.

**Text.** A sentence is up to 25 words, one thought. Name a thing by what the user sees ("the button in the panel"), not by your own term. No "soft mode", "shelf version", "hook", "session".


## Choosing the form

| Task | The `form` field | What the report starts with | What comes next |
|---|---|---|---|
| Visual: design, picture, interface | `visual` | `compare` (the comparison board, `items`), `gallery` or `video` | 1–2 paragraphs, no more |
| A process, a chain of actions, how a system is built | `process` | `timeline` or `diagram` | a short explanation |
| A choice between options | `choice` | `table` with the marked option (`pick`) and `verdict` | why this one |
| Research | `research` | the conclusion as text in one paragraph | `sources`, then "taken / dropped" |
| A bug or a technical fix | `fix` | `wasnow` (was / now / why) | `diff`, `files` |
| Numbers | `numbers` | `chart` or `stats` | what follows from this |
| A question | `answer` | `answer` — the answer in large type on the first screen | the reasoning below |
| The result of a big piece of work | `summary` | `gallery` with the result | `stats`, `timeline`, `checklist`, `needs` |

### The form's template lays the report out by itself (since 2026-12-11, decision 327)

A new report is arranged by its form's template: the form's lead part first (see the table above), then the rest, then "More", "What was checked", the question. Parts that never belong in view (`files`, `diff`, `sources` in research, `timeline` in a summary) go into "More" by themselves. Additions (`add`) are not reordered: the user has already read the old parts.

- **No form given** — the program takes it from the parts (`wasnow` → `fix`, `sources` → `research`, a table with `pick` → `choice`, a board or pictures → `visual`…).
- **Wrong form given** (`fix` without `wasnow`, but a comparison board in the report) — the program switches the form itself and says so in one line.
- **Refused in one case only:** a new report with the named form `research` has no `sources` and no other form fits: only Claude can give them. A `fix` without was/now becomes a `summary`, no refusal.
- **Templates learn.** `screen templates` shows the templates and hints: reports started three times with a part no template has — "a new form?"; tasks of one form are often returned while accepted ones start with another part — "put it first?". A hint appears as a "REPORT TEMPLATES" line in the summary; change a template only after asking the user in a bubble.

### One look in all projects (since 2026-11-24, decision 210)

Reports in all projects must look the same — as in the Ekran working folder.

- **The heading is the bubble title + `tldr`.** Put nothing large above it. The "answer in large type" (`answer`) is only for a report that answers a question (`form: answer`), up to five words ("Yes", "Already there", "The idea — no"); the program will not write it into a report of another form.
- **Three things in view:** the one-line answer, one drawing about exactly this task (code in `media`, not a table and not a diagram of boxes) and one or two sentences. Everything else is `role: "more"`.
- **Plain words.** No terms and labels of your own ("result", "conclusion", "step 1" are not needed), full short sentences, addressed directly to the user as "you". Do not retell the user's words and do not imitate them.
- **Was / now — only as a comparison board** (`compare` with `items`: `[{"src": …, "label": "Was"}, {"src": …, "label": "Now"}]`). The simple "before / after" slider no longer exists (decision 21D): the program turns `before` / `after` into `items` by itself, and shows old reports as a board. Never use a simple comparison; always use the comparison board.
- **Same picture, different sound** (voice-over, music, mix) — the same board with `"by": "sound"`: one player, sound on, buttons switch the track at the same place. All `items` are clips.
- **Comparing one place in the frame** — put the whole frames on the board and mark the place with `focus`: `{"x": 0.42, "y": 0.55, "w": 0.2, "h": 0.25}` — fractions of the frame from the top left corner (pixels of the whole frame work too: the program converts them). The board opens zoomed to that place on all frames at once, and the person zooms out to see any other place. Do not put crops on the board: the program refuses them (by name and label — "crop", "кусок", "крупно" — and by size: smaller and of another shape than a frame of the report). If they really are whole frames — `--not-crop "why"`.
- **A frame with red marks.** The person circles a place right on a video frame or a picture and writes what to do; the numbers in the words are the numbers of the marks. Two files come: the marked one and the clean one. Open both. The marks only show the place and must not get into the result. Then choose the method: fix the place yourself on the clean frame (blur, patch), give an image model the clean frame together with the marked one ("change only the circled place, leave no red lines"), or make the frame anew. Show the result on a `compare` board with whole frames and `focus` on the circled place.
- **Your own ideas** go on the graph as a bubble, with a scene and the fate choice "Take it / To ideas / Remove", without a "Yes, do it" button. Nothing goes to ideas (`--status idea`) by itself: only at the user's word or by the user's button. A question "shall I also do X?" in another task's report is not written by the program: that is a second task in one bubble — `screen add <id> --from <bubble>`.
- **Pictures and video go only through the report** (since 2026-11-24). Put any screenshot, generated picture, frame or video that you show the user in the bubble's report first: `gallery`, `video` or `compare`, with the file in `media` (`screen media <file>`). In the chat — only a link to the bubble; do not drop a picture into the chat. Otherwise it cannot be found later. Everything that lies in reports is visible in the "Media" window (the P key).
- **What can be pressed or heard — live.** Show a button, a file path, a sound, a comparison board as a real block in the report or as a `play` mini-program, so that it can be touched right there; for something new in the conversation field, say "try it on the right". A screenshot is only for showing how the screen looks, not in place of something that can be pressed.
- **Quiet chat.** If "Quiet chat" is on in the screen settings, the hint on every message says "QUIET CHAT": in the chat — one line (what was done and a link to the bubble), everything else — in the report.

## Mandatory rules

2. **As much text as in an ordinary chat answer, no more.** Show everything that can be shown. Replace a list of numbers with a chart, a description of a screen with a screenshot.
4. **Questions to the user — only as a `needs` block.** Every question has an `id` and, if possible, ready options (`options`). The bubble then has status `waiting` or `blocked`, and `needs` is filled in.
5. **Everything is clickable.** External links — as a full address or `[text](https://…)`. A link to another bubble — `[title](#/b/<id>)`, to the Inbox — `(#/inbox)`.
5a. **Do not describe the state of another bubble in words.** When you mention a bubble, give it as a link `[title](#/b/<id>)`: the screen shows its current status next to it by itself. In a `checklist`, an item that consists entirely of such a link is checked and labeled by the state of the bubble; its `done` and `note` fields are ignored.
5b. **Answer a question in the bubble itself.** If the request contains a question ("is this logical?", "is this possible?"), the answer is the first block of that bubble's report — even if the work is put off and the status is "New". An answer only in the chat is not enough: the chat will go away, the bubble will stay.
5c. **One question — in one bubble.** Do not duplicate a question in a summary report: refer to the bubble where it is asked. Write an answer option that means "work on that bubble" as a link `[title](#/b/<id>)` — if that bubble is already accepted or removed, the option goes out by itself.
5d. **After the user's answer** remove from the question what is out of date, and add what followed from the answer. Do not leave a bubble where everything is answered in `waiting`.
6. **Honesty.** What is not done or not checked goes in the `checklist` with `done: false` and an explanation in `note`. Sources — only those that were really opened. Made-up data is marked as a demo.
7. **Media.** Files lie in `screen/data/media/`; blocks give the path relative to this folder. For `compare`, the pictures are of the same size.
8. **Block `id`s** (the part names: `b1`, `b2`…) are given out by the `report` command. A name stays with its part forever and is not given out again, even if the part was removed: comments and footnotes refer to it. In an addition, do not write an `id` for new parts.

## Blocks

`text` short text · `answer` the answer in large type · `compare` the comparison board — only `items`: from two to six pictures or videos with a `label` (side by side, with a slider, one at a time, shared zoom, one player for all; sound by the icon — for one video); do not write `before` / `after` any more — the program turns them into `items` · `gallery` pictures and video (`hero`, `grid`, `strip`, `float` — they float, for a shelf of pinned pictures) · `pano` a 360 panorama from inside: `items` — one to six 2:1 equirectangular pictures with a `label` (switching keeps the view), `look: {x, y}` — where to look first; other shapes are refused · `video` (a paused video shows its frame name, "frame 148" or "frame 2-148" when there are several videos; the person names it — `screen frame <bubble> 2-148` gives the file, the second and a picture) · `audio` · `timeline` a timeline · `diagram` a diagram with arrows (nodes on a `col`/`row` grid) · `table` · `stats` numbers · `chart` bars · `sources` source cards · `files` changed files · `diff` · `wasnow` was/now/why · `checklist` · `needs` needed from you · `persona` the states of Blik. · `play` a live mini-program: `src` is an HTML fragment with its own `<script>` in `media`; it runs in a sandbox (no network and no storage), the screen colors are the variables `--ink`, `--card`, `--accent`…, and it gives its result to Claude by calling `ekran.take("text")` — the result lands as a comment on the bubble. · `projects` the live list of my projects with Ekran and their versions; `names` shows a project under another name

`piece` — a piece of Ekran (decision 292): `{"type": "piece", "bubbles": ["id", …]}` — only these bubbles, with the same code as on the graph, without panels and the other bubbles; or `"part": "my-claude"` (the "My Claude" window) / `"brand"` (the "Claude now" panel); `height` and `caption` are optional.

**An example from Ekran is the thing itself from its code.** Bubbles — a `piece` block. A new interface feature — code behind a `?try=<name>` flag; in the report — only that element as a `piece` with a `part` (like `my-claude`, `brand`; add a new part in `App.tsx` and `blocks.tsx`), and the person checks it live by the `try` step. Never put an Ekran window (`app:`) into a report: the program refuses it — the user does not want to see his own Ekran inside a bubble. A screenshot `screen/tools/shot.sh` — only to show how it looks.

**A report that was added to is a feed of passes.** Everything new goes in a new pass, as a separate part (`after`), not into an old drawing.

A `gallery` can hold video too (`.mp4`, `.webm`, `.mov`): it plays in place, without sound and without autoplay. The `strip` layout (a strip) does not crop frames: all have one height, and the width follows the frame itself.

Markup in text: `**bold**`, `` `code` ``, `[link](address)`, lists as lines starting with `- `.

## Addendum 2026-11-18: explanations

- Explain an idea with a picture, not a table: one thought per picture, a comparison from life, an example from the user's project. A "how they do it / how we do it" table is only a reference at the very bottom.
- Explaining pictures are drawn in `screen/tools/mock/*.html` and captured with `shot.sh` into `screen/data/media/`. In the report, say honestly that this is a drawing and not a screenshot of someone else's screen.
- The phrase in an `answer` block is up to five words: it is drawn very large. The program will not accept more than eight words: leave the point in `text`, and the rest in `note`.
