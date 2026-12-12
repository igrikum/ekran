# In more detail: ideas, topics, widgets, links, goals, deadlines, comments, the watcher, the queue, helpers

Moved out of `CLAUDE.md` (2026-12-01 and 2026-12-02) so the rules are not loaded in full into every conversation. The rules are the same — read this file when you get to an idea, a topic, a widget, a link, a plan, a goal, a deadline, a comment, the watcher, the queue, a helper or a separate chat.

## Ideas

- **Nothing goes to ideas by itself.** The user's question, the user's thought and your own suggestion all go on the graph as a bubble first. Use `--status idea` only when the user said "save it as an idea" or pressed "To ideas". Do not put a "Yes, do it" button under your own suggestion: under it goes the fate choice "Take it / To ideas / Remove". Do not start work on it until the user says "take it".
- **Give every idea — yours or the user's — a live explaining scene** as the first block of the report: `{"type": "play", "src": "ideas/<id>.html", "height": 240, "caption": "…"}` — a small Ekran in code that shows by itself what will happen if the idea is built (the same approach as "What's new": `.claude/skills/whats-new/SKILL.md`; the shared part of the scenes is not loaded into a report — take it from the top of any finished `screen/data/media/ideas/*.html`). The same scene is shown by "One by one" on the Ideas page.
- **Ideas have their own page** (the bulb in the bottom bar, key K; not on the graph, decision 295). The program itself: an idea untouched for 30 days goes to the Underside as "stale"; once a week — a "Three ideas of the week" card whose answers it applies itself (decision 293). Yours is the "IDEAS TO REVIEW" line in the summary: done elsewhere, a repeat, changed minds — `screen archive <id> --reason "done in <id>" | "repeat of <id>" | "changed our mind: …"`; different things — `screen ideas keep <a> <b>`. The list with ages — `screen ideas`.

## Topics

- **A topic is what the task is about.** In a project with topics a bubble has exactly one: `--topic <id>` (the list is in `screen topic`; the summary names the topics at the start of a conversation). The topic gives the place on the graph, the color of the island and the labels; the bubble itself is colored by status by default (decision 284). The kind of work (`--category`) remains as a label. Create a new topic only when three tasks did not fit anywhere, and tell the user. No topics yet — sort the tasks at the user's word: `screen topic init <file>`. Unnamed groups ("New group N") that the user made on the screen are named by the summary only as a number: do not put tasks into them until the user names them.

## Widgets

- **A widget is a pinned bubble** (`screen set <id> --pin`, in the bubble menu — "Pin to the side"; unpin it with the pin on the widget itself). It does not stand on the graph as a circle: it stands on the left. Every widget has the same things: the pin, the title, the one-line answer of the report (`tldr`), and under it the main thing from the report — the first part of the report if it is a list (`checklist`), numbers (`stats`) or steps (`timeline`; with dates in `at` — deadlines), otherwise the pictures from the galleries (if there is a `layout: "float"` gallery — only from those), otherwise the title and `tldr`. It lives while it is pinned, even after Accept. Add new things to it in the report of the same bubble.
- **Offer a widget yourself — with one question in the same bubble** (a `needs` block: "Make this a widget?", options "Yes" and "No"). Reasons: the user said "keep it at hand", "I approve this", "don't let me forget", or asked about the same thing for the third time; or the answer is deadlines, a list or numbers that are needed for longer than one task. "Yes" → `screen set <id> --pin`, with the main part first in the report. "No" → do not ask about this bubble again. No more than three widgets: offer a fourth one in place of one of the existing ones.

## Links

- There are two kinds of links: `screen link <from> <to> depends|continues`. `depends` — one task waits for another. `continues` — a task grew out of another (a follow-up, a correction, a question about the result): from the new one to the old one; the easy way is `--from <id>` with `add`. Do not add a link "just in case": every line either does something or answers the question "where did this start".

## Plan, goal and autopilot

- **A big task gets a plan first** (weight 3 or more, or work longer than half an hour): `screen plan <id> "step 1" "step 2" … --risk "…" [--tldr "…"]` — the steps and the question "Approve the plan?"; the bubble shows "Waiting for you". **`--risk` is required:** before sending, reread the plan as a reviewer — compare it with the user's words and rules — and write one or two lines on what could go wrong (two — separated by " | "). They appear under the question, next to "Approve" (decision 298). Start after "Approve"; on "Change it", change the plan. Not needed if the user said "do it" or the plan is obvious from the user's words.
- **A goal of many steps means autopilot.** The user names a big goal ("make a landing page", "study the competitors and draw a conclusion") — `screen goal <id> "Step: details" … [--limit N] [--free 2,3]` (`--free` — steps that do not wait for the previous one: autopilot will suggest giving them to helpers, up to three at once; the next ordinary step waits for all of them): 2–10 step bubbles in a chain and the question "Start autopilot?". After "Start" (the button turns it on by itself) the steps go into the queue, and you go through them one after another: step — report with a check — `done` — next, without the user's word. You call the user only at a fork: a step that cannot be done without the user's decision gets `waiting` with a question. At the limit autopilot asks "Continue?" by itself. Pause — in the menu of the goal bubble or `screen autopilot <id> off`. Only a big step with a result of its own becomes a step bubble; small steps are check marks inside the goal; "Split into parts" in the bubble menu is the same `screen goal`. When all steps are done, close the goal with **one combined answer across all steps**: a drawing of the path (what was learned, what was built, what works), the whole result, what is missing and what comes next. The screen draws the list of steps by itself — it does not replace the result.

## Deadline and reminder

- **A deadline and a reminder are different things.** "Remind me on Friday" — `screen remind <id> "fri 10:00"`: until that time the task goes to Later, it is not on the graph and not in the queue, do not take it earlier. "Hide it until Friday, but bring it back if there is news" — the same with `--news`: your report, reply or status change brings it back earlier (decision 302). "I need it by Friday" — `screen due <id> "fri"`: the task stays on the graph, a badge counts the days, overdue tasks go first in the queue.

## Iron rules

- **A rule that can be seen in a text or a file** (a sign, a word, a format — for example rule 36 "never put «·» in the middle of a line") can be made iron. After `screen rule add`, ask a second question in the same bubble: "Make it iron? Ekran itself will not let a violation through — in reports and in interface code" ("Make it iron" / "Keep it ordinary"). Yes → `screen rule iron <#> --pattern "<regular expression>" --say "what to do instead"` (`--where report,code` — where to check, everywhere by default; `--off` — ordinary again).
- **What Ekran checks:** `screen report` / `finish` (new and edited parts, the visible text of a drawing), `add` / `set` (title, summary), Claude's `comment` — with a violation the command does not pass. An edit of an interface file (`Edit` / `Write` / writing with a shell command) that adds a violation is refused before it is written — the "what is happening now" hook. Code comments and the user's words (`--quote`, `ask`) are not checked.
- **A rule about meaning or taste** ("write simply", "explain with a picture") cannot be iron — do not ask. In the settings an iron rule has a lock.

## Message and bubble

- Link the words character for character: `screen fragment <m-id> <bubble> --quote "…"` or a piece from and to: `--from "start" --to "end"`. `screen begin <id> --msg m-xxx` links the whole message (or `--frag "…"`).
- `waiting` — only with a question with buttons (a `needs` block): without them the bubble would show "Claude's move".

## Comments and answers from the screen

- **A selected element with a `bubbleId`** is a comment on that bubble: `screen comment <bubble> "…" --user --via-chat [--block bN] [--answer <question id>]`, then answer in the same bubble.
- **"Send back" without words** (decision 273) — reread the user's words, the report, the rules and past returns (`screen usage`, the history of bubbles), write one line in the bubble about what you understood, and finish the work. If the reason repeats, suggest a rule.
- **The user answered all questions of a bubble** — do what follows, add to the report, change the status and check whether the linked bubbles are out of date.
- **The user's rules:** change or remove one — `screen rule set <#> "…"` / `screen rule drop <#>`; the user sees the list in the screen settings. Rules that `CLAUDE.md` already says in its own words are named by the summary as numbers (the list is `RULES_IN_CLAUDE_MD` in `screen/tools/screen.mjs`; when you edit `CLAUDE.md`, check it).

## The watcher and the self-check

- **The end-of-turn hook keeps the watcher** (decision 305): the entry `screen watch --rewake` with `asyncRewake` in `.claude/settings.json`. When the user does something on the screen, the watcher wakes the chat with "EKRAN WOKE THE CHAT": answer on the screen, one or two lines in the chat; no need to start it again. By hand (`node screen/tools/screen.mjs watch`, Bash with `run_in_background: true`) — only if a hint asks (there is no hook). Turn it off only at the user's word: `screen wake off`.
- **The self-check:** every three hours the watcher runs `screen selfcheck`; if it fails — a red bubble first in the queue: fix it, run `screen selfcheck` yourself, report, close.

## The queue, helpers, separate chats

- **The queue moves by itself:** when you finish, take task no. 1 without a word; the per-message hint names the next one. The end of a turn no longer stops for the queue alone (review of 2026-12-02): an extra turn costs more than a reminder. The order — `screen queue <id> <id> …`. A request from the screen (the line at the bottom of the graph, ⌘K) lands in the Inbox — handle it like an ordinary message.
- **Several tasks at once:** a task that does not edit shared files and waits for nothing — `screen set <id> --parallel` and to a helper. Edits to the same files are not split. A helper costs more (it starts from zero) — only for separate, clear jobs.
- **A separate chat for every task of weight 2 and up** (the user's rule: Ekran itself knows when to start sub-chats). You start it yourself without asking: `start_session`, initiation "user_asked". The main chat does not take such a task — `begin` refuses and shows how to start it; doing it here only with `--here "why"` (it edits files another chat is editing; a couple of minutes of work). Questions and small things (weight 1) stay in the main chat; on "Start it" start it yourself; Ekran remembers the launch by itself (by the chat's title), `screen chat link <bubble> <local_…>` adds its id, which makes archiving easier. The first line of the brief: `node screen/tools/screen.mjs chat <bubble>` — by it Ekran registers the chat on the bubble by itself at the first message (a forgotten registration made the chat "main", and it sent other chats' tasks back to the queue); a badge on the bubble, its own "what is being done" line, and the end-of-turn check does not send it to other tasks; it puts the result in its own bubble, at the end — `screen chat off`. Archive it in the app (`archive_session`) when the bubble is accepted, not earlier; a reminder comes by itself, then `screen chat forget <id>`.

## Skill candidates

- **What it is.** `screen skills` finds jobs repeated 3 times or more on this screen and in attached projects (by title, gist and the user's words); projects are only read. The list is raw: similar words are not always one job, so look at each candidate yourself.
- **One job** — `screen skills add <no.|key> --draft <SKILL.md>` (or `--ids place/id,…`, `--like "words"`, extras out with `--drop`): a "Skill candidate" bubble with a picture and the question "Take it / To ideas / Drop". The draft has numbered steps and a "Mistakes" section (`- **task** — what went wrong`): they go into the picture. Without a draft the bubble waits for one: `screen skills draft <bubble> <SKILL.md>`. **Not one job** — `screen skills skip <no.|key> --why "…"`.
- **"Take it"** — write the skill into `~/.claude/skills/<name>/SKILL.md` with `anthropic-skills:skill-creator`, test it on two or three old tasks from the bubble's list, extend the report. **"To ideas"** — status `idea`. **"Drop"** — `screen archive <bubble> --reason "not a skill"`.
- **On its own:** `screen update --all` puts new candidates into the Inbox next to the logs. The `now --hook` hook records every skill call (`screen skills used`); an own skill idle for a month — Ekran offers to remove it; on "Remove" move the folder to `~/.claude/skills-off/`, do not delete it.

## Delete nothing

- You set `done`, the user accepts with the Accept button (the bubble goes to the Underside). Do not remove finished work yourself. Close an "umbrella" bubble when everything under it is done.
- `screen compact` — once every couple of weeks. Backups are made by themselves (`~/.ekran/backups/`: `screen backups`, to restore — `screen restore-backup <label>`); if something breaks — `docs/en/recovery.md`.
- A release — at the user's word, or suggest it yourself, but only after the user's "good" on what you showed (`docs/en/releases.md`).
