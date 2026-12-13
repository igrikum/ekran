# Versions, releases, the archive and attached projects

Moved out of `CLAUDE.md` on 2026-12-01. Read it when it is about releasing a version, updating projects, an archive for another person, attaching the screen to a project, or remarks from projects.

## Versions and releases

- `screen usage` — how the user worked with the screen: an activity log without text (what was opened, how long it was viewed, whether the answer was a button or text). Look at it before a new version; in an attached project — with that project's command.
- **The release shelf.** An attached project runs from a version "from the shelf" (`~/.ekran/releases/vN`). `screen publish --note "…"` — at the user's word ("release a version"), or suggest it yourself. Updating an attached screen (`screen update`, all at once — `update --all`, back — `update --back`) — **only at the user's word**. `screen versions` — what is installed where. A project the user no longer works on goes on pause: `screen pause <project>` (the screen stays in it, `update --all` skips it; to undo — `--off`).
- **The "What's new" window is off:** do not write the note `docs/whats-new.json` and the scenes for a release until the user asks; it is turned on in the screen settings. The list of changes for other people is put together by itself into the `screen export` archive (the file «ЧТО НОВОГО.md»; the version number is in the archive name) from the release note: so write `screen publish --note` as a full list separated by ";" in plain words, without internal terms and personal names.
- **An archive for another person:** `screen export` — only the program, without data, history or anything personal. Wrap personal parts of `.md` files in the personal markers (an HTML comment `личное` to open and an HTML comment `/личное` to close); what to leave out and which words are personal — `screen/tools/export.json`.

## Remarks from projects and the developer log

- **Feedback from projects.** A remark about the program itself (a button, the report, bubbles, the watcher — not the content of the project) is recorded in any project like this: `screen feedback "what is wrong" --quote "the user's words"`; it needs no bubble there. Here, in the Ekran working folder, it lands in the Inbox by itself, and the watcher wakes the chat — turn it into a bubble like an ordinary request. On `update --all` a summary of the projects' activity logs lands in the Inbox: look at what the user uses and suggest edits. Read the user's own words in the data of other projects only at the user's word.
- **The developer log** — quietly, in one line, only about the program, without the text of tasks: `screen feedback "…" --kind question` (what was unclear), `--kind error` (what does not match), `--kind tune` (what you adjusted for the person). Here it lands in the Inbox (a question and an adjustment — already sorted; turn an error into a bubble); in a project and in a copy from an archive it piles up with the wishes and is sent on update. If "Help the developer" is off in the settings, the command writes nothing.

## Attached projects

- `screen attach` / `detach` — only at the user's direct word.
- **Claude Code plugin** (a draft, bubble find-plugin): Ekran is installed with one command and turned on in a project with `/ekran:start`; the hooks and the watcher come from the plugin, the data lives in the project's `.ekran/screen`. How it works and how to check it — `docs/en/plugin.md`.
- **After attaching — a rules check.** An attached project gets its first job from the program: the project's chat compares the rules of the project and of the screen, settles conflicts in favor of the project (except how to answer: Ekran decides that, and the chat names the conflicting project line and asks whether to fix it), and shows the user one bubble "Ekran attached: what was checked". The mark — `screen attach-check <bubble>`; to assign it again — `attach-check again`. Without it the end of turn does not pass in that project. Change nothing in other projects without the user's word.
