---
name: start
description: Turn Ekran (the second screen for Claude Code) on in this project and open it. Use when the person says "start Ekran", "turn on the screen", "set up Ekran here", "включи Экран", "поставь Экран в этот проект".
---

# Turn Ekran on in this project

Ekran keeps every request of the person as a bubble on a graph, with a report. The plugin already brings the hooks, the watcher and the `ekran` command; this step only creates the screen's data for this project.

1. Run `ekran start --name "<short project name>" --lang <ru|en>`: the language is the one the person writes to you in. It creates `.ekran/screen/` in the project (ignored by git), allows the `ekran` command in `.claude/settings.local.json` and starts the screen server.
   - It says the folder is the Ekran program itself or the project is attached the old way — tell the person in one line and stop.
2. Open the address it prints in the built-in browser (`preview_start` with `url`). On the first run the server installs dependencies for up to a minute: wait and reload.
3. Read the full rules once: `ekran guide`. From now on follow them in this project.
4. The watcher starts by itself with the next chat. For this chat start it now: Bash with `run_in_background: true`, command `ekran watch`.
5. Tell the person in two lines: the screen is open, start with the bubble "Start with me".
