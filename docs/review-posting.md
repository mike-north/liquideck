# One pending specialist review

API, teaching and design reviews keep their own criteria and verdicts. They
record into `scratch/pr-review/pr-<n>/work` for one pull request and head, then
use the code-review plugin to merge and post **once**. Code review is unchanged:
its work areas and findings are not cleared or imported by this procedure.

## Select the complete set before recording

Run the specialist skills sequentially, with API capture first when required,
then teaching/design capture. The runner reads the current PR head before and
after gathering both packets:

```bash
gh pr view <n> --repo mike-north/liquideck --json headRefOid
```

Gather with `scripts/api-review/material.ts` and
`scripts/teaching-design-review/material.ts`, keeping packets in their existing
material directories. Both head reads and every nonempty packet must agree;
a difference requires fresh material. A nothing-to-review packet excludes its
scope rather than supplying a head. This lets an API-only or teaching-only
change use the same procedure without inventing an empty review.
Use the teaching/design skill's research-selection rule to read candidate
proposals. Select `api-reviewer` for changed API reports, `teaching-reviewer` for
any deck-kit change and `design-reviewer` for a changed research proposal.

Before the first reviewer records, write `scratch/pr-review/pr-<n>/required.json`
with the exact head and selected ids, for example:

```json
{"headSha":"<full head SHA>","reviewers":["api-reviewer","teaching-reviewer","design-reviewer"]}
```

Include only applicable ids; save the selection reasons beside it. No applicable
reviewers means nothing to review. If an area already exists at the same head,
reuse its selection and completed reviews; do not silently drop a required
reviewer or erase another reviewer's findings. A changed selection needs an
explicit correction supported by the material, not a new interpretation of old
findings.

## Initialize the shared area

Both skills use the same area. Run the following from the original repository
root, with `SCRIPTS` locating the plugin and `WORKTREE` a clean checkout matching
the material. Set `HEAD_SHA` to the full material head. Before using an existing
state, validate its JSON and its PR, repository and worktree identity. An invalid
or unexplained state is a stop, not permission to delete it. If an earlier post
was blocked, archive its complete PR area as described below before initializing
again; its posting files must remain available with that head.

```bash
set -eu
: "${HEAD_SHA:?Set HEAD_SHA to the full material head}"
AREA="scratch/pr-review/pr-<n>/work"
if [ -e "$AREA" ] && [ ! -f "$AREA/state.json" ]; then
  printf '%s\n' "Work area exists without state.json; preserve it for inspection." >&2
  exit 1
fi
if [ -f "$AREA/state.json" ]; then
  jq -e --argjson pr <n> '.pr == $pr and .repo == "mike-north/liquideck" and (.headSha | test("^[0-9a-f]{40}$")) and (.worktree | type == "string")' "$AREA/state.json" > /dev/null
fi
if [ ! -f "$AREA/state.json" ] || [ "$(jq -r .headSha "$AREA/state.json")" != "$HEAD_SHA" ]; then
  if [ -f "$AREA/state.json" ]; then
    node "$SCRIPTS/review-cleanup.mjs" --work-area "$AREA"
  fi
  rm -rf "$AREA"
  node "$SCRIPTS/review-init.mjs" --work-area "$AREA" --worktree "$WORKTREE" --repo mike-north/liquideck --pr <n>
fi
WORKTREE=$(jq -r .worktree "$AREA/state.json")
```

Execute the conditional as one operation, stopping on any failed command. Only
a missing state or a different head enters it, before the first reviewer records.
On the same head, reuse `state.json` and every reviewer's SARIF file. The later
skill does not initialize or clear again. Use the state's worktree as assigned
above and check its `git status --porcelain` and `git rev-parse HEAD` before
dispatch; the former must be empty and the latter must match the material.
Never override the initializer's head.
Run these skills sequentially so initialization cannot race another recorder.

Keep each completed raw log and its verdict. If that reviewer already has one
complete review at this head, skip that reviewer in either skill's dispatch
step and reuse it rather than appending a second verdict. Validate that its log
contains exactly one verdict with that reviewer's rule id. More than one verdict
is inconsistent input: stop and report it.
An interrupted log with no verdict needs a complete retry, not an append to its
partial SARIF file. Keep snapshot refs after posting so a completed same-head
review can still reuse the area; cleanup happens when a previous head is retired.
Material, posting receipts and Markdown live outside `work`.

### Retry an interrupted review at the same head

Gather fresh material for every required reviewer again and verify the PR still
has the same head. Confirm the worktree is clean at that head. Preserve the
whole partial area in a unique archive, then initialize an empty area:

```bash
set -eu
: "${HEAD_SHA:?Set HEAD_SHA to the full material head}"
AREA="scratch/pr-review/pr-<n>/work"
ARCHIVE=$(mktemp -d scratch/pr-review/pr-<n>/interrupted.XXXXXX)
mv "$AREA" "$ARCHIVE/work"
node "$SCRIPTS/review-init.mjs" --work-area "$AREA" --worktree "$WORKTREE" --repo mike-north/liquideck --pr <n>
```

Run every required reviewer again, including ones that finished before the
interruption, with the fresh material and no earlier findings. Retain the
archive; do not copy its partial logs into the new area. Update the required
reviewer list from that material before recording. If the head changed instead,
use the new-head procedure above. This retry preserves the interrupted evidence
while avoiding duplicate findings or verdicts at the same head.

## Complete every applicable review, then compare findings

Finish steps 1–4 of each required skill before posting, using the shared area.
When the API skill runs first, continue the teaching/design capture steps for
any selected reviewers, or resume with that skill later. Do not run a second
posting step inside the capture steps. If a verdict is missing, report incomplete
and save the partial findings; never infer clean from an absent reviewer.

```bash
node "$SCRIPTS/merge-findings.mjs" --work-area scratch/pr-review/pr-<n>/work -o scratch/pr-review/pr-<n>/merged.sarif.json
node scripts/teaching-design-review/prepare-post.ts --work-area scratch/pr-review/pr-<n>/work --required scratch/pr-review/pr-<n>/required.json --merged scratch/pr-review/pr-<n>/merged.sarif.json --out scratch/pr-review/pr-<n>/post.sarif.json > scratch/pr-review/pr-<n>/counts.json
node "$SCRIPTS/render-review.mjs" --sarif scratch/pr-review/pr-<n>/post.sarif.json --format markdown > scratch/pr-review/pr-<n>/review.md
```

Run each separately and stop on failure. The preparation command validates all
raw logs and their explicit verdicts at head. Its `rawCount` is the sum across
reviewers' SARIF files in `work/findings/`; `mergedCount` is the plugin merge's
count before adding the posting note. The preparation also compares the sets of
finding ids and reports `missingFindingIds`: a new synthetic result can replace
a lost finding without changing the count. Check `counts.json` before every post.
If counts differ or any raw id is absent, `post.sarif.json` puts a compact raw
index in a PR-scoped body appendix. Every raw id has a severity, source location
(or pull-request-wide scope) and a title from its first sentence, capped at 120
characters. Ids missing from the merge are marked explicitly. Full raw logs,
including every field, are saved in `raw-findings.json` beside the posting
payload. The posted index refers to the review's records without local paths.
Neither original logs nor the plugin's merged file are edited.

The posting note includes `<!-- code-review:v1 finding:pr-review-pipeline part:1/1 -->`
so the poster recognises the consolidated review body as pipeline-owned. Counts
include verdict records; merge readiness uses **each raw reviewer's** verdict,
not a deduplicated summary or the draft's submission state. The coverage note
lists each reviewer's actual verdict too, so the poster's computed headline
cannot stand in for those individual results.

## Check the pending summary and let the poster check comments

Immediately before each live post, after inspecting the dry run below, read the
head and pending reviews through porcelain:

```bash
gh pr view <n> --repo mike-north/liquideck --json headRefOid,reviews > scratch/pr-review/pr-<n>/pending.json
```

A failed porcelain read, missing fields, 100 returned reviews, multiple pending
entries or a head mismatch stops this attempt. Inspect `PENDING` entries for the
`<!-- code-review:v1` body marker. A foreign pending review stops the post when
its body has no marker: save `review.md` and `post.sarif.json`, tell the supervisor
and archive the area below. If no review is pending, proceed to the normal poster.

GitHub allows one pending review per user on a pull request. Code review uses
the same ownership marker, so that marker alone does not identify a specialist
draft. The specialist draft also carries the `pr-review-pipeline` posting note.
A marked draft without that note is a pending code-review draft: stop, preserve
the findings and tell the supervisor before comparing any summaries.

For a specialist draft, compare its body with the body of our last successful
post in `last-successful-post.json`. The command below requires the receipt's
`reviewId` to match the pending review's `id` and its `headSha` to be exactly
40 lowercase hexadecimal characters. A missing receipt, mismatched id or invalid
SHA stops the post; do not invent a baseline from the new findings. The receipt
may name the previous head because that is the draft being replaced. Extract
both bodies as strings, retaining whitespace and the one output newline added
by raw extraction:

```bash
set -eu
PR_AREA="scratch/pr-review/pr-<n>"
jq -e '
  [.reviews[] | select(.state == "PENDING")] |
  if length != 1 then error("Expected one pending review")
  elif (.[0].body | type) != "string" or (.[0].body | contains("<!-- code-review:v1") | not)
  then error("Foreign pending review; keep the findings and tell the supervisor.")
  elif (.[0].body | contains("<!-- code-review:v1 finding:pr-review-pipeline part:1/1 -->") | not)
  then error("Pending code-review draft; keep the findings and tell the supervisor.")
  else true end' "$PR_AREA/pending.json" > /dev/null
if [ ! -f "$PR_AREA/last-successful-post.json" ]; then
  printf '%s\n' "Missing saved receipt: $PR_AREA/last-successful-post.json; stop before posting." >&2
  exit 1
fi
jq -e --slurpfile pending "$PR_AREA/pending.json" '
  ($pending[0].reviews | map(select(.state == "PENDING")) | .[0]) as $draft |
  if (.reviewId | type) != "string" or .reviewId != $draft.id
  then error("Saved receipt reviewId does not match the pending review")
  elif (.headSha | type) != "string"
  then error("Saved receipt headSha must be a full lowercase commit SHA")
  elif (.headSha | length) != 40 or (.headSha | test("^[0-9a-f]{40}$") | not)
  then error("Saved receipt headSha must be a full lowercase commit SHA")
  else true end' "$PR_AREA/last-successful-post.json" > /dev/null
jq -er '.body | select(type == "string")' "$PR_AREA/last-successful-post.json" > "$PR_AREA/saved-body.md"
jq -er '.reviews[] | select(.state == "PENDING") | .body | select(type == "string")' "$PR_AREA/pending.json" > "$PR_AREA/pending-body.md"
node --input-type=module - "$PR_AREA/saved-body.md" "$PR_AREA/pending-body.md" <<'COMPARE_BODY'
import { readFileSync } from "node:fs";

// Remove only transport line endings and the one output newline, preserving edits.
const normalizeBody = (body) => body.replace(/\r\n/g, "\n").replace(/\n$/, "");
const saved = normalizeBody(readFileSync(process.argv[2], "utf8"));
const pending = normalizeBody(readFileSync(process.argv[3], "utf8"));
if (saved !== pending) {
  console.error("Pending summary changed; keep the findings and tell the supervisor.");
  process.exit(1);
}
COMPARE_BODY
```

Compare after normalizing line endings and that one trailing newline, nothing
else. Any difference stops the post: preserve the findings as files, tell the
supervisor and archive the area before any later initialization. Do not render
new findings as the baseline for the earlier draft.

The plugin's `isPendingReviewFullyOurs` requires the marker in the review body
and **every inline comment**. Its marked draft is replaceable normally, including
at a new head, after the summary comparison passes. An added unmarked comment
or a removed marker makes the poster exit 6 without replacing that review.
On exit 6, stop, preserve and archive the files below, and tell the supervisor;
no other post is made. An edit inside a pipeline inline comment that keeps the
marker is not detected. To keep a draft from being replaced, change its summary
in any way, or add a comment. These checks use the latest porcelain read and the
poster's mutation-time marker check; if anything intervenes, repeat the read
and summary comparison.

Code review's own poster replaces a marked specialist draft without this summary
check when its body and every inline comment still carry the shared marker.
Summary edits alone therefore protect a draft only in this specialist posting
procedure. Code review's operation is unchanged. No override flag is part of
this procedure.

### Archive a blocked post

After an exit 6 or a stopped summary comparison, preserve the complete PR area
before any later initialization. This includes the work area, required list,
posting files, body receipts and logs. Use the stopped area's head, not a later
PR head, in a unique sibling archive:

```bash
set -eu
PR_AREA="scratch/pr-review/pr-<n>"
BLOCKED_HEAD=$(jq -er '.headSha | select(test("^[0-9a-f]{40}$"))' "$PR_AREA/work/state.json")
ARCHIVE=$(mktemp -d "scratch/pr-review/pr-<n>-blocked-${BLOCKED_HEAD}.XXXXXX")
mv "$PR_AREA" "$ARCHIVE/review"
```

Retain the archive and snapshot refs, and report its path to the supervisor.
Do not delete it or copy partial logs back. A later attempt gathers fresh
material, selects all required reviewers and initializes a new area; the
same-head retry's complete rerun rule applies here too. If archiving fails,
stop without initializing or clearing anything.

## Post once and retain the receipt

First dry-run the prepared SARIF, capturing the status without letting exit 3
terminate the procedure:

```bash
set -eu
DRY_RUN_EXIT=0
if node "$SCRIPTS/post-review.mjs" --sarif scratch/pr-review/pr-<n>/post.sarif.json --repo mike-north/liquideck --pr <n> --dry-run > scratch/pr-review/pr-<n>/plan.json; then
  DRY_RUN_EXIT=0
else
  DRY_RUN_EXIT=$?
fi
case "$DRY_RUN_EXIT" in
  0|3)
    if ! jq -es 'length == 1 and (.[0].mode == "dry-run") and (.[0].demotions | type == "array")' scratch/pr-review/pr-<n>/plan.json > /dev/null; then
      printf '%s\n' "Missing or invalid dry-run plan; keep the output and stop before posting." >&2
      exit 1
    fi
    jq '.demotions' scratch/pr-review/pr-<n>/plan.json
    ;;
  *) exit "$DRY_RUN_EXIT" ;;
esac
```

Exit 3 can also be a validation error that prints no plan. For exits 0 and 3,
the command requires one JSON plan with `mode == "dry-run"` and an array of
`demotions`; empty, malformed or other output stops before posting.
On dry-run exit 3, read the plan's `demotions`, note them and continue to the live
post only after that check passes. The normal poster retains those findings in
the body's "Not posted inline" section; a symbol's unchanged head line need not
block the API review. Inspect the full plan and record the demotions beside it.
Exit 4 requires a new head's fresh material and reviews; exit 5 is a partial-post
stop; exit 6 is a foreign-draft stop and archive. Unexpected command or validation
failures also stop the attempt.

Before every live post, run the required offline length check on that dry-run
plan and stop on any failure:

```bash
node scripts/teaching-design-review/check-post-length.ts --plan scratch/pr-review/pr-<n>/plan.json > scratch/pr-review/pr-<n>/lengths.json
```

The plan exposes the exact `body` and `threads[].body` strings the poster sends,
including demotions, fix text and ownership markers. The check accepts at most
65,536 characters in the review body and in each inline comment. It counts
UTF-16 units conservatively for non-BMP text and preserves all whitespace.
Missing or malformed bodies stop the attempt too. A failed check preserves the
pending draft: keep the posting files and report the failure before invoking
the live poster, which deletes an earlier owned draft before creating its
replacement. Do not truncate ids or bypass the check. Re-run the dry run and
length check if the SARIF, plugin, worktree or PR diff changes; the plan must
describe the exact attempt being posted.

If `post.sarif.json` equals the saved `previous-post.sarif.json` at the same head,
report the existing completed review instead of posting the same results twice.
If an earlier post was submitted, that does not require a second draft either.
Otherwise perform the summary and ownership checks above immediately before this
single normal posting call:

```bash
node "$SCRIPTS/post-review.mjs" --sarif scratch/pr-review/pr-<n>/post.sarif.json --repo mike-north/liquideck --pr <n> > scratch/pr-review/pr-<n>/posted.json
```

Save the posted body only after an entirely successful post. Read it back through
porcelain and require exactly one marked pending review at the posted head:

```bash
set -eu
: "${HEAD_SHA:?Set HEAD_SHA to the full material head}"
PR_AREA="scratch/pr-review/pr-<n>"
gh pr view <n> --repo mike-north/liquideck --json headRefOid,reviews > "$PR_AREA/pending-after-post.json"
jq -e --arg head "$HEAD_SHA" '
  if .headRefOid != $head or (.reviews | length) >= 100 then error("Head or review list changed")
  else [.reviews[] | select(.state == "PENDING")] |
    if length != 1 then error("Expected one pending review")
    else .[0] |
      if (.id | type) != "string" or (.body | type) != "string" or (.body | contains("<!-- code-review:v1") | not)
      then error("Missing posted review identity or marker")
      else {headSha: $head, reviewId: .id, body: .body} end
    end
  end' "$PR_AREA/pending-after-post.json" > "$PR_AREA/posted-${HEAD_SHA}.json.tmp"
mv "$PR_AREA/posted-${HEAD_SHA}.json.tmp" "$PR_AREA/posted-${HEAD_SHA}.json"
cp "$PR_AREA/posted-${HEAD_SHA}.json" "$PR_AREA/last-successful-post.json"
cp "$PR_AREA/post.sarif.json" "$PR_AREA/previous-post.sarif.json"
```

Keep each head's body receipt. A partial post or failed readback preserves the
old successful receipt and stops for inspection; never label the new attempt
complete or automatically retry it. The poster verifies the head and marker
ownership at mutation time. Never submit the pending review, approve, set a
status or post through another route. No failure authorizes deleting a human
draft or silently dropping findings; never prime reviewers with earlier findings.
Draft handling is a posting boundary, not an extra merge gate.

## Merge readiness

Every applicable API, teaching and design verdict must be **clean at the current
head**, and CI must be green. A pending review may remain pending at merge.
The project owner submits drafts after reading them; draft submission does not hold up the
review pipeline or sign-off. A missing or changes-requested verdict is not clean.
Code review and its existing requirements are unchanged.

## Check posting preparation

The real-renderer regression uses the installed plugin selected by
`CODE_REVIEW_SCRIPTS`, the directory containing `render-review.mjs`. It never
searches a contributor's home. Include it with the same `SCRIPTS` directory the
review runner uses and an absolute temporary HOME:

```bash
HOME="$CHECK_HOME" CODE_REVIEW_SCRIPTS="$SCRIPTS" pnpm vitest run scripts/teaching-design-review scripts/api-review
```

When that environment variable is absent, only the installed-renderer case is
explicitly skipped; the offline preparation and instruction tests still run.
