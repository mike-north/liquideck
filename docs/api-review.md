# API review

How a change to a published package's public API gets its review. The rule is
in `BRIEF.md` (Toolchain): any change to the public API needs the project owner's approval,
or an API-review agent's when one exists, and that reviewer is strict about
naming and documentation. This page is the reviewer.

## What triggers it

A pull request whose diff touches any committed API Extractor report,
`packages/<name>/etc/<name>.api.md`. Those files change only when a package's
public API changes (`pnpm run fix:api-report`), so they are the trigger, not
`src/`.

The supervisor runs the review before signing off such a pull request:

```bash
/api-review <n>
```

`/api-review <n> --dry-run` reviews without posting. The project owner can run either too.
A push to the pull request moves its head, so the review runs again before the
sign-off is repeated.

The deterministic part is a workspace script. It tells the reviewer whether
there is anything to review and lays the material out:

```bash
node scripts/api-review/material.ts --pr <n>
```

prints `api-review: #<n> changes no API report; nothing to review.` when no
report changed, and otherwise one Markdown document: the exported symbols each
report change touches with their line numbers at the head commit, the report
diff, each changed symbol's TSDoc as written in source at head (the declaration the package's `src/index.ts` exports, followed through its re-exports, not a same-named internal one), the pull
request description, the ticket it closes, and every package's full report at
head. `scripts/api-review/api-review.ts` is the parsing, with its tests beside
it; `material.ts` only talks to `gh` and `git`.

## Where it runs, and why

The reviewer is a Claude Code agent (`.claude/agents/api-reviewer.md`) run by
a skill (`.claude/skills/api-review/SKILL.md`) in a Claude Code session on the
supervisor's machine. There is no GitHub Actions workflow for it.

The alternative was a workflow that invokes Claude on every pull request
touching a report. It loses on each of the three counts that mattered:

- **Secrets.** A workflow needs an Anthropic API key (or a Claude OAuth token)
  as a repository secret, billed per run, plus a token with
  `pull-requests: write`. The session needs nothing new: it runs on the Claude
  subscription that already pays for the build agents and the `gh` login the
  supervisor already uses for the sign-off. The repository today has no
  secrets at all, and this keeps it that way.
- **Standing infrastructure.** A workflow is a runner, a secret to rotate, an
  action version to track, and private-repository minutes. The local review uses repository instructions and scripts without another
  hosted runner.
- **How the project owner reads it.** A workflow can only post as the Actions bot, as a
  comment or a submitted review. A pending review created by a bot token is
  visible to nobody but the bot. API findings join one **pending** pipeline review from
  the project owner's own account, inline on report lines where possible and alongside the
  applicable teaching/design findings. It appears in the owner's review panel as a
  drafted review the owner adopts, edits or discards; submission is independent of the
  merge gate. That
  matches how the owner has approved API changes so far: by reading the "Public API
  added" section and the report diff directly.

The cost is that the review is a step the supervisor runs, not something the
repository enforces. The build process (`docs/process.md`) makes it part of
the sign-off, and the supervisor is already the only thing that can sign off,
so the gate is the same one.

## What it checks

Only the public API: the symbols the report diff touches, their shapes, names
and TSDoc. Four questions, each strict:

1. **Naming.** The brief's vocabulary (data, source, action, UI state,
   message, the clock, beat, view, key, dial, container, touch strip, slice,
   page, picture, part, role, style, surface, slot, device facts, scheduler)
   and the patterns the existing API set: `defineX` declares a deck's data
   and wiring, a lower-case factory (`key`, `dial`, `state`) makes a control
   or a piece of UI state, a capitalised part (`Ring`, `Words`) is drawn in
   JSX, `readonly` interfaces for data, `row` and `column` zero-indexed from
   the top left, sizes in device pixels, methods in the domain's voice. A
   synonym for a word the brief already fixed, or an Elgato SDK name for a
   concept the brief names differently, is a finding. "Store" is not a word
   of the model.
2. **TSDoc.** Every exported symbol and every member has a doc comment that
   says what the type cannot: meaning in the deck's terms, units and ranges,
   invariants and what happens on misuse (`@throws`), defaults for optionals,
   `@param` and `@returns` that add something, `@example` where a user project
   would copy the call, and the Phase 1 fact a value comes from. A comment
   that restates the type is a finding.
3. **Leaked internals.** Nothing exported that only the package's own modules
   use; no third-party or implementation type in a public shape (no Vite, no
   Elgato SDK, no DOM type in core); no `any`, `unknown`, index signature or
   mutable field in public data without a reason in the TSDoc; no class where
   an interface plus `createX` is the pattern.
4. **Nothing ahead of need.** Every added symbol, member, parameter, option
   and union member traces to the ticket the pull request closes or to its
   proving test. An option nobody passes or an event kind nothing produces is
   a finding that names the ticket text it fails to match.

A removed or changed symbol is a breaking change for user projects; the pull
request must say why and carry a changeset.

Severities are `critical`, `important` and `suggestion`. The verdict is
**changes requested** when any finding is critical or important, otherwise
**clean**. The reviewer never approves: clean means it found nothing the project owner
needs to see before approving.

## What it posts

In record mode the API reviewer records into `scratch/pr-review/pr-<n>/work`,
the same area used by applicable teaching and design reviews. The
[shared posting procedure](review-posting.md) initializes it once per head;
a later skill reuses the area rather than clearing another reviewer's findings.
The API review's scope, criteria and verdict are unchanged. Code review is
unchanged too.

Once every applicable specialist has recorded a verdict, their findings go
through the `code-review` plugin's merger and poster **once**, leaving one
pending review. Before every post, compare the raw count across reviewer SARIF
files with the merged count, and compare their finding-id sets too. If counts
differ or an id is absent, include the complete raw list in the body so different
findings on the same line are not lost.

Run the specialist skills sequentially. Read pending reviews before posting,
then use the normal poster. It permits replacement when the review body and
every inline comment carry its marker. Otherwise exit 6 stops the post: keep
the findings as a file and inform the supervisor.

Before each specialist live post, stop for a pending code-review draft, which
shares the ownership marker but lacks the specialist posting note. For a
specialist draft, validate the saved receipt's review id and full lowercase
commit SHA, then compare the pending review's body with the saved body of the
last successful post, normalizing only line endings and the one trailing output
newline. Any difference stops the post: keep the findings as files and
tell the supervisor. Save the posted body per head after every successful post,
as the shared procedure describes.

An edit inside a pipeline inline comment that keeps the marker is not detected.
Within this specialist procedure, to keep a draft from being replaced,
change its summary in any way, or add a comment. Code review's own poster
replaces a marked specialist draft without the summary check when the body and
every inline comment retain its marker. GitHub allows only one pending review
per user on a pull request.

The merge gate is every applicable reviewer's clean verdict at the current head
and green CI. The combined review may still be pending at merge. The project owner submits
it after reading it; submission is not a prerequisite for sign-off.

When the plugin is absent or `--dry-run` is given, the API reviewer's Markdown
stays at `scratch/api-review/pr-<n>/review.md`. Nothing is posted by another route.

## What it never does

- Approve, merge, sign off, or set a commit status.
- Edit source, reports or anything in the checkout.
- Post through `gh api` or a hand-made request.
- Review anything other than the public API change.

## Settings and secrets

None. The reviewer needs a Claude Code session with the `code-review` plugin
installed (for posting) and `gh` signed in as the account that will own the
pending review. Making the review a required status check would mean a
workflow and a secret; it is deliberately not one.
