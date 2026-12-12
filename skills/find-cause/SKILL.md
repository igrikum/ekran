---
name: find-cause
description: Find and prove the real cause of a breakage before fixing it. Use before proposing any fix — an error, a failed self-check, a red «Сломалось: проверки не проходят» bubble, a test that fails, something that "stopped working". Triggers: «сломалось», «не работает», «ошибка», «сбой», «почини», «баг», "bug", "broken", "fails", "error".
---

# Find the cause before fixing

Adapted for Ekran from `systematic-debugging` in [obra/superpowers](https://github.com/obra/superpowers) (MIT, Jesse Vincent; license in `docs/third-party/superpowers-LICENSE.txt`).

**Rule: no fix until the cause is proven.** A fix for a guess is a patch: the problem comes back somewhere else, and the person sees the same breakage again.

The bubble shows which step you are on: run `ekran memo <bubble> --step N` (in the Ekran folder itself: `node screen/tools/screen.mjs memo …`) in the same Bash call as the step's work.

## 1. Read and reproduce

- Read the whole error and the whole output, not the first line. Note file names, line numbers, codes.
- Make it fail again on purpose. Cannot reproduce it — gather more evidence, do not guess.
- Look at what changed lately: `git log -5 --stat`, `git diff`, the bubble's history (`ekran show <bubble>`).

## 2. Compare with what works

- Find a similar place that works: another project, an older version, the same command on other data. List every difference, even the ones that "can't matter".
- In a chain (hook → command → data → screen), check at each link where the right value turns wrong. Fix at that link, not where the symptom shows.

## 3. One guess, one check

- Write the guess in one sentence: "X breaks because Y".
- Change one thing to test it. Not confirmed — undo the test change and make a new guess. Never pile fixes on top of each other.
- Don't know — say so in the bubble. Don't pretend.

## 4. Fix and prove

- First a check that catches this breakage (a self-test case, a command that shows it), and see it fail.
- Then one fix at the cause. Run the check again and the whole self-test (`npm run selftest` in the Ekran folder).
- **Three fixes failed — stop.** The design is wrong, not the details. Write that in the bubble and ask with a `needs` question before a fourth try.

## A failed self-check of Ekran (red bubble «Сломалось: проверки не проходят»)

1. Read in the bubble what failed: commands, data or pages, and how many minutes the check took.
2. Run `ekran selfcheck` again. It passes — a one-off failure: find its cause (the computer slept, heavy work nearby, a page did not load in time) and name it.
3. The same failure a second time, or in another project — a bug in the program. In a project do not edit the shelf code: `ekran feedback "…" --kind error` to the developer.
4. In the Ekran folder — find the cause by the steps above, fix, `npm run selftest`, local commit.
5. Never leave the bubble at «I am fixing it»: `done` or `waiting` with a question.

Known cases: the same failure twice in a day was analysed from scratch although the cause was already known; a check hung for 12 minutes on a large report because of headless Chrome.

## Stop and go back to step 1 when you think

- "Quick fix for now, look later"
- "It's probably X, let me change it"
- "Let me change several things and run the tests"
- "I don't fully understand, but this might work"

## In the report

The cause in one sentence, how it was proven, the fix, and the checklist «Что проверено и как». A picture of the broken link in the chain, if it helps.
