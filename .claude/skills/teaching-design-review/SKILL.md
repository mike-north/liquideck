---
name: teaching-design-review
description: Review a pull request that changes deck-kit/ teaching or a docs/research/ proposal. Select the teaching reviewer, the design reviewer or both, and leave one pending review for the project owner. Never approves.
user-invocable: true
---

# Teaching and design review

Argument: a pull request number in `mike-north/liquideck`. `--dry-run` saves
Markdown without posting. This review judges teaching and proposed concepts;
[API review](../api-review/SKILL.md) still covers public API reports with its own criteria; all applicable specialist findings share one pending post.
A clean verdict is not API approval or permission to merge.

## 1. Gather committed material and select

```bash
mkdir -p scratch/teaching-design-review/pr-<n>
node scripts/teaching-design-review/material.ts --pr <n> > scratch/teaching-design-review/pr-<n>/material.md
```

The collector uses the complete local git diff and checks its file count against
the PR's metadata, as the API material collector does. It emits separate deck-kit
and research diffs, teaching paths and deletions, numbered changed files, the
PR description and closing ticket, `BRIEF.md` and every API report at a frozen
head. It never fetches missing commits. If a revision is unavailable, the runner
reads the current base and head SHAs, fetches those objects and repeats step 1:

```bash
gh pr view <n> --repo mike-north/liquideck --json baseRefOid,headRefOid
git fetch --quiet origin <base SHA>
git fetch --quiet origin <head SHA>
```

If network access is prohibited or an object still cannot be read, report that
material is unavailable and stop without a verdict. A command failure never
means there is nothing to review.

When output is exactly
`teaching-design-review: #<n> changes no deck-kit files or surviving research documents; nothing to review.`,
report it and stop. Otherwise read Selection and every research candidate in
full, including the diff, because paths and keywords cannot settle intent:

- Any change under `deck-kit/`, including a deletion or example, selects
  `.claude/agents/teaching-reviewer.md`.
- A new or changed `docs/research/` document selects
  `.claude/agents/design-reviewer.md` when it proposes an API or concept, even
  inside an evidence note. A spelling edit to a proposal still selects it; a
  report of observations with no proposal does not. Save each selection or
  exclusion with the sentence establishing its purpose in `selection.md` beside
  the material. Include an ambiguous candidate so it is reviewed rather than
  silently skipped.
- Select both when both apply. If neither applies after reading, save the
  reasons in `selection.md` and report nothing to review without posting.

Do not send earlier findings or a predicted verdict to a reviewer: each must
discover mistakes from the diff and the head's evidence.

## 2. Choose the recording mode

Locate the installed `code-review` pipeline, which provides the same SARIF form
and pending-review poster as API review:

```bash
SCRIPTS=$(ls -d ~/.claude/plugins/cache/*/code-review/*/skills/review/scripts 2>/dev/null | sort -V | tail -1)
```

With `--dry-run` or no scripts, use dry-run mode. Save each selected reviewer's
Markdown as `teaching-review.md` or `design-review.md` beside the material and
show it in step 6. Skip recording and step 5; never substitute another posting
route. Both modes still need step 3's applicable evidence.

## 3. Prepare the revision and check evidence

Locate the workspace helper for a clean checkout at the material's head:

```bash
WORKSPACE=$(ls -d ~/.claude/plugins/cache/*/code-review/*/skills/workspace/scripts | sort -V | tail -1)
```

If found, run:

```bash
WORKTREE=$(bash "$WORKSPACE/worktree.sh" for-pr <n>)
```

If absent, set `WORKTREE=$(pwd)` in the current repository root. Use that
checkout only if it is clean at the supplied head. In the selected root, check:

```bash
git status --porcelain
git rev-parse HEAD
```

Status must be empty and HEAD must match the material. If the PR moved, gather
again at step 1. If no clean checkout is available, use dry-run mode and read
committed objects with `git show`; record the applicable checks as unavailable.
This prevents checks on another tree from being mistaken for evidence at head.

### Teaching check evidence, in either mode

When teaching is selected and a clean checkout is available, the **runner** runs
the three commands below in that checkout's root; the reviewer never runs them.
Set `REVIEW_DIR` to the absolute directory holding this PR's material, so logs
stay outside the reviewed files. Start with an absolute temporary HOME:

```bash
REVIEW_DIR="<absolute path to scratch/teaching-design-review/pr-<n>>"
CHECK_HOME=$(mktemp -d /tmp/liquideck-review-home.XXXXXX)
mkdir -p "$REVIEW_DIR/checks"
```

If dependencies are absent, the runner first runs
`HOME="$CHECK_HOME" pnpm install --frozen-lockfile` in the clean checkout. If
installation is unavailable or fails, mark all three checks unavailable and
retain that error; do not attempt a different dependency set.

```bash
HOME="$CHECK_HOME" pnpm run build > "$REVIEW_DIR/checks/build.log" 2>&1
HOME="$CHECK_HOME" pnpm run check:deck-kit > "$REVIEW_DIR/checks/deck-kit.log" 2>&1
HOME="$CHECK_HOME" pnpm exec vitest run --project deck-kit-examples > "$REVIEW_DIR/checks/examples.log" 2>&1
```

Run them separately and capture each exit code from the command result. If build
fails, leave the other two unrun because they need built packages. After a
successful build, run both checks even if the first fails. The deck-kit check
compiles and checks quotations and places; the named test project runs
`deck-kit/examples/test/**/*.test.{ts,tsx}` from `vitest.config.ts`. Thus a
quoted excerpt has evidence for both compilation and its asserted behaviour.

Write `checks/receipts.md` with the clean checkout's absolute path, head SHA,
each exact command, its exit code (or why it was unrun), and its log path. Check
status and HEAD again after the commands and include those results. All three
exits must be 0 at the reviewed head for passing teaching evidence. A changed
tracked file, moved head, failed command or absent log invalidates the affected
receipt; do not silently reuse a previous run's logs. Hand the manifest and all
three logs to the teaching reviewer along with the material.

Missing required evidence is an **important** review gap and makes the verdict
**changes requested**. The teaching reviewer names the failed, missing or stale
check and what remains unverified. Design-only review does not require these
receipts for a proposed API; it requires the evidence its proposal cites. An
acknowledged device observation still owed is assessed under `design-unverified`
in the design definition, not mistaken for a claimed test result.

### Join the shared area in record mode

Follow `docs/review-posting.md` to select the complete specialist set and initialize
`scratch/pr-review/pr-<n>/work` once per head. Reuse that area and API findings
already recorded at the same head. The shared procedure owns clearing the old
head before the first reviewer records; this skill never clears another reviewer's
findings. It also owns the one combined posting step. Dry-run mode does not
initialize an area. Keep this skill's material, check receipts and Markdown in
its existing directory outside the shared work area.

## 4. Dispatch each selected reviewer

In record mode, inspect each selected reviewer's log in the validated same-head
area before dispatch: `findings/teaching-reviewer.sarif.json` uses
`teaching-verdict`, and `findings/design-reviewer.sarif.json` uses `design-verdict`.
If the log holds exactly one verdict, skip that reviewer and reuse its complete
log and saved Markdown; do not append another verdict. With more than one verdict,
stop and report inconsistent records. A log without a verdict uses the shared
interrupted-review retry below. Only dispatch reviewers whose logs do not yet
exist in the initialized area. Dry-run mode has no recorded logs to reuse.

Dispatch teaching first, then design, when selected and still needed. Both record
into the same shared area so neither erases the other's findings. Fill this prompt:

> Review <PR number> using `.claude/agents/<teaching-reviewer or design-reviewer>.md`.
> Material: <absolute material path>. Repository: <absolute repository path>.
> Base and immutable head: <material's Base and Head>.
> Scope: <teaching, or selected research paths and selection reasons>.
> Teaching check evidence: <absolute checks/receipts.md and three log paths,
> or why unavailable; not applicable for design-only review>.
> Mode: <dry-run, or record with scripts directory, absolute work area and reviewer id>.
> Return the definition's Markdown. Read more evidence with git show at the
> supplied head, not from another tree.

Use ids `teaching-reviewer` and `design-reviewer`. Save each returned Markdown
outside the work area. If either stops on a revision mismatch and supplies no
verdict, skip step 5 and report the review incomplete in step 6. Do not infer a
clean verdict from an absent record. For an interrupted same-head review, archive the whole partial area as
`docs/review-posting.md` prescribes, re-initialize, and run every required reviewer again
with fresh material, including reviewers that finished before the interruption.
Never append to partial logs or provide earlier findings as hints. API review retains its own responsibility and records alongside these reviewers;
it cannot substitute for either selected review.

## 5. Record mode only: one combined post

Follow `docs/review-posting.md` after every applicable specialist has recorded
an explicit verdict in the shared area. Complete API capture too when required,
or preserve an incomplete result until the separate API skill has recorded.
Post once, never once per skill. Raw and merged counts and finding-id sets are
compared before every post; if counts differ or an id is absent, the full raw
list is included in the body.

The shared procedure checks pending reviews before posting. A
pipeline-marked draft is replaceable at a new head after its summary matches the
saved successful body. The normal poster checks the
review body and every inline comment; exit 6 stops posting, preserves the files
and tells the supervisor. Neither skill bypasses that ownership check. Code review is unchanged.

## 6. Report the result

If either selected reviewer supplied no verdict, report **incomplete**, naming
the revision mismatch or missing material it reported. Do not post, combine the
partial verdicts into clean, or sign off. A coverage gap that the reviewer could
assess is instead an important finding and a **changes requested** verdict.

Otherwise give each verdict, counts by severity (excluding `teaching-verdict`
and `design-verdict` summary records), selection reasons and missing evidence.
Combined verdict is **changes requested** if either requests changes, otherwise
**clean**. Say where Markdown was saved, whether posting was blocked, or that one
review is pending for the project owner. Neither this skill nor its reviewers approve, edit, merge or set a status.
Sign-off requires every applicable raw verdict clean at the current head and
green CI. A review may remain pending at merge; draft submission is not a gate.
A push invalidates that head's review: gather and review again before merge.

For an offline historical trial, step 1 accepts
`node scripts/teaching-design-review/material.ts --base <revision> --head <revision>`.
Use the current definitions, historical head evidence and dry-run mode. Supply
historical check receipts only when their commands, exits and head are known;
otherwise label them absent under the same coverage rule. A local trial never
posts on a merged PR.
