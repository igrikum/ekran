---
name: plan-steps
description: Write the plan of a big task (weight 3+, longer than half an hour) before `ekran plan`, and work by it after «Одобрить». Every step says what changes and how it will be checked. Triggers: «план», «спланируй», «одобрить план», «большая задача», "plan", "write a plan".
---

# A plan by steps

Adapted for Ekran from `writing-plans` in [obra/superpowers](https://github.com/obra/superpowers) (MIT, Jesse Vincent; license in `docs/third-party/superpowers-LICENSE.txt`).

A plan has two layers:

- **For the person** — `ekran plan <bubble> "step" … --risk "…" --scene <file.html>`: up to seven steps in plain words, the risk line and a scene of how it will look. Read in ten seconds.
- **For you and helpers** — inside each step, what a fresh helper needs to do it without this conversation: which files, which commands, how to check the step.

## Before writing

- Read the person's words, the bubble's report and the code you will touch. Don't plan from memory.
- Independent parts with their own result — separate bubbles or `ekran goal`, not one long plan.
- Nothing the person did not ask for (no "while we are here").

## Each step

Write it as `"What the person gets — what changes (files); check: how"`. Ekran shows the part before « — » as the step and the rest as its details.

- One result per step, small enough to check on its own.
- The check is concrete: a command and what it must print, a screen to look at, a self-test case.
- No empty words: not "add error handling", but which error and what happens then.
- Steps that touch the same files go one after another; the others may go to helpers in parallel (memo `helper-per-step`).

## Before «Одобрить»

Reread the plan as a reviewer: compare it with the person's words and rules, find the weak spot (what may break, what is forgotten, where the person must answer). That is the `--risk` line.

## After «Одобрить»

- Work step by step. A step is done when its check passed — then tick it in the report (the plan's timeline item `"state": "done"` via `ekran report <bubble> <file>` with `"edit"`).
- The plan turns out wrong — say so in the bubble and propose a new plan; don't quietly do something else.
- At the end `ekran finish` refuses an unticked plan: `--plan-done` only if every step was really done, otherwise `--plan-left "what and why"`.
