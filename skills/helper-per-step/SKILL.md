---
name: helper-per-step
description: Run an approved plan of a big task (weight 3+) step by step through fresh helpers (subagents), checking each one's work before the next step. Not for small tasks. Triggers: «помощники», «раздай помощникам», «параллельно», «план одобрен», "subagents", "dispatch helpers".
---

# A helper per step

Adapted for Ekran from `subagent-driven-development` in [obra/superpowers](https://github.com/obra/superpowers) (MIT, Jesse Vincent; license in `docs/third-party/superpowers-LICENSE.txt`).

**Why:** a long conversation gets confused; a fresh helper sees only its step and does it cleanly. **Cost:** each helper reads the project anew and spends limits. So only for big tasks (weight 3+); a step of a few lines you do yourself.

## The loop, for every step of the plan

1. **Brief.** `ekran focus <bubble>`. Give the helper: the goal of the step, the files, what not to touch, how to check the step, what to bring back (what changed and the check's output). The brief is all it knows — write it so a newcomer could do it. A plain mechanical step can go to a cheaper model.
2. **Run** the helper (Agent tool).
3. **Check it yourself** (memo `check-before-done`): read the `git diff` of its files, run the step's check. Its "done" is not proof.
4. **Problems** — send them back to the same helper (SendMessage) with the exact place and what is wrong. After two rounds without success do it yourself.
5. **Tick the step** in the plan and go on.

## Order

- Steps that touch the same files, or need the previous step's result, go one after another.
- Independent steps (own files, nothing waits) may run at the same time.
- Other chats may be working in the same folder: before a commit look at `git diff` and commit only your own files.

## At the end

For a big change, one read-only reviewer helper over the whole diff: give it the code and the person's words, not your conclusion, and ask it to find bugs. Fix what is real, then `ekran finish`.
