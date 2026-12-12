---
name: check-before-done
description: Check before saying a task is done, fixed or working — before `ekran finish`, a commit or «готово». Requires a check run now, with its output, not a memory or a helper's word. Triggers: «готово», «сделано», «починил», «работает», "done", "fixed", "works", "passes".
---

# Check before «готово»

Adapted for Ekran from `verification-before-completion` in [obra/superpowers](https://github.com/obra/superpowers) (MIT, Jesse Vincent; license in `docs/third-party/superpowers-LICENSE.txt`).

**Rule: no «готово» without a check run in this same turn.** Ekran already refuses `done` without the checklist «Что проверено и как». This memo is about what makes a checklist item true.

The bubble shows which step you are on: `ekran memo <bubble> --step N` (in the Ekran folder: `node screen/tools/screen.mjs memo …`), in the same Bash call as the step's work.

## The gate

1. **Name the proof.** What shows the claim is true: a command, a click in a background tab, a look at the screen at 1130×890, the file itself.
2. **Run it now, fully.** Not the run from an hour ago, not part of it.
3. **Read the whole output.** Exit code, number of failures, the line that matters.
4. **Write what it showed** into the checklist: what you ran and the result, in plain words. Not confirmed — `done: false` and say what is left.

## What counts as proof

| Claim | Proof | Not enough |
|---|---|---|
| Self-test passes | `npm run selftest` now: N of N | an earlier run, "should pass" |
| The screen looks right | a screenshot in a background tab | "the code is right" |
| The breakage is fixed | the original symptom is gone | "I changed the code" |
| A helper finished | its `git diff`, read by you, and its check rerun | the helper's report says "done" |
| The person's request is met | each of their words checked against the result | "tests pass" |

## Stop words

«наверно», «должно работать», «скорее всего», «по идее», "should work", "probably". They mean the check was not run. Ekran refuses `done` while a checklist item marked done has such words: run the check and write what it showed. «похоже», «вроде», "seems to" are the same warning, even though Ekran lets them through.

## Don't

- Say «готово», «отлично», «всё работает» before the check.
- Commit or close the bubble right after a helper's "done" without reading its diff.
- Check part and claim the whole.
