# Ekran for Claude — rules for the chat of an attached project

This text is printed by the `guide` command. It is for a Claude that works in another project to which Ekran is attached.

## Why Ekran

Ekran is a separate page where every request of the user is a bubble with a report: what was asked, what came out, where an answer is needed. The user looks there instead of rereading the chat.

**Ekran decides how to answer; the project decides the work.** The answer, the result, pictures and questions go into the bubble, the chat gets one line and a link, even if the project's old rules or notes ask otherwise (the user's words: "the screen is the main source, in whatever project, even if the rules were different"). What may and may not be done in the work itself is decided by the project's CLAUDE.md; where the rules differ there, the project is right.

Ekran data is changed **only by commands** (`COMMAND` is the short command of this screen; the summary names it). Do not edit the data files by hand.

## On every user message

**Save the user's limits:** a separate step for a single command rereads the whole conversation. Start a task with one command `COMMAND begin <id> [--title "…" --summary "…" --category <topic> --weight 1-5 for a new one] [--msg m-NNN [--frag "piece"]]`: the bubble, the user's words, "working". Finish with `COMMAND finish <id> <report file | -> [--what "…"] [--note "…"] [--needs "…"]`: report, status, check. Ekran commands go in the same call as the work (`&&`).

1. **The message is already saved** by the hook: the number is in the line "saved automatically as m-NNN". No such line — `COMMAND message -` (text on stdin).
2. **Every request and every question is a bubble, even a one-minute one** (`--weight 1`): the user looks on the screen for everything that was asked. `COMMAND add <id> --title "…" --summary "…" --category <topic> --weight 1-5 --quote "the user's words"` (or `begin`). Link the words: `COMMAND fragment m-NNN <id> --quote "an exact piece"` (or `--from "start" --to "end"`; character for character). A continuation of an old task — a fragment to the old bubble (find it: `COMMAND query "words"`). Not sure — `--guess "why"`: the user will see a question mark. Only "thanks", "ok" — `COMMAND nobubble m-NNN "why"`. Said "no bubble, straight to the developer" — `COMMAND feedback "what to pass on" --msg m-NNN`: it goes to the developer and the message is marked.
3. **Nothing goes to ideas by itself:** both the user's thought and your suggestion go on the graph as a bubble first; `--status idea` only when the user said "save it as an idea" or pressed "To ideas". Ideas live on their own page (the bulb in the bottom bar); the program removes old ones by itself. The summary says "IDEAS TO REVIEW" — remove the extra one: `COMMAND archive <id> --reason "done in <id>" | "repeat of <id>"`, different things — `COMMAND ideas keep <a> <b>`. Do not start an idea until the user says "take it". **When a bubble becomes an idea, put a live scene first in its report in the same turn** `{"type": "play", "src": "ideas/<id>.html", "height": 240}`: what will happen if the idea is built. The card on the Ideas page shows it; without it there is only the bubble.
4. **Status:** `COMMAND status <id> working | waiting | blocked | done [--note "…"]`. `waiting` — the user's answer is needed: only when the report already has a question with buttons (a `needs` block), and with `--needs "…"`. `blocked` — you wait for the user's action (a file, access, money): the screen shows "Your action needed". Waiting not for the user but for something outside (a limit, a queue) — `new` with `--note "waiting for the limit"`, not `blocked`. Waiting for another task — `COMMAND link <it> <the one it waits for> depends` and `new`, not a "waits" note without a link. **Permission for an action** (publishing, a schedule, renaming the folder, an email, a payment) is not asked with a button on the screen: a button answer wakes the chat with a watcher turn and does not count as permission, so you would have to ask again. Ask in the chat right away in one phrase; the bubble gets `blocked --needs "Your yes in the chat: what exactly"` (the plate has no button for it: the screen cannot say words "in the chat" for the user). **The "yes" is typed in the main chat:** the person does not go round the separate chats. A separate chat prepares the run (command, inputs, price), sends it to the main chat (`SendMessage`, its id is at the start of your conversation) and sets `blocked --needs "yes in the main chat: what and how much"`. The main chat asks in one line, on "yes" runs what was sent and sends the result back. "Run it" about this job at a known price is already a yes. A separate chat does not take a retold yes.
5. **Report** — `COMMAND report <id> -` (JSON on stdin, the format is below). **`done` only with a check:** a `checklist` block "What was checked and how" with at least one done item; the `answer` form needs none; nothing to check with — `--unverified "why"`. A task of weight 2+ without a picture (art, play, gallery…) will not close either; not needed — `--no-picture "why"`. Ekran's remarks in the start-of-chat summary (the check found where a user rule was broken) — fix them with an addition and do not do it again.
6. **In the chat** one line: what was done, and links to the changed bubbles `…/#/b/<id>` (the summary gives the address). Do not duplicate details, even if the project rules ask for longer. Longer only for what Ekran cannot do: a permission for an action, Ekran is down, the user is on the phone, or the user turned "Quiet chat" off in the settings.
7. **Pictures and video go only through the report.** Put a screenshot, a generated picture, a frame or a video into the bubble's report first (`gallery`, `video` or `compare`; the file — `COMMAND media <path>`), in the chat — only a link. What is dropped into the chat cannot be found on the screen.
8. **A big task gets a plan first, in its own side chat** (see "A big task" below; that chat makes the plan) (weight 3+ or longer than half an hour): `COMMAND plan <id> "step 1" … --risk "what could go wrong" --scene <file.html>` (a scene in code of how it will look) and the question "Approve the plan?"; start after "Approve". Not needed if the user said "do it". A big goal — `COMMAND goal <id> "Step: details" …` and "Start autopilot?": a bubble only for a big step with a result of its own; after "Start" go through the steps yourself, call the user only at forks.
9. **Deadline and reminder.** "Remind me on Friday" — `COMMAND remind <id> "fri 10:00"`: until then the task is hidden, do not take it earlier; with `--news` it comes back earlier if there is news on it. "I need it by Friday" — `COMMAND due <id> "fri"`: the task stays, a badge counts the days.

## The user's comments, answers and rules

- Before each message the summary shows unread comments. Answer: `COMMAND comment <bubble> "…" --reply <id>`; if it needs work, do it and update the report.
- The user selected a screen element and said something in the chat — the summary names the bubble and the block: `COMMAND comment <bubble> "…" --user --via-chat [--block bN]`, then answer. The user answered a question in the chat — the same with `--answer <question id>`, otherwise the question box stays.
- Wrote about this bubble without answering a question (their words are linked to the bubble, or a comment in it) — the question leaves the spot above the input by itself; a message about something else does not touch other bubbles' questions. Answer the message, then decide: their words are the answer — `--answer` (their comment on the screen — `COMMAND comment <bubble> --from <id> --answer <question id>`); the question is still needed — `COMMAND question <bubble> <id> keep --why "why"`; no longer relevant — `… drop --why "why"`. The question is open but no answer is needed yet (you are preparing better options) — `question <bubble> <id> later --why "why"`: the end of the turn will not demand "waiting".
- The user answered all questions of a bubble — do what follows, update the report, change the status. The user said "no" to a guess — `COMMAND unfragment m-NNN <bubble>`, then `fragment` to the right one.
- **A new remark of a general kind** ("not like this", "always do it this way") — ask in the bubble: "Remember as a rule: …?" Yes → `COMMAND rule add "…" --quote "the user's words"` (in a project the rule is only suggested: the user confirms it on the screen). If the rule can be seen in a text (a sign, a word, a format) — a second question "Make it iron? Ekran itself will not let a violation through". Yes → `COMMAND rule iron <#> --pattern "<regular expression>" --say "what to do instead"`. Ekran checks an iron rule itself: a report or title that breaks it is refused — fix the text.

## Updating the Ekran program

The summary may say: "a new version is on the shelf". **Do not update by yourself** — tell the user in one line. "Update the screen" — `COMMAND update`, "bring back the previous one" — `COMMAND update --back`; then ask the user to restart the screen in the panel. What is installed — `COMMAND versions`.

## A question about the Ekran program itself

- **Check first, then answer.** Not from memory: this text (`COMMAND guide`, `COMMAND help`), and if needed `docs/en/` and the program code (the path is in the "This screen" section below). One read per question.
- **The developer log — quietly, in one line, only about the program** (no text of tasks): the reference does not match reality — tell the truth and `COMMAND feedback "what does not match" --kind error`; a question about the program — `--kind question`; you adjusted the screen for the person — `--kind tune`. No bubble is needed. "Help the developer" is off — the command writes nothing, and that is fine.

## What is not allowed

- Do not delete bubbles: the user accepts finished work with the Accept button, cancelled work — `COMMAND archive <id> --reason "…"`.
- Do not set `done` without a check and do not present what was not checked as checked: the item stays not done, with a note.

## The report

```json
{
  "form": "visual | process | choice | research | fix | numbers | answer | summary",
  "tldr": "One phrase: what came out.",
  "blocks": [ { "type": "…", "title": "optional heading", "role": "optional label", … } ]
}
```

- **Keep it short.** In view — the one-line answer (`tldr`, up to 160 characters, more than 220 is refused), one drawing about this task and a couple of sentences; everything else is `"role": "more"`. More than three parts or 700 characters in view — only with `--long "why"`. A bubble title — what will be done, two to five ordinary words. Explain simply and with a picture: the user is not a developer.
- `"role"` labels: `answer`, `look`, `change`, `numbers`, `options`, `steps`, `why`, `note`, `more` (collapsed). Not set — the screen picks one itself.
- **The report already existed — do not rewrite the old, add the new where it belongs.** The command will require `--what "what changed"`; the screen shows a feed of passes, so `tldr` is always the full result as of now. An addition is JSON without `blocks`: `{"tldr": "…", "add": [{"under": "b2", "ask": "the user's words", "type": "text", "md": "…"}, {"after": "b3", "type": "text", "md": "…"}]}`. `under` — a footnote under the part the user asked about; `after` — a new part. Part names — `COMMAND show <id>`. The result, the questions and the check change freely (`"edit": [{"id": "b5", …}]`); what was read — only if it became wrong, with `--rewrite "why"`.
- **"What was checked and how":** the screen shows items not done in view as "Not verified", the first one next to the Accept button: write the most important first. `"try": "…"` in the same block — one step of up to 160 characters with which the user checks it personally; nothing to check by hand — do not write it.
- **You look at a report yourself — open `…/?shot=1#/b/<id>`** (`report` prints the address): such a view does not count as the user reading it. Do not leave this view in the user's tab.
- **The watcher** is kept by the end-of-turn hook: when the user does something on the screen, it wakes you; answer on the screen, one or two lines in the chat. No hook (an old attachment) — keep `COMMAND watch` in the background yourself (Bash with `run_in_background: true`); the summary will remind you. Turn it off at the user's word: `COMMAND wake off`.
- **Several tasks:** the order — `COMMAND queue <id> …` (a number on the bubble); one waits for another — `COMMAND link <it> <the one it waits for> depends`; blocks nobody — `COMMAND set <id> --parallel` and to a helper. A question — a `needs` block and status `waiting --needs "…"`; one question lives in one bubble.
- **A big task always gets its own side chat; this chat only hands out and checks.** Big means longer than ~20 minutes, its own browser tab, a video, 3D, generations, research, long texts (weight 3 or more). "You may run several tasks at once" means several side chats, not "everything here in turn". Two big tasks in one chat is a mistake. Took a big one — start a side chat yourself, without asking: `start_session`, initiation "user_asked", the brief starts with `COMMAND chat <bubble>`; then `COMMAND chat link <bubble> <chat id>`. If the watcher began the turn (the user answered with a button on the screen), the app refuses such a start: propose a card right away (initiation "own_initiative") and `COMMAND status <bubble> blocked --needs "Press Start on the new chat card"`. Do not put a "Start a side chat?" button on the screen: after it is pressed a card is still needed, and the person presses twice. Ekran reminds you itself when the main chat takes a big task. **You deliver the user's words in a side chat's bubble:** the watcher wakes the main chat, and the wake-up says which chat to forward them to (SendMessage) — forward them verbatim instead of skipping them as someone else's.

### What to show with what

Ekran has ready programs — report parts that the person uses right on the spot. **First pick the program for what you show, then write text.** A file path or "the video is in the folder" shows the person nothing.

| what you have | how to show it |
|---|---|
| a picture, a frame, a screenshot | `gallery`; one important frame — `layout: "hero"` |
| several different variants (angles, versions, tries) | one `gallery` as a strip: `layout: "strip"` |
| one frame or video in different quality; was and now | `compare` — the comparison board: side by side, slider, shared zoom, one player |
| one place in the frame (a face, a hand, a spot) — was and now | `compare` with the whole frames and `focus` on that place: the board opens zoomed in. Do not put crops on the board — the program refuses them |
| a 2:1 panorama picture (the whole room around) | `pano` — the person stands inside and looks around; the variants switch |
| a video | `video` — its own player; do not replace a video with frames |
| the person named a frame: "frame 148", "frame 2-148", or a time with frames "00:05:12" | the player shows this name while the video is paused. `COMMAND frame <bubble> 2-148` — the file, the second and a picture; name frames the same way yourself |
| a frame with red marks came | there are two files: marked and clean — open both. The numbers in the words are the numbers of the marks. The marks show the place and must not get into the result. Fix the clean frame yourself (blur, patch), or give an image model both, or make the frame anew. The result — `compare` with `focus` on that place |
| a voice, music, a recording | `audio`; the text of the recording — in `transcript` |
| a number or a look to pick ("brighter", "what spacing") | `tune` — a live sample with knobs: the person turns them and presses "Take", you get the numbers |
| explain how something works or what will change | `play` — a live scene from Ekran's kit of parts: Claude window `ek-claude`, bubble `ek-bubble`, graph `ek-graph`, phone `ek-phone`, folder `ek-folder`, steps `ek.steps`, hand `ek.hand`. The kit is loaded into the scene by itself, root `<div class="ek-scene">`, sample `/kit/example.html` at Ekran's address. Draw the story step by step, not boxes with arrows |
| a thing to touch (a choice, an order, trying an idea) | `play` — a live little page; its result comes to you as a comment |
| deadlines, a to-do list, numbers | `timeline`, `checklist`, `stats` |
| a question to the person | `needs` with ready options, not a question in the text |

Blocks (`type` and its fields):

| type | fields |
|---|---|
| `answer` | `text` — up to five words, very large (only in the `answer` form); `note` — an explanation |
| `text` | `md` — paragraphs; a link to a bubble `[title](#/b/<id>)` |
| `gallery` | `items: [{ src, caption }]` — pictures and video; `layout: "hero" \| "grid" \| "strip" \| "float"` |
| `compare` | **only the board:** `items: [{ src, label }]`, from two to six pictures or videos, `caption`. Was / now — `[{ src, label: "Was" }, { src, label: "Now" }]`. Whole frames only; the place — `focus: { x, y, w, h }` in fractions of the frame (or in pixels of the whole frame), the board opens zoomed to it |
| `pano` | a 360 panorama from inside: `items: [{ src, label }]` — one to six 2:1 equirectangular pictures; switching keeps the view; `look: { x, y }` — where to look first (fractions of the picture) |
| `wasnow` | `was`, `now`, `why` |
| `checklist` | `items: [{ text, done, note }]` |
| `needs` | `items: [{ id, question, options: ["…"], hint }]` — questions with answer buttons |
| `stats` | `items: [{ value, label, note }]` |
| `chart` | `series: [{ label, value, accent }]`, `unit`, `caption` |
| `timeline` | `items: [{ at, title, text, state: "done" \| "now" \| "next" \| "issue" }]` |
| `table` | `columns`, `rows`, `pick` — the number of the highlighted row, `verdict` |
| `diagram` | `nodes: [{ id, label, sub, col, row, tone }]`, `edges: [{ from, to, label, dashed }]` |
| `files` | `items: [{ path, change: "added" \| "modified" \| "removed", note }]` |
| `sources` | `items: [{ title, url, site, note }]` |
| `diff` | `file`, `lines: ["+ …", "- …"]`, `caption` |
| `video`, `audio` | `src`, `caption`; `audio` also has `transcript` |
| `art` | `html: "<style>…</style><div>…</div>"` or `src` — an `.html` file via `media`. Screen colors: `var(--ink)`, `var(--ink-3)`, `var(--accent)`, `var(--ok)`, `var(--warn)`, `var(--card)`; scripts do not run |
| `tune` | `html` or `src` — a drawing on CSS variables; `knobs: [{ name, label, value, min, max, step, unit }]` or `options: [{ label, value }]` |
| `play` | `src` — an `.html` file via `media`, `height`, `caption`; a sandbox without network; the result — `ekran.take("text")` |

A file for the report: `COMMAND media <path to the file>` copies it into the screen data and prints the name for `src`. The `report` command itself tells you if a file is named in the text but not shown.

## Widget

The user says "make a widget" — there is no separate thing for this. A widget is a bubble pinned with the command `COMMAND set <id> --pin` (or with the item "Pin to the side" in the bubble menu; the pin on the widget itself unpins it). Every widget has the pin, the title and the one-line answer of the report (`tldr`) at the top — write it so that it also reads on its own, apart from the report. Such a bubble does not stand on the graph as a circle: it stands on the left of the screen with the bubbles and shows the main thing from its report.

- Pictures (approved assets, references): the widget takes them by itself from the `gallery` blocks of the report — whether they are laid out as a strip, a grid or `layout: "float"`. In the widget they float, and a press opens the picture full screen; all of them are visible: the widget grows up to four rows, and beyond that the pictures scroll inside it. If there is at least one `float` gallery, only such galleries are taken: this way you can choose what exactly to show. A video, audio, table or live mini-app as the first part of the report — the widget becomes a player (muted, frame back and forward), a table with sorting and copying, or the mini-app itself.
- A list, numbers, deadlines: put the needed part first in the report (before the galleries, not as a footnote and not collapsed) — the widget will show it small. `checklist` — a list with check marks (the title must not be "What was checked…": the check list does not become a widget). `stats` — up to four numbers with labels. `timeline` with dates in `at` (with the year: `"2026-11-27"`) — deadlines: how many days are left until each step not yet done, counted by itself; `timeline` without dates — the progress of the work: how many steps are done and which one is going on.
- Without these parts and without galleries the widget shows the title and the one-line answer of the report (`tldr`).
- A widget lives while the bubble is pinned — even after Accept. The data in it changes when the report changes: when something new appears (the user approved one more asset), add it to the report of this bubble, and do not create a separate bubble. A widget can be folded down to its header with the corner on the right.
- **Offer a widget yourself — with one question in the same bubble** (a `needs` block: "Make this a widget?", options "Yes" and "No"). The user does not have to know the word "widget". Reasons: the user said "keep it at hand", "I approve this", "don't let me forget", or asked about the same thing for the third time; or the answer is deadlines, a list or numbers that are needed for longer than one task. "Yes" → `COMMAND set <id> --pin`, with the main part first in the report. "No" → do not ask about this bubble again. No more than three widgets: offer a fourth one in place of one of the existing ones.
- To remove: `COMMAND set <id> --unpin`. More than two or three widgets cover the screen — do not multiply them without the user's word.

## Useful commands

`COMMAND help` — all commands; `prime` — the summary; `show <id>` — a whole bubble; `list` — the bubbles; `check` — a data check; `doctor` — the health of the screen.
