# Data schema

The source of truth is the files in `screen/data/`. There is no database. The exact types are in `src/types.ts`; the check is `npm run check`.

```
screen/data/
  graph.json            bubbles, categories, links, the focus of the day
  messages/m-001.json   the original messages word for word and their fragments
  reports/<id>.json     the report of a bubble: an array of blocks
  comments.json         the user's comments and Claude's replies
  settings.json         detail, theme, density, animations, language
  state.json            when the user last visited and when each bubble was opened
  archive.json          bubbles compressed by the `screen compact` command (they stay on the Underside)
  media/                pictures, video, sound
```

## graph.json

```ts
interface Graph {
  version: number;
  project: { name: string; description?: string };
  updatedAt: string;                       // ISO
  focus?: { id: string; at: string } | null; // the focus of the day
  categories: Category[];
  bubbles: Bubble[];
  links: Link[];
}
interface Category { id: string; title: string; titleEn?: string; hue: number; sub: string[]; maps?: string }
interface Bubble {
  id: string;
  title: string;            // up to ~6 words
  summary: string;          // one line
  category: string;         // category id (the kind of work)
  topic?: string;           // project topic id; exactly one, if topics are set up
  sub?: string;             // subcategory
  status: 'idea' | 'new' | 'working' | 'waiting' | 'done' | 'blocked'; // idea — on the Ideas page, not on the graph
  weight: 1 | 2 | 3 | 4 | 5; // the scale of the task → the size of the bubble
  createdAt: string; updatedAt: string;
  quote?: string;           // a quote of the request for the report header
  needs?: string;           // what is needed from the user (waiting / blocked)
  pinned?: boolean;         // a widget: a pinned bubble
  pinAt?: { x: number; y: number }; // where the widget was dragged: top left corner as fractions of the screen; none — the column on the left
  remind?: { at: string; who: 'me' | 'claude'; every?: 'day' | 'weekdays' | 'week' | 'month'; note?: string; setAt?: string;
             news?: boolean; newsFrom?: string }; // a reminder (decision 230); news — "Hide until…", back earlier if there is news (decision 302)
  reminded?: { at: string; note?: string; before?: Status; early?: 'report' | 'reply' | 'status' }; // the reminder went off
  due?: string;             // a deadline (decision 248): does not hide the task, a badge counts the days
  goal?: string;           // a step of a goal: the id of the goal bubble (decision 239)
  step?: number;            // the step number in the goal (decision 257); none — from the tail of the id ("goal-3")
  autopilot?: { on: boolean; limit?: number; ran?: number; at?: string; finished?: string }; // on a goal: autopilot over the steps
  demo?: boolean;           // a made-up task
  archived?: { at: string; reason?: string; by?: 'user' | 'claude' }; // the field exists → the bubble is on the Underside
  history: { at: string; type: 'created' | 'status' | 'report' | 'note' | 'comment' | 'archived' | 'restored';
             from?: Status; to?: Status; note?: string; by?: 'user' | 'claude' }[];
}
// depends — "waits for": it holds the queue. continues — "continuation": from the new task to the one it grew out of.
// part and related are old kinds; a project with topics does not have them (screen topic init turns them into continues).
interface Link { from: string; to: string; kind: 'depends' | 'continues' | 'part' | 'related' }
// Project topics (graph.topics) — what the tasks are about. If they are set up, bubbles are split into islands by bubble.topic, not by category.
interface Topic { id: string; title: string; titleEn?: string; hue: number; about?: string }
```

`history` feeds three things: the morning summary (events later than the last visit, except those made by the user), the time slider and the timeline. So every status change must be recorded as an event with a time.

An example bubble:

```json
{
  "id": "morning",
  "title": "Morning summary",
  "summary": "You open the screen and see at once what is done, what waits for you and what is new.",
  "category": "design", "sub": "Interface",
  "status": "done", "weight": 4,
  "createdAt": "2026-11-18T11:24:00+02:00", "updatedAt": "2026-11-18T12:05:00+02:00",
  "quote": "In the morning I want to see at a glance what you did since yesterday. By then I have forgotten what I asked for.",
  "history": [
    { "at": "2026-11-18T11:24:00+02:00", "type": "created", "by": "claude" },
    { "at": "2026-11-18T11:30:00+02:00", "type": "status", "from": "new", "to": "working", "by": "claude" },
    { "at": "2026-11-18T12:05:00+02:00", "type": "status", "from": "working", "to": "done", "by": "claude" }
  ]
}
```

## messages/m-NNN.json

```ts
interface Message {
  id: string; at: string; source: 'voice' | 'text';
  text: string;                                  // word for word, no edits
  attachments?: { kind: 'image' | 'file'; note: string; src?: string }[];
  fragments: Fragment[];
}
// Either an exact quote, or start and end anchors — this way character positions need not be counted.
interface Fragment { bubble: string; quote?: string; from?: string; to?: string }
```

A fragment is looked up in `text` as a substring: the whole `quote`, or from `from` to the first `to` after it. The strings must match the text character for character. One bubble can have many fragments in different messages. Text without a fragment is shown in grey ("filler and repetition").

```json
{ "bubble": "comments", "quote": "I leave comments on them." }
{ "bubble": "morning", "from": "So, imagine this situation.", "to": "It is hard for me to remember all that." }
```

## reports/<id>.json

```ts
interface Report {
  bubbleId: string;      // matches the file name
  form: 'visual' | 'process' | 'choice' | 'research' | 'fix' | 'numbers' | 'answer' | 'summary';
  tldr: string;          // the result in one phrase
  updatedAt: string;
  blocks: Block[];       // see src/types.ts
}
```

Every block has an `id`, a `type`, and an optional `title` and `level` (`brief` | `normal` | `full`). The fields `changedAt` (when the block was last changed) and `addedAt` (when it appeared) are set by the `report` command: by them the screen highlights what is new since the user's last pass. Do not write them by hand. `under: "<part id>"` makes the block a footnote under that part, `ask` is the user's words that the footnote answers. `prev: { at, block }` is how the block looked when the user last read it (kept on `--rewrite`). An example:

```json
{
  "bubbleId": "comments", "form": "fix",
  "tldr": "A comment can be left on a bubble or on a single block.",
  "updatedAt": "2026-11-18T12:10:00+02:00",
  "blocks": [
    { "id": "b1", "type": "wasnow", "level": "brief", "was": "…", "now": "…", "why": "…" },
    { "id": "b2", "type": "diff", "title": "What appears in the file", "file": "screen/data/comments.json",
      "lines": [" [", "+  { \"id\": \"c-1\" }", " ]"] },
    { "id": "b3", "type": "files", "level": "full",
      "items": [{ "path": "server/screen-plugin.ts", "change": "added", "note": "writing to files" }] }
  ]
}
```

## comments.json

```ts
interface Comment {
  id: string; bubbleId: string;
  blockId?: string;      // a comment on a specific block
  answerTo?: string;     // an answer to a question from a needs block (the question id)
  author: 'user' | 'claude';
  text: string; at: string;
  read: boolean;         // for author: user — whether Claude has read it
  replyTo?: string;      // the id of the comment Claude is replying to
  files?: string[];      // files attached in the bubble's conversation: media/<bubble id>/<name> (path from media)
  quote?: string;        // words from the report the question is about (selected and pressed "Ask"), up to 600 characters
}
```

## settings.json and state.json

```json
{ "detail": "normal", "theme": "auto", "density": "normal", "motion": "auto", "lang": "en" }
{ "lastVisit": "2026-11-18T11:02:00+02:00", "prevVisit": null, "acks": {} }
```

`content` (`ru` or `en`) is the content language: the program writes its own texts on the screen in it (lessons, plan and autopilot questions, history notes) and talks to Claude in it. It is set at the first run (`screen start --lang`). `lang` is only the language of the buttons. No `content` field means Russian.

`unread` — bubbles that the user marked as unread (an item in the bubble menu): a blue dot stays on them until the user opens them. `lastVisit` is updated when the user closes the morning summary. `acks` — bubbles on which the user pressed "OK".

## Commands (`screen/tools/screen.mjs`)

Claude changes the data only with them. The full list with descriptions is `screen help`: it is printed by the program itself and does not fall behind it (the list here went stale). A task starts with `begin` and ends with `finish`; for hooks — `prime`, `pulse`, `stop-check`, `now`, `helper`, `perm`, `limit`, `watch`.

What is derived from the data and stored nowhere:
- **"Claude's move"** — a bubble in status `waiting` where every question (`needs`) has a user comment with `answerTo`;
- **"can be taken"** — a `new` bubble where all targets of its `depends` links are done or on the Underside;
- **"new"** — a history event or a Claude comment later than `max(lastVisit, acks[id])`; `acks[id]` is updated when the user opens the bubble;
- **the status next to a link to a bubble** and the state of a checklist item that consists entirely of such a link.

## Local API (Vite middleware, `server/screen-plugin.ts`)

- `GET /api/data` — all files as one snapshot;
- `GET /media/<path>` — files from `screen/data/media/`;
- `GET /api/events` — a live event stream: the data changed;
- `POST /api/action` with the body `{ type, … }` — any action of the person on the screen (comment, answer, status, reminder, due date, pin, groups, queue, settings…). The full list is the `switch (a.type)` in `server/screen-plugin.ts`;
- the rest (file upload, open a file or link, limits, "My Claude", voice) is there too, at `/api/…` addresses.

The plugin watches the folder and sends the screen a `screen:data` event — after any file edit the interface updates without a reload. Writes are atomic: to a temporary file, then a rename.

## Addresses

`/#/` graph, `/#/list` list, `/#/board` kanban (tasks in columns), `/#/ideas` ideas, `/#/b/<id>` report, `/#/inbox` Inbox, `/#/back` the Underside, `/#/back/b/<id>` a report on the Underside.
Parameters for screenshots: `?theme=dark|light`, `?k=1.7&at=<id>` (scale and center), `?shot=1` (no animations and no summary), `?summary=1`, `?stories=<n>`, `?detail=brief|normal|full`, `?group=date`, `?since=<ISO>`, `?lang=en`.

## Addendum 2026-11-18

- A message fragment and a link can carry `guess` (`true` or a "why" string) — Claude guessed the link; and `disputed: true` — the user said "no", and Claude must fix it. Both fields are set by commands and by the screen buttons.
- `settings.bubbleSize`: `weight` (the default) or `links`.
- Backups of the data lie in the home folder: `~/.ekran/backups/<name>-<fingerprint>/`. Next to the data folder — `.locks/` (the write lock). Inside the data: `attached.json` and the wrapper file `screen` — only for a screen attached to a project.

## Addendum 2026-11-18: labels and passes

- A report block has an optional `role` field (the vocabulary: `answer`, `look`, `change`, `numbers`, `options`, `steps`, `why`, `note`, `more`).
- A report has an optional log `log: [{ at, what, added: [id], changed: [id], rewrite? }]`: what Claude did in each pass, which parts were added and which were corrected. It is written by the `report --what` command. `dropped: [{ at, block }]` — removed parts that the user had time to read. `lastId` — the last part name given out.
- A bubble has `alarm: true`: the program found a failure by itself (`screen selfcheck`); in the history such records go with `by: "screen"`. The file `attached.health.json` — when the last self-check ran and what did not pass.
- The `art` block — a drawing in code: `src` (an `.html` or `.svg` file in media) or `html` (the code in the block itself), with an optional `caption`.
- The graph has an optional `queue: [id]`: the order of new tasks set explicitly (`screen queue`). A bubble has `parallel: true`: the task is in nobody's way. A message has `via: "screen"`: said right on the screen. The file `attached.watch.json` — the watcher's mark (`pid`, `since`, `fired`, `woke`); it is not included in backups.
- A bubble has an optional field `lesson: 1|2|3`: this is a lesson from the tutorial (placed by `screen tutorial`). A lesson is closed without a check block.
- `state.json`: `seen: { <bubble>: time }` — when the user last opened the bubble. "New" is counted from this moment, and by it the `report` command decides whether the user has read a part.

## Addition 2026-12-02

- The `piece` block — a piece of Ekran in a report (decision 292): `bubbles: [id…]` — only these bubbles with the same code as on the graph; or `part: "my-claude" | "brand"` — the "My Claude" window or the "Claude now" panel; optional `caption`, `height`.
- The user's rules live outside the data, in `~/.ekran/rules.json` (shared by all projects): `[{ text, quote?, at?, from?, pending?, iron? }]`. `pending` — suggested in an attached project and waiting for the user's "yes". `iron: { pattern, where?: ['report', 'code'], say? }` — an iron rule (decision 304): Ekran itself refuses text where it finds `pattern`.
- Service marks (not part of a copy): `attached.pulse.json` — which repeating pieces of the per-message hint were shown last and on which message (`{ n, seen }`); `attached.ideas.json` — the upkeep of ideas (decision 293).
