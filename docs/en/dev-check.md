# When you edit the program itself: checking before "done"

Moved out of `CLAUDE.md` on 2026-12-01. Read it when you change the code of Ekran (`src/`, `server/`, `screen/tools/`) or its rules.

## Checking before "done"

- **Where things are in the command program** (decision 368). `screen/tools/screen.mjs` is only the entry point: hooks and attached projects call it, so its path stays. The commands themselves live in `screen/tools/lib/cmd-*.mjs` (by meaning: bubbles, report, hooks, release…), shared code in the other `lib/*.mjs`; the first line of each module says what it holds. `lib/paths.mjs` takes nothing from its neighbours: values needed at startup live there.
- The ordinary desktop version. Most often the screen is open in a panel of about 1130×890: check this size first (`screen/tools/shot.sh name "/path" 1130 890`), then wider and narrower.
- Check everything that is pressed and moves by doing it — on a copy of the data and in a separate tab, not where the user is looking. In a background tab animations stand still.
- Trackpad gestures cannot be checked — say so.
- **Unfinished text is not lost.** Every new field a person writes in goes through `useDraft` (`src/draft.ts`): the text survives closing the window and a reload, and is cleared only after sending (decision 242).
- After editing `screen/tools/*.mjs`, `screen/tools/lib/*.mjs` or `server/` — `npm run selftest`; after editing the interface — also `npm run smoke`: it opens every view, then clicks the main things with the mouse on a trial screen (`screen/tools/clicks.mjs`: open a bubble, answer with a button, «Accept», a comment, video to the full window, buttons not over text). If it did not pass, do not keep the edit. Fixing something that shows only on screen — add a probe there and check it by breaking a copy of the program, not the working folder: the live screen rebuilds itself.
- **The screen shows a built page** (decision 283): the server serves `dist/`, and after an interface edit it rebuilds the page by itself after 15 quiet seconds, and the open tabs reload. If you need it at once — `node screen/tools/build.mjs` (`npm run smoke` does this by itself). Start a trial screen on a copy of the data with `SCREEN_OFF=1` or `SCREEN_DEV=1`: it shows the sources, as before.

## Edit history

- The history of program edits is git, local only. After a finished edit and a passed self-test — `git add -A && git commit`. `git push`, `git clean`, `git reset --hard` — only at the user's direct word.

## Two languages

- **Two languages (decision 286).** The content language of the screen is the `content` setting (`ru` / `en`); the language of the buttons is `lang`. Do not mix them up: a Russian screen may have English buttons. Everything the program writes on the screen itself or says to Claude goes through `T(ru, en)` / `Ts(ru, en)`: a new string is written in both languages at once. When you change `CLAUDE.md` or the reference in `docs/`, change the other language version too (`docs/ru/`, `docs/en/`). A copy for another country is built with `screen export --lang en`.
- After editing `CLAUDE.md` — `screen codex` (and `screen antigravity` if Antigravity is connected): they rebuild `AGENTS.md` for other AI programs.
