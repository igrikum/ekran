# Ekran as a Claude Code plugin

Draft of 02.12.2026 (bubble find-plugin). Read it when the talk is about the plugin, one-command install or its updates.

## How a person installs it

Two commands in the terminal (or the same inside Claude Code via `/plugin`); `<owner>` is whoever hosts Ekran on GitHub (the address is on the Ekran page):

```
claude plugin marketplace add <owner>/ekran
claude plugin install ekran@ekran
```

Then in any project — `/ekran:start` (or "turn on Ekran"). Ekran is on only where it was turned on; in other projects the plugin stays silent.

## What the plugin brings

The program folder itself is both the plugin and the marketplace (`.claude-plugin/plugin.json` and `marketplace.json`, the plugin has `"source": "./"`).

- **Hooks** (`hooks/hooks.json`): the start of a chat — the summary, each message — saved, the end of a turn — a gentle check (as in attached projects). Before each action — the "doing now" line and the code lock for iron rules; helpers — a badge on the bubble; the permission window and the limit pause show on the screen. The same set as projects attached with `screen attach`. The summary prints the attached-project rules (`ekran guide`).
- **Watcher** (`monitors/monitors.json`): a background process of the chat. The user did something on the screen — a line reaches Claude, and the watcher waits again right away. No need to start it by hand. Only for an install "for me" (`--scope user`, the default): plugins from project settings do not start watchers.
- **The `ekran` command** (`bin/ekran` → `screen/tools/plugin.mjs`): on the Bash tool's PATH. `ekran <any Ekran command>` works on this project's data; its own: `start`, `open`, `status`, `hook`, `watch-loop`, `serve`.
- **Skills** `/ekran:start` and `/ekran:open`.

## Where things live

- The program — in the plugin copy `~/.claude/plugins/cache/ekran/ekran/<version>/`. Claude Code installs the dependencies (`node_modules`) there by itself from `package-lock.json`; if it did not, the first server start runs `npm ci`.
- The data — in the project: `.ekran/screen/` with its own `.gitignore` (the project's git does not see it). One more thing changes in the project: the `Bash(ekran)` permission in `.claude/settings.local.json` (`screen plugin-on` remembers what it added).
- The port — each project has its own, 5170–5189 (from the folder path). The screen server is a separate process and outlives the chat; `server.json` in the data remembers which version started it.

## Updates by themselves

- The plugin has no `version`: every new commit on GitHub is a new version.
- Once a day the chat-start hook runs `claude plugin marketplace update ekran` and `claude plugin update ekran@ekran` in the background. The new version is used from the next chat; the screen server sees the version changed and restarts from the new one.
- To turn it off: `EKRAN_NO_UPDATE=1` (or `DISABLE_UPDATES` / `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`). `DISABLE_AUTOUPDATER` does not count: the Claude app sets it, and it is about Claude Code itself.

## The old way is untouched

The plugin is silent in the program folder itself (it has its own hooks in `.claude/settings.json`) and in projects attached with `screen attach` (the `#ekran-screen` mark in their `settings.local.json`). `screen detach` refuses on a plugin screen: it is removed by uninstalling the plugin, the data stays.

## Checking

`claude plugin validate .` — passes with a warning about no `version` (by design). A trial install without your own settings: `CLAUDE_CONFIG_DIR=<temp folder> claude plugin marketplace add <copy>` and `claude plugin install ekran@ekran`; hooks — `CLAUDE_PROJECT_DIR=<trial project> bin/ekran hook SessionStart`.
