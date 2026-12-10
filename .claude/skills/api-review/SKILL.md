---
name: api-review
description: Review public API changes in pull requests that change an API report (packages/*/etc/*.api.md). Findings must be available to the project owner before sign-off; the review does not approve the change.
user-invocable: true
---

# API review

Public API changes require review, with findings combined with applicable teaching and design findings in a **pending** GitHub review. The pending review must be visible to the project owner: post from the owner's account, or tell the owner where to find it. The project owner may submit it as a comment or change request, or discard it. The review does not approve, merge or set a status; sign-off remains separate. `docs/api-review.md` explains the design.

Argument: the pull request number. `--dry-run` reviews and prints the Markdown without posting.

## 1. Gather the material

```bash
mkdir -p scratch/api-review/pr-<n>
node scripts/api-review/material.ts --pr <n> > scratch/api-review/pr-<n>/material.md
```

If the output is the single line `api-review: #<n> changes no API report; nothing to review.`, stop and report that: the reviewer has nothing to do and the pull request needs no API approval.

## 2. Decide how findings get posted

Findings are posted only through the `code-review` plugin's poster, never with `gh api` or any hand-made request. Locate the plugin's scripts:

```bash
SCRIPTS=$(ls -d ~/.claude/plugins/cache/*/code-review/*/skills/review/scripts 2>/dev/null | sort -V | tail -1)
```

- Found, and not `--dry-run`: **record mode**. Continue with step 3.
- Not found, or `--dry-run`: **dry-run mode**. Skip to step 4 and, at the end, save the reviewer's Markdown to `scratch/api-review/pr-<n>/review.md` and show it. Tell the maintainer or the supervisor that it was not posted and why. Do not post it another way.

## 3. Record mode: join the shared area at head

Obtain a clean checkout at the material's head before initializing its review area:

```bash
WORKSPACE=$(ls -d ~/.claude/plugins/cache/*/code-review/*/skills/workspace/scripts | sort -V | tail -1)
WORKTREE=$(bash "$WORKSPACE/worktree.sh" for-pr <n>)
```

Verify its head, then follow `docs/review-posting.md` to select all applicable
specialists and initialize `scratch/pr-review/pr-<n>/work`. Reuse the same-head
area and every other reviewer's completed findings, including when API review
runs after teaching or design. Follow the shared archive-and-retry procedure
for an interrupted review rather than appending to partial logs.

The shared procedure compares the initializer's head with the material and owns
cleanup of the previous head. If no clean matching checkout is available, use
dry-run mode and read committed objects instead. The API reviewer needs no
install: its review remains read-only. Run the specialist skills sequentially.

## 4. Dispatch the reviewer

In record mode, inspect `findings/api-reviewer.sarif.json` in the validated
same-head area before dispatch. If it holds exactly one verdict (`api-verdict`),
skip that reviewer and reuse its complete log and saved Markdown; do not append
another verdict. With more than one verdict, stop and report inconsistent
records. A log without a verdict uses the shared interrupted-review retry,
which archives the area and reruns every required reviewer with fresh material.
Only dispatch when no log exists in the initialized area. Dry-run mode has no
recorded log to reuse.

When dispatch is needed, spawn the `api-reviewer` agent with a prompt of this
shape (fill every placeholder):

> Review the public API change of pull request <n> as `.claude/agents/api-reviewer.md` describes.
> Material: `<absolute path to material.md>`. Repository root at the pull request's head: `<WORKTREE in record mode, or this checkout if its tree matches the head>`.
> Mode: `record` with scripts directory `<SCRIPTS>`, work area `<absolute path to scratch/pr-review/pr-<n>/work>`, reviewer id `api-reviewer` (or: Mode: `dry-run`).
> Answer with the Markdown the agent definition ends with.

Dispatch one reviewer, sequentially; it records findings into the work area as it goes.

## 5. Record mode: one combined post

Follow `docs/review-posting.md` for the single posting step. Complete the capture
steps for any other required reviewers in the same area before merging; when
running the skills separately, save the incomplete result until those reviewers
have recorded their verdicts. Do not post API findings separately.

The shared procedure compares the raw SARIF finding count with the merged count
before posting, and compares their finding-id sets too. If counts differ or an
id is absent, the complete raw list goes in the body. It reads pending reviews,
compares the pending summary with its saved successful body, then relies on the
normal poster's marker check on the body and every comment.
On exit 6 it keeps the files and informs the supervisor. A pipeline-marked review
may be replaced at a later head. Only the plugin's poster creates that one pending
review; code review's operation is unchanged.

## 6. Report

Report the API verdict and finding counts, plus the combined pipeline result.
Say the review is pending only after a successful post. If another reviewer has
no verdict, report incomplete; if the poster rejects a draft as foreign,
report the saved Markdown/SARIF paths and tell the supervisor. In dry-run mode
say where the API Markdown was saved. Do not substitute a comment for a blocked
post.

Sign-off requires every applicable raw verdict clean at the current head and
CI green. A combined review may remain pending at merge; submission by the maintainer is
not a gate. A push changes the head: gather and review again before sign-off.
