# If something is wrong with Ekran

Always first: `node screen/tools/screen.mjs doctor` — it will say what exactly is wrong. For the screen of another project, put `SCREEN_DATA=screen/workspaces/<name>` before the command.

Backups of the data lie in the home folder, outside the Ekran folder: `~/.ekran/backups/<data folder name>-<fingerprint>/` (`screen backups` prints the exact path). Deleting the Ekran folder or `git clean` does not touch them. A backup is made by itself before a write, no more often than once every 10 minutes; for the last 24 hours all of them are kept, after that — the last one of each day, for 30 days; those made by hand (`screen backup`) and before a restore are never deleted. A backup includes bubbles, reports, messages, comments and settings; pictures and the details of the attachment to a project are not included.

## Bubbles, reports or comments are lost or damaged

Symptom: the screen is empty or shows "the data is damaged"; `screen check` complains.

1. `screen backups` — the list of backups, the newest at the bottom.
2. `screen restore-backup <label>` — return the data to this backup. The current state is saved by itself as a "before restore" backup.
3. `screen check` — it must say "The data is fine".
4. Restored the wrong one — `screen restore-backup` with the label of the "before restore" backup.

How to prevent it: change the data only with `screen` commands, do not edit the files by hand.

## "The data is version N, and the program understands only version M"

Symptom: the commands and the screen buttons refuse to write. The data itself is intact.

1. This means the data was written by a newer Ekran program. Update the program folder to the same version.
2. If there is no newer program — restore a backup made before the update: `screen backups`, `screen restore-backup <label>`.

## "The data is busy with another write"

Symptom: the command waits for a few seconds and refuses.

1. Try again in a couple of seconds: usually the screen or another command was writing at that moment.
2. If it repeats — `screen doctor` will show who holds the lock. An abandoned lock (the process died, or the lock is older than a minute) is removed by itself on the next write.
3. The last resort: delete the file `screen/.locks/data.lock`.

## The status "Done" cannot be set

Symptom: "the report has no check block".

1. Add to the report a list with the title "What was checked and how" and at least one done item.
2. If there is nothing to check with — `screen status <id> done --unverified "why"`: the reason will go into the history of the bubble.

## Ekran gets in the way of work in an attached project

This must not happen: in another project the Ekran hooks only remind and finish successfully, even if Ekran is broken or deleted.

1. Detach Ekran from the project: `SCREEN_DATA=screen/workspaces/<name> node screen/tools/screen.mjs detach`. Only its own things go away: the three hooks and the permission from the project's `.claude/settings.local.json`, the "ekran" entry from its `.claude/launch.json`, the short command `~/.local/bin/ekran-<name>`. The screen data stays.
3. The Ekran folder must not be renamed or moved while it is attached: the project's hooks will silently stop working. First `detach`, then the move, then `attach`.
2. If the command is not available — open the project's `.claude/settings.local.json` and delete the three entries that contain `#ekran-screen`.

## My edit broke Ekran itself

Symptom: the screen does not open or behaves wrongly after Claude changed something in the program.

1. `npm run selftest` — it will show what exactly does not work.
2. `git log --oneline` — the list of commits in the edit history, the newest on top.
3. `git diff` — what has changed since the last commit. To undo uncommitted edits of one file: `git checkout -- <file>`.
4. Returning the whole program to a commit — only at the user's word: it erases uncommitted edits.

The data is not affected by this: it is not part of the edit history.

## Moving the data to another folder

1. Copy `screen/data/` to the new place.
2. Add `"env": { "SCREEN_DATA": "<full path>" }` to `.claude/settings.json`; in `.claude/launch.json` start the screen with the same variable.
3. `screen doctor` — it must show the new folder and "the data is intact".

## The project starts Claude by itself, and its requests land in the Inbox

1. Where the project starts Claude automatically, add the environment variable `SCREEN_OFF=1`: the Ekran hooks will silently turn off for such a run.
2. Remove what is not needed from the Inbox: `screen drop-message <id> "why"`.

## After any edit of the Ekran program

`npm run selftest` — 78 checks on trial data in a temporary folder; it does not touch the main data. `npm run smoke` — opens all views of the screen and checks that the pages were drawn without errors. If they did not pass, do not keep the edit.

## Something is wrong in an attached project after an update

Bring back the previous version of the program: `<screen command> update --back` (or from here: `SCREEN_DATA=… node screen/tools/screen.mjs update --back`). An update does not touch the data, and a backup is made before it. What is installed and what is on the shelf: `versions`. To unlink from versions completely (to run straight from the Ekran working folder): `update --live`.


## Rolling the program back to an old version

Since release 29 the data has version number 2. The program of release 28 and older will refuse to write to such data and will say: "the data is version 2, and the program understands only version 1". This is not a failure: the data is intact, the old program just does not know it. To go back to the old program together with the data, also restore the backup of the data taken before the update: `screen backups`, then `screen restore-backup <label>`.

## The page does not open or shows the old version after an edit

Ekran serves a built page from the `dist/` folder. If it is broken or out of date:

- rebuild: `node screen/tools/build.mjs --force`;
- go back to the previous mode for a while (the page from the sources): start the screen with `SCREEN_DEV=1` or remove the `dist/` folder — the screen will show the sources by itself and build the page again.
