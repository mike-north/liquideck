> A record of the validation runs of November 2026. "Today's model" is the one [PR 164](https://github.com/mike-north/liquideck/pull/164) deleted, and "v2" is the one it put in its place. Paths under `scratch/` and worktree names refer to where the runs were done; they are not in the repository. The results and grades have since been merged under `scenarios/whole-deck/results/`, and a device session followed, in `findings/08-device-checks.md`; it covers pages and replug, not dial state across a flip or sleep and wake.

# Validating model A: whole-deck builds on today's model and on v2

This compares today's model with v2 ("stores and views", the model this assessment recommends), on the evidence of real builds. The question: when an agent builds Mike's whole deck from one written ask, does v2 deliver more of the ask, in code that states more intent?

## Result

v2 wins on both measures, by a wide margin, in both JSX and object form.

- **More of the ask is delivered:**
  - 94.5–96.5% of 255 checklist items on v2;
  - 83.9–86.7% on today's model.
- **More of the code states intent:**
  - 83.0–86.0% of presentation, state and layout lines on v2;
  - 53.0–58.5% on today's model.
- **The code is smaller:** presentation, state and layout take 696–866 lines on v2, against 1,213–1,656 on today's model.
- **JSX and object form are within the noise of each other.**
- **The reading test doesn't separate the two models.** It scores 90–96% on both.

Framework limits caused 23–37 of today's misses per build, and 1–2 of v2's. The misses left on v2 are mostly the builder's own choices.

| Build     | Model       | Delivered (of 255) | Intent share | With sources | Presentation lines | Reading test (of 70) |
| --------- | ----------- | -----------------: | -----------: | -----------: | -----------------: | -------------------: |
| scale-01  | today       |        214 (83.9%) |        58.5% |        70.2% |              1,213 |           66 (94.3%) |
| scale-02  | today       |        221 (86.7%) |        53.0% |        60.8% |              1,656 |           66 (94.3%) |
| wd-jsx-01 | v2, JSX     |        245 (96.1%) |        85.4% |        91.1% |                737 |           66 (94.3%) |
| wd-jsx-03 | v2, JSX     |        241 (94.5%) |        83.0% |        88.8% |                866 |           67 (95.7%) |
| wd-obj-01 | v2, objects |        245 (96.1%) |        86.0% |        92.1% |                724 |           63 (90.0%) |
| wd-obj-02 | v2, objects |        246 (96.5%) |        85.6% |        91.9% |                696 |           66 (94.3%) |

Two more builds stopped before writing their keys, and are not in the table:

- **scale-03** (today's model);
- **wd-jsx-02** (v2, JSX).

Both builders handed the keys to a sub-agent and ended their turn while it was still working. In wd-jsx-02, that sub-agent's shell calls were also denied partway through. The eval runs every sub-agent without a person who could approve a prompt. Neither stop has to do with the model, and the protocol's two turns gave neither build another chance. A third JSX build, wd-jsx-03, was run in place of wd-jsx-02.

## How each number was made

- **The ask.** It's the same 40,000-character ask for every build: two pages of keys, six dials and the strip. It's in `docs/research/paradigm/whole-deck-ask.md`.
- **The builds.**
  - **The builder:** a fresh Sonnet 5.5 session, given only its arm's deck kit.
  - **The two turns:** the ask, then "Please carry on and finish all of it." Nothing else is said.
  - **The v2 framework:** the headless spike on `claude/model-a-spike`, at ab6b5c8.
  - **The eval harness:** `claude/model-a-evals`.
- **Delivered.**
  - One blind grader per build, on the 255-item checklist, following a written protocol.
  - On scale-01, two graders agreed on 97.3% of items.
  - Graders can tell which model a build uses, because the code shows it.
- **Intent share.**
  - One agent measured every build against one rulebook.
  - It was calibrated on scale-01, within 1 point of the study's first count.
  - Its v2 rules were written from the contract before the agent saw any v2 build, and no rule was added after.
- **Reading test.**
  - A fresh reader answers 22 questions from the code alone, and is scored against each build's own truth.
  - It was scored by one grader under a strict rule. A second grader hasn't spot-checked it.

## What the builds show

- **Today's model can reach a high delivered count only by going around itself.** scale-02 delivered more than scale-01 by routing pages, Night mode, meeting mode, the shared timer and the dial's chosen light through one module-level record. Its intent share fell to 53%.
- **v2's plumbing is small, and it's a different kind.**
  - **Mostly types:** most of what's left is types the checker needs: `Message<T>`, casts, `as const` and props types.
  - **Then names:** the role list and the `name:` fields. These are the one kind of plumbing that grows compared with today's model.
  - **Few workarounds:** workarounds for framework limits fall from 183–368 lines to 16–30.
- **The workarounds left on v2 are the same in every build:**
  - each dial ends its own timeline;
  - touch messages keep a derived idle value fresh.

  Both are candidates for the next design pass. So is the hand-rolled word wrap in two builds, where the framework's own word wrap would do.

- **The reading test is near its ceiling.** A capable reader can work through today's plumbing given time, so v2's gain is in what gets built, and in how much code it takes.

## What this doesn't show

- **The device.**
  - Everything ran headless, on the spike's test deck.
  - The architecture review (`architecture-review.md`) names two pieces the runtime still needs before a real device: a way to learn that the device flipped a page, and a contract that tells a surface what changed.
  - The hardware session is still to come: pages, dial state across a page flip, replug, and sleep and wake.
- **Small samples.** There are two finished builds per model and arm. The gaps are much larger than the spread inside either model, but n is small.
- **OmniFocus counts on v2.**
  - These were run as a smaller check, of-jsx-02 and of-obj-02, under the runs 06–08 protocol.
  - **of-obj-02:** it passed the keys check, and got 7 of 8 predictions right.
  - **of-jsx-02:** the builder labelled the due-soon key "DUE 3D", so the scenario couldn't find it. It got 6 of 6 of the predictions that could be scored.
  - Intent share wasn't measured on these two.

## Where everything is

- **The grades and summaries:** copied into `scenarios/whole-deck/results/grades/` on `claude/model-a-evals`. The graders' summaries are local, in the `paradigm-scale-deck` worktree's `scratch/grades/`.
- **Intent share:** local, in the `paradigm-scale-deck` worktree's `scratch/intent/`, with the rulebook and a per-line ledger for every build.
- **The results files and the harness:** `claude/model-a-evals`, under `scenarios/whole-deck/results/`.
- **The scoring fixes this run needed:** `scratch/report-evals-harness.md` on that branch.
