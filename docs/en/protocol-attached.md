# Ekran for Claude — rules for the chat of an attached project

This text is printed by the `guide` command. It is for a Claude that works in another project to which Ekran is attached.

## Why Ekran

The user gives many tasks by voice and loses the thread: what was asked, what came out, where an answer is needed. Ekran is a separate page where every request is a bubble with a report. The user looks there instead of rereading the chat.

**The project rules come first.** How to answer in the chat, what may and may not be done — the project's CLAUDE.md decides. Ekran is kept in addition. If a project rule and this rule differ, the project is right.

Ekran data is changed **only by commands** (below, `COMMAND` is the short command of this screen; the summary names it at the start of a session). Do not edit the data files by hand.

## On every user message

1. **The message is already saved** by the hook; its number is in the line "saved automatically as m-NNN". If the line is missing: `COMMAND message -` (text on stdin).
2. **Split it into bubbles.** One request — one bubble:
   `COMMAND add <id> --title "…" --summary "…" --category <topic> --weight 1-5 --quote "the user's words"`
   Link the words to the bubble: `COMMAND fragment m-NNN <id> --quote "an exact piece of the text"` (or `--from "start" --to "end"`; the strings — character for character).
   If the request continues an old task, no new bubble is needed: link the fragment to the old one. To find the old one: `COMMAND query "words"`.
   If you are not sure which bubble a piece belongs to, add `--guess "why"`: the user will see a question mark and answer "yes" or "no".
   **Every request and every question is a bubble, even a one-minute job** (then `--weight 1`): the user looks on the screen for everything that was asked. Only a short remark without a request ("thanks", "ok") needs no bubble: `COMMAND nobubble m-NNN "why"`. This command will not accept a request or a question.
   Nothing goes to the Stash by itself: both the user's thought and your suggestion go on the graph as a bubble first. Use `--status idea` only when the user said "save it as an idea" or pressed "To the stash". Do not start work on your own suggestion until the user says "take it".
3. **Keep the status up to date:** `COMMAND status <id> working | waiting | blocked | done [--note "…"]`.
   `waiting` and `blocked` require `--needs "what is needed from the user"`. `waiting` is accepted only when the report already has a question with buttons (a `needs` block): first the report, then the status. If you wait for an action (a file, access) and not an answer, use `blocked`. `waiting` — the user's answer is needed; `blocked` — you hit something external (no money, no access).
4. **Write the report:** `COMMAND report <id> -` — JSON on stdin (the format is below).
5. **`done` — only with a check.** The report must have a `checklist` block with the title "What was checked and how" and at least one done item. A simple answer to a question (form `answer`) needs none. Nothing to check with: `--unverified "why"`.
6. **In the chat reply** name the changed bubbles with a link (the summary gives the screen address): `…/#/b/<id>`. Do not duplicate the details in the chat unless the project rules require otherwise.
7. **Pictures and video go only through the report.** Put any screenshot, generated picture, frame or video that you show the user in the bubble's report first: `gallery`, `video` or `compare`, with the file via `COMMAND media <path>`. In the chat — only a link to the bubble. A picture dropped into the chat gets lost: it cannot be found on the screen. Everything from the reports is visible in the "Media" window (the grid icon at the top next to the Stash, the P key).
8. **"QUIET CHAT"** in the per-message hint — the user turned it on in the screen settings: in the chat one line (what was done and a link to the bubble), everything else — in the report.
9. **Past conversations as bubbles.** The summary says "PAST CONVERSATIONS" (the graph is almost empty, and the project has old conversations with Claude) — ask with one question in a bubble whether to lay them out. Yes → `COMMAND chats` (the list), `COMMAND chats <id>` (the person's words), bubbles with `--status done` and `archive --reason "from a past conversation"`; leave unfinished things on the graph; then `COMMAND chats <id> --done`. Do not read old conversations without consent.
10. **A big task gets a plan first** (weight 3 or more, or work longer than half an hour): `COMMAND plan <id> "step 1" "step 2" …` — the steps and the question "Approve the plan?". Start after "Approve". Not needed if the person said "do it" or the plan is obvious from the person's words. A big goal of many steps — `COMMAND goal <id> "Step: details" …`: step bubbles and the question "Start autopilot?"; after "Start" go through the steps one after another yourself, and call the user only at forks.

## The user's comments and answers

- The summary before every message shows the unread comments. Answer: `COMMAND comment <bubble> "…" --reply <comment id>`. If it needs work, do it and update the report.
- The user selected a screen element and said something in the chat — the summary will name the bubble and the block. Record the user's words: `COMMAND comment <bubble> "…" --user --via-chat [--block bN]`, then answer as usual.
- The user answered all questions of a bubble — do what follows from the answers, update the report and change the status.
- The user said "no" to your guess — relink it: `COMMAND unfragment m-NNN <bubble>`, then `fragment` to the right one.

## Updating the Ekran program

Ekran in this project runs on its own version of the program. The summary may say: "a new version is on the shelf". **Do not update by yourself.** Tell the user about it in one line. If the user says "update the screen" — `COMMAND update`. If the user says "bring back the previous one" — `COMMAND update --back`. After the update ask the user to restart the screen (stop and start it in the panel): the commands work the new way at once, and the page in the browser — after the restart. What is installed and what exists: `COMMAND versions`.

## A question about the Ekran program itself

The person asks about Ekran itself — how a button works, what the lines mean, why it is built this way.

1. **Check first, then answer.** Not from memory: read the right place in the reference — this text (`COMMAND guide`, `COMMAND help`), and if needed `docs/` and the program code (the path is in the "This screen" section below). One read per question, no more than needed.
2. **It does not match — that is an error.** The reference or the rules say one thing, the program does another — tell the person how it really is, and record it: `COMMAND feedback "what does not match" --kind error`.
3. **The developer log — quietly, in one line.** A question about the program: `COMMAND feedback "what was unclear" --kind question`. You adjusted the screen for the person (at the person's request, or the person changed a setting) — `COMMAND feedback "what you adjusted" --kind tune`. Only about the program: do not record the text of tasks and of the project. The record needs no bubble, and the person does not need to be told about it. The records pile up next to the wishes and go to the developer on update. If "Help the developer" is off in the screen settings, the command writes nothing, and that is fine.

## What is not allowed

- Do not delete bubbles. The user accepts finished work with the Accept button. Remove cancelled things: `COMMAND archive <id> --reason "…"`.
- Do not set `done` until you have checked it yourself.
- Do not write in the report something you did not check as if it were checked: the item stays not done, with an explanation.

## The report

```json
{
  "form": "visual | process | choice | research | fix | numbers | answer | summary",
  "tldr": "One phrase: what came out.",
  "blocks": [ { "type": "…", "title": "optional heading", "role": "optional label", … } ]
}
```

- `tldr` — one or two short sentences, better up to 160 characters; the command will not accept more than 220.
- **When you look at a report yourself to check it with your own eyes, open the page with `?shot=1`** (`…/?shot=1#/b/<id>`; the `report` command prints this address). Such a view does not count as the user reading it and does not go into the activity log. If you open the ordinary address, the screen will decide that the user has read the report, and will accept an edit of what was read only with `--rewrite`. In this view all motion stands still, so do not leave it in the tab the user is looking at: once you have looked, open the ordinary address. The screen has a safety net: when the user reloads the page or moves the mouse, the ordinary view returns by itself.
- A block can have a `"role"` label: `answer` (answer), `look` (look), `change` (was → now), `numbers` (numbers), `options` (options), `steps` (how to), `why` (why), `note` (note), `more` (more, collapsed). The screen arranges the parts in a fixed order. If no label is set, the screen picks one by itself.
- **Keep it short.** The user reads from the screen. In the chat — the answer in one phrase and up to three short points. In the report, in view — the one-line answer, one drawing about this task (an `art` block: HTML or SVG code, `"src"` pointing to a file in media, or `"html"`) and a couple of sentences; the rest is `"role": "more"`. The program will not accept more than three parts or 700 characters in view without `--long "why"`. The bubble title is what will be done, two to five ordinary words.
- **The watcher.** Keep `COMMAND watch` running in the background (the Bash tool with `run_in_background: true`). It exits when the user did something on the screen, and the app wakes you: answer on the screen, write one or two lines in the chat, and start the watcher again. The summary will remind you if it is not running. To turn it off at the user's word — `COMMAND wake off`.
- **Several tasks at once.** The order — `COMMAND queue <id> <id> …` (the user sees the place in the queue as a number on the bubble); one waits for another — `COMMAND link <it> <the one it waits for> depends`; it is in nobody's way — `COMMAND set <id> --parallel` and give it to a helper.
- If a report already existed, the command will require a phrase about what changed: `COMMAND report <id> - --what "Explained the second step"`.
- **A report that was added to is shown as a feed:** the result (`tldr`) on top, under it the cards by pass — the user's words in the header, below them what you added then and the phrase from `--what`. So `tldr` is always the full result as of now, and `--what` is a clear phrase about what was done in this pass.
- **When you return to a report, do not rewrite the old; add the new where it belongs.** The user remembers the report the way it was read. Submit an addition — JSON without `blocks`: `{"tldr": "…", "add": [{"under": "b2", "ask": "the user's words", "type": "text", "md": "…"}, {"after": "b3", "type": "text", "md": "…"}]}`. `under` is a footnote under the part the user asked about ("explain in more detail" is always a footnote); `after` is a new part after the named one. The part names: `COMMAND show <id>`. The result, the questions and "What was checked and how" change freely (`"edit": [{"id": "b5", …}]`). Changing or removing what was read is allowed only if it became wrong: `--rewrite "why"`.
- The screen shows the items not done in the "What was checked and how" block in view as "Not verified" — write them clearly. The first of them stands right next to the Accept button: write the most important unchecked thing first.
- **"Check it yourself in a minute".** Add `"try": "…"` to the same block — one step of up to 160 characters: where to press and what to see. The screen puts it next to the Accept button. Nothing to check by hand — do not write it.
- The screen shows questions (`needs`) on the right, next to the input field.
- Explain simply and show with a picture: the user is not a developer. Tables are only for reference.
- A picture for the report: `COMMAND media <path to the file>` copies it into the screen data and prints the name for the `src` field.

### What to show with what

Ekran has ready-made programs — parts of a report that the person uses right in place. **First pick the program for what you are showing, and only then write text.** You must not answer with text in place of a program: a file path, a list of frame names, "the video is in the folder" show the person nothing.

| what you have in hand | what to show it with |
|---|---|
| a picture, a frame, a screenshot | `gallery`; one important frame — `layout: "hero"` |
| several different options (angles, versions, tries) | one `gallery` as a strip: `layout: "strip"` — it scrolls sideways, a click opens a full-screen view with zoom |
| the same frame or video in different quality; was and now | `compare` — the comparison board: side by side, with a slider, shared zoom, one player for all videos |
| a video | `video` — its own player: seeking, speed, full window. Do not replace a video with frames |
| a voice, music, a recording | `audio` — a player with a volume track; the text of the recording goes in `transcript` |
| a number or a look has to be picked ("brighter", "bigger", "what padding") | `tune` — a live sample with knobs: the person turns them and presses "Take", and you get the exact numbers |
| you need to explain how something is built or what will change | `art` — a drawing in code, made for this task; not boxes with arrows |
| a thing that has to be touched (a choice, an order, a trial of an idea) | `play` — a small live page; its result comes to you as a comment |
| deadlines, a to-do list, numbers | `timeline`, `checklist`, `stats` — the widget shows them too |
| a question to the person | `needs` with ready options, not a question in the text |

The `report` command will tell you by itself if a file is named in the text but not shown, or if several videos stand apart.

Blocks (`type` and its fields):

| type | fields |
|---|---|
| `answer` | `text` — up to five words, drawn very large (the program will not accept more than eight words); `note` — an explanation, everything long goes here |
| `text` | `md` — paragraphs; a link to a bubble `[title](#/b/<id>)` |
| `gallery` | `items: [{ src, caption }]` — pictures and video; `layout: "hero" \| "grid" \| "strip" \| "float"` (`strip` — a sideways strip without cropping, `float` — pinned pictures float, for an asset shelf) |
| `compare` | **Only the comparison board:** `items: [{ src, label }]`, from two to six pictures or videos in one block (side by side, with a slider, one at a time, shared zoom, one player, sound by the icon — for one video), `caption`. Was / now — also as a board: `[{ src, label: "Was" }, { src, label: "Now" }]`. The program turns the old `before` / `after` into `items` by itself (decision 21D). Do not build several separate comparisons in place of one board |
| `wasnow` | `was`, `now`, `why` — "was / now / why" as text |
| `checklist` | `items: [{ text, done, note }]` |
| `needs` | `items: [{ id, question, options: ["…"], hint }]` — questions to the user with answer buttons |
| `stats` | `items: [{ value, label, note }]` — large numbers |
| `chart` | `series: [{ label, value, accent }]`, `unit`, `caption` — bars |
| `timeline` | `items: [{ at, title, text, state: "done" | "now" | "next" | "issue" }]` |
| `table` | `columns: ["…"]`, `rows: [["…"]]`, `pick` — the number of the highlighted row, `verdict` |
| `diagram` | `nodes: [{ id, label, sub, col, row, tone }]`, `edges: [{ from, to, label, dashed }]` |
| `files` | `items: [{ path, change: "added" | "modified" | "removed", note }]` |
| `sources` | `items: [{ title, url, site, note }]` |
| `diff` | `file`, `lines: ["+ …", "- …"]`, `caption` |
| `video`, `audio` | `src`, `caption`; `audio` also has `transcript` — the text of the recording |
| `art` | a drawing in code: `html: "<style>…</style><div>…</div>"` or `src` — an `.html` file placed with the `media` command. The screen colors: `var(--ink)`, `var(--ink-3)`, `var(--accent)`, `var(--ok)`, `var(--warn)`, `var(--card)`. Scripts do not work in a drawing |
| `tune` | a live sample with knobs: `html` or `src` — a drawing that reads CSS variables; `knobs: [{ name, label, value, min, max, step, unit }]` — a slider changes `--name`; `options: [{ label, value }]` in place of `min`/`max` — a choice from options |
| `play` | a live page: `src` — an `.html` file (via the `media` command), `height`, `caption`. It runs in a sandbox without a network; it gives its result by calling `ekran.take("text")` when the person presses |

A question to the user is asked with a `needs` block, and the bubble status is `waiting --needs "…"`. One question lives in one bubble.

## Widget

The user says "make a widget" — there is no separate thing for this. A widget is a bubble pinned with the command `COMMAND set <id> --pin` (or with the item "Pin to the side" in the bubble menu; the pin on the widget itself unpins it). Every widget has the pin, the title and the one-line answer of the report (`tldr`) at the top — write it so that it also reads on its own, apart from the report. Such a bubble does not stand on the graph as a circle: it stands on the left of the screen with the bubbles and shows the main thing from its report.

- Pictures (approved assets, references): the widget takes them by itself from the `gallery` blocks of the report — whether they are laid out as a strip, a grid or `layout: "float"`. In the widget they float, and a press opens the picture full screen; all of them are visible: the widget grows up to four rows, and beyond that the pictures scroll inside it. If there is at least one `float` gallery, only such galleries are taken: this way you can choose what exactly to show. Videos do not go into a widget.
- A list, numbers, deadlines: put the needed part first in the report (before the galleries, not as a footnote and not collapsed) — the widget will show it small. `checklist` — a list with check marks (the title must not be "What was checked…": the check list does not become a widget). `stats` — up to four numbers with labels. `timeline` with dates in `at` (with the year: `"2026-11-27"`) — deadlines: how many days are left until each step not yet done, counted by itself; `timeline` without dates — the progress of the work: how many steps are done and which one is going on.
- Without these parts and without galleries the widget shows the title and the one-line answer of the report (`tldr`).
- A widget lives while the bubble is pinned — even after Accept. The data in it changes when the report changes: when something new appears (the user approved one more asset), add it to the report of this bubble, and do not create a separate bubble.
- **Offer a widget yourself — with one question in the same bubble** (a `needs` block: "Make this a widget?", options "Yes" and "No"). The user does not have to know the word "widget". Reasons: the user said "keep it at hand", "I approve this", "don't let me forget", or asked about the same thing for the third time; or the answer is deadlines, a list or numbers that are needed for longer than one task. "Yes" → `COMMAND set <id> --pin`, with the main part first in the report. "No" → do not ask about this bubble again. No more than three widgets: offer a fourth one in place of one of the existing ones.
- To remove: `COMMAND set <id> --unpin`. More than two or three widgets cover the screen — do not multiply them without the user's word.

## Useful commands

`COMMAND help` — all commands · `prime` — the summary · `show <id>` — a whole bubble · `list` — the bubbles · `check` — a data check · `doctor` — the health of the screen.
