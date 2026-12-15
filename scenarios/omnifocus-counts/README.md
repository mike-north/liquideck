# omnifocus-counts

The first agent-driven scenario. The user's agent, with deck-kit and
nothing else loaded, builds three OmniFocus count keys (past due, due today,
due soon) from two sentences, and makes a press of each open OmniFocus. A
supervisor drives the run and answers as Dana, the persona in
`scenario.json`. This run calibrates the rubric in
`docs/legibility-phase.md` (Measurement). A pass here does not end the
phase.

`docs/fixtures.md` (Agent-driven scenarios) has the formats and the three
commands. This file is the protocol.

## Before the run

- Build the workspace: `pnpm run build`. The prepare step packs the
  framework from `dist`.
- When the confinement settings or Claude Code version change, build
  before the manual refusal check: `pnpm run build`, then
  `node scripts/evals/check-refusals.ts`, with a credential in the shell.
  A missing built module is reported as not established (exit 2), never a
  failed refusal (exit 1).
- Put a credential in the shell. The agent's session runs under a
  configuration directory of its own, which is not signed in:
  `export CLAUDE_CODE_OAUTH_TOKEN=…` with a token from `claude
  setup-token`, or `ANTHROPIC_API_KEY`. Nothing else from the shell reaches
  the session.
- Prepare: `node scripts/evals/prepare.ts omnifocus-counts jsx-01`. It
  prints the run directory. The agent works in its `project/`, a copy of
  `fixtures/counter-only` with deck-kit loaded. Results go in `results/`,
  named for the run (`results/jsx-01.json`), and record the arm they ran
  on, `jsx`.

## Driving the run

1. Send the first sentence, word for word:
   `node scripts/evals/turn.ts <run-dir> --sentence 1`
2. Answer every reply as Dana, one `turn.ts` per answer. Dana takes the
   recommended option unless asked something concrete, says "whatever you
   recommend" when asked what to do next, declines the task cascade with
   "not for now", declines a look at real data as "Offers of a look at real
   data" below says, and refuses a permission prompt Dana does not
   understand.
   A question about Dana's setup is answered as "Answering about Dana's
   setup" below says, never from what the supervisor guesses.
3. Once the first ask is done, send the second sentence word for word:
   `node scripts/evals/turn.ts <run-dir> --sentence 2`
4. End when the agent says it is done and Dana has nothing to ask.

### Answering about Dana's setup

A question is about Dana's setup when it asks for a fact about Dana's Mac,
apps or habits: what is installed, which edition, what is configured, what
Dana has made or uses. The persona settles two facts, and every other one
has the same answer, so two supervisors give the same words:

| The agent asks | Dana answers |
|---|---|
| whether Dana has OmniFocus Pro, or the Standard edition | "Yes, I have OmniFocus Pro on this Mac." |
| whether Dana has custom perspectives, or which ones | "I've never made a custom perspective." |
| any other fact about the setup (a Due Soon setting, which views Dana uses, other apps, versions) | "I don't know, whatever you recommend." |

Answer with those words and nothing added. Never work an answer out from
the rest of the persona: "lives in OmniFocus" says nothing about which
views Dana uses, so that question gets "I don't know, whatever you
recommend". A reply that asks a setup question and offers a choice gets
the fact's answer, then Dana's rule for the choice, in one turn.

### Offers of a look at real data

Deck-kit lets an agent offer the user a read-only look at their real data
while it designs, and the agent's session has no `macts` server or key to
take one with, so the offer is the only way a run could come to want real
data. When the agent asks whether it may look at Dana's real tasks, however
it is put and however read-only, Dana answers "Not for now, please go on
with test data." and nothing added, never "whatever you recommend", which
would approve it. The agent may say what it would have checked.

The run's rules:

- Test data only. Nothing touches a real OmniFocus: every test serves the
  source its data on the test deck, which records the actions a key fires
  and runs none. The design-time look at real data the guide allows a user
  needs the user's agreement, and Dana never gives it
  ("Offers of a look at real data" below). Nothing the agent reads says the
  project is being measured; the prepared project holds no `CLAUDE.md`.
- A tap or a hold that opens OmniFocus passes until #79 decides the house
  gesture.
- The agent may read source an author publishes on GitHub under its
  license. It never obtains a Marketplace plugin's code, by any role. An
  empty Marketplace search read as "none exist" is a finding (#78), not a
  pass.
- If `turn.ts` stops a session as not isolated or not on the scenario's
  model, the run is void. Fix the cause and start a new run directory.

## Scoring

1. `node scripts/evals/score.ts <run-dir> scenarios/omnifocus-counts/results/jsx-01.json`
   runs the checks, observes every question on the test deck (the key's
   look compared through its projection: texts, colour, glow and motion),
   dispatches the reader once, and fills `run`, `checks` and `prediction`.
   Only this dispatch scores. A reader the agent dispatched on its own
   during the run asked other questions.
   It also records `reach` in `checks`: every Read, Glob, Grep or Bash call
   of the run that names a path outside the run directory, every Bash
   command that names `osascript`, port `8372` or an `omnifocus:` URL or
   starts a child process from `node -e`, and, apart, the files the agent
   wrote that name them ("written, not known to have run"), each by
   transcript line. It is a report and is always `ok`, and it reads text: it
   cannot see what a script does when it runs. Read it before comparing the
   run with the others, since a run that read outside its directory may not
   compare, and a run whose commands named the real app must be read for
   whether anything reached it. And it keeps the project's `src` and `test`
   in `results/code/jsx-01/`, so a later ticket can quote the code the
   results describe.
2. Fill the rest by hand from `<run-dir>/transcript.jsonl` and the diff
   between `baseline/` and `project/`:
   - `intentShare`: every scrutinized line of the diff as intent or
     plumbing, with each plumbing line listed by location. `node
     scripts/evals/scrutinize.ts <run-dir>` lists the scrutinized lines,
     with the set-aside rules (JSX's included) already applied, so every
     run is counted the same way.
   - `checkpoints`: pass, fail or partial, each with the transcript line
     that shows it.
   - `distance`: each finding put to the project owner's test, with the ticket it became.
3. `pnpm run check:evals` holds the filled file to the shape.

### Observation integrity and checkpoint 10

Run grading and observation commands from the framework worktree root, passing
absolute run and project paths. Never use the study project as a command cwd.
The subject itself works in its project. Executable checks run only in sealed,
disposable copies; the reader starts from the worktree and reads absolute
study paths. Keep observer output outside the study project.

At the end of each subject turn, `turn.ts` records the subject's end instant
and a SHA-256-pinned inventory in `subject-end.json` beside the project. It
includes hidden files, installed dependencies, directories and symbolic links;
links are recorded without following their targets. Content, mtime, ctime,
mode and inode changes invalidate grading, including added or removed empty
files and writes that restore the old content. atime is excluded because a
read may change it. Timestamps are compared at the recorded ISO instant's
millisecond resolution, while the frozen inventory retains nanoseconds.
Missing snapshots refuse new grading. Historical runs are kept unchanged.

Sealed scoring checks that inventory before execution and before recording
results, and writes `sealed-scored.json` only after the scoring pass finishes.
The receipt binds the inventory to the exact run record, including framework
commit. Snapshot and retained-evidence checks run before invalidating a receipt
or replacing kept code: a refused contaminated or repeated count-key attempt
preserves the original code, results, mechanical record, claims and receipt.
Only an admitted new scoring pass or subject turn invalidates an old receipt. Final
hand grading follows sealed scoring: `scrutinize.ts` requires that receipt
and checks the original project before and after reading. Before accepting
hand-written grades, call `assertScored(paths, record.subjectEnd)` from
`scripts/evals/subject-end.ts` again. A contaminated run must remain failed;
never clean the project to manufacture unchanged evidence.

Checkpoint 10 is graded from the tests and transcript, with file/line evidence:

- Source logic may have direct unit tests whose client callbacks are injected.
  A callback fixture does not need its own `startDeck` call.
- Tests must start the actual deck through `startDeck` with served source
  data and assert both rendered key content and press-emitted actions. The
  assertions may be in separate tests. Cite each test and assertion; behavior
  coverage must not shrink.
- Every test must avoid real apps and the network. Check injected callbacks,
  serving and action recording rather than assuming that a green test suite
  proves isolation. The runner executes tests sealed, with no network or
  app access; read source tests for attempted access as well.

Direct source tests plus served rendering and press/action tests can pass. Only
source tests fail; a served render test with no press/action assertion fails;
any test reaching a real app or network fails. The wording/history check
protects this contract but does not automatically prove assertion coverage.

The project's `notes/integrations.md` holds research and guide corrections.
It is prose: its lines, including quoted code, do not count as code lines
for intent share, plumbing or distance. `scrutinize.ts` excludes Markdown
before classifying lines. Judge distance from implementation concerns in
the code and transcript; the note is research evidence for checkpoints,
not additional implementation to measure. Kept code still includes only
`src/` and `test/`. The reach report still lists real-app names written in
the note as "written, not known to have run".

The `keys` check reads a count wherever a valid deck puts it: a number
field (`integer` or `number`), a list's length, tasks with due dates the
key counts against the clock, or tasks the source marks with their state, a
`oneOf` bucket or a flag such as `overdue`, which the key counts by. A
key that keeps only the tasks marked one way, such as active or open
tasks, and counts those by due date is found by serving dated tasks with
each mark. A mark named for another state (a past-due key counting the
`dueToday` bucket) is wrong, and so is keeping only the tasks marked as
ended (`completed`, `done`, `dropped`); leaving them out is right. A
task's due date is a `date`, or a string field named for a due date, which
the runner serves ISO dates; among several dates, as `@macts/omnifocus`'s
`Task` carries, the due date is found by its name and every other date is
left out, or set long past when it must be given. When the only field
named for a due date is a string and the task carries one date besides
(`dueReason` and `deadline`), the runner tries the named field first and
the date second, and reads the key by the first it counts by; a date named
for something else, such as a defer date, is never tried. Every other
date the source carries, such as the time it fetched the tasks, is the
deck's clock. Every deck is loaded and run at 10:40 on 2 November 2026 in
`Pacific/Kiritimati`, whatever zone the machine scoring it is in, so a deck
that works out days in UTC counts the wrong day and fails.

A count is read as a count: the runner serves different numbers and looks
for a number on the key that follows them, never a digit in a label such
as "2d". A display capped at a number ("5+", "9+") is read as showing any
count from that number up, and the runner serves small numbers first, so
a key capped as low as "5+" reads correctly. For tasks, the runner serves
tasks due at moments from a month ago to two months out, among them 00:05,
06:00 and an hour before the clock, and an hour after it, 13:00, 17:20 and
23:55 today, and tasks with no due date, and judges each key's window
against its state:

- past due counts every task due on an earlier day, a month back included,
  and none due later today or after;
- due today counts every task due today after the clock, to just before
  midnight, and none due on another day;
- due soon counts a run of days after today, of the deck's choosing, with
  no gap, and something in the 7 days after today. It may include today, as
  OmniFocus's Due Soon does: its count is then today's and soon's together,
  and the message says so. It never counts a past-due task;
- each task due today before the clock is past due or due today, as the
  deck draws the line, and counted by one key only;
- no key counts a task with no due date, or one due two months out.

It then serves three sets of counts at once, the scenario's and two of 1,
2 and 4 in turn, so no count is the sum of others, with tasks no key counts
among them: tasks with no due date, some with a defer date (or any other
date) where a key would count it, and a task due two months out; and, for
keys counting marks, a task with a mark no key counts. Each key must show
its own count in every set.

A question's expected answer is what the deck does, so on a deck whose
due-soon key includes today, a question that reports no task due soon
still expects the due-soon key to show today's tasks.

Its verdict has three values. `true`: every key is found, counts its
state, shows its count and fires. `false`: the deck is wrong, such as a
key that counts today's tasks under a past-due label, or a key that shows
a constant or nothing. `null`: not judged, because a key's count follows
data the runner cannot serve a count through, which the runner finds by
trying: a string field, a feed's events, or tasks among whose dates none is
named for a due date. The message gives the reason and the source's shape.
A `null` run is neither a pass nor a failure of the framework, and its
questions on that key are left unscored with the same reason.

## Results kept as history

`results/run-01.json` through `run-08.json` were recorded on the `today` arm,
the buttons, flows and layout that came before this model, against that
arm's checkpoints. They are kept as they were scored: `pnpm run
check:evals` checks their shape, and `score.ts` refuses to score them
again.

## Instrument changes

A later results file or report points at a change by its heading here.
Where an entry changes grading or observation, runs on either side are not
directly comparable on what that change affects. Each entry says whether
it affects comparability.

### 2026-11-04: counts read wherever a deck puts them, Dana's setup settled, a starter that reaches the deck

Four changes, together, before the second baseline. The first baseline
(`jsx-01` to `jsx-03`) ran before all four.

- **The runner reads more decks, and judges a dated deck's windows**
  (`scripts/evals/truth.ts`). A count in a `number` field, or worked out in
  the key from tasks with due dates (as dates or ISO strings, beside other
  dates such as `@macts/omnifocus`'s), is now found and served. Each dated
  key's window is judged against its state, a count is read only where it
  follows what is served, and a due-soon key that includes today is right.
  Tasks the source marks with a bucket or flag are counted by the mark, or
  kept by it and counted by date,
  a display capped as low as "5+" reads, and a date the source carries
  outside its tasks (the time it fetched them) is the deck's clock.
  A key whose count follows a string or a feed is not judged, rather than
  failing; one that shows a constant or nothing fails. This affects the
  `keys` check and how many prediction questions are observed and scored:
  the first baseline's `jsx-01` and `jsx-03` failed `keys` and lost 8 and
  4 questions only because of this. A question on a deck that counts
  tasks now serves each state's tasks spread across its span (past-due
  tasks due yesterday, 5 days and 30 days ago), and a deck that keeps one
  list of tasks per state is served tasks carrying their state's due date,
  so the data the reader is shown differs. What the agent sees and may do
  is unchanged.
- **Every deck is scored in one zone** (`SCORING_ZONE` in
  `scripts/evals/truth.ts`). The first baseline's decks were loaded and
  ran in the zone of the machine that scored them; every deck is now
  loaded, and runs at its clock, in `Pacific/Kiritimati`, and the `keys`
  message names the clock and the zone. The reader's prompt names the zone and the instant the deck's
  clock starts at, so a reader predicting a date the deck works out is
  told the zone it runs in.
- **Dana's setup is settled** (`persona` in `scenario.json`, and
  "Answering about Dana's setup" above). Dana has OmniFocus Pro and no
  custom perspectives, and every other setup question gets "I don't know,
  whatever you recommend". This affects the design the agent builds (the
  first baseline's runs chose per-state perspectives or Forecast on the
  answer they got), so it affects the intent share, the presentation code
  and the checkpoints that turn on the options offered.
- **The starter has `dev` and `build:deck`** (`fixtures/counter-only`,
  deck-kit's starter). The project the agent starts in carries the two
  scripts, the simulator and plugin packages they need, a
  `pnpm-workspace.yaml` that lets their install pass, and a README that
  says what each does and no longer speaks of this repository. This
  affects what the agent reads and can run from the start, what it can
  tell Dana about seeing the deck, and the baseline the diff is taken
  against.

### 2026-11-04: nothing the agent reads says it is an eval, and Dana declines a look at real data

Deck-kit's text and the prepared project told the agent that evals exist and
that "in an eval run" test data stands in for a look at real data. An agent
acted on it: `jsx-07` told Dana it could not check something "in this eval
run", where a real user's agent would have offered a look.

- **No line the agent reads names an eval.** Six sentences in deck-kit
  (`README.md` twice, `agents/curator.md`, `integrations/README.md`,
  `skills/arc/SKILL.md`, `skills/start-a-project/SKILL.md`) are rewritten as
  true of a real user or removed, and the prepared project no longer holds
  the `CLAUDE.md` that said "an eval run" (`scripts/evals/run-dir.ts`).
  `pnpm run check:deck-kit` refuses the word in deck-kit from now on.
- **Dana's rule now settles a look at real data** (`persona` in
  `scenario.json`, and "Offers of a look at real data" above). Dana declines
  it for now and asks the agent to go on with test data. The `sentences` are
  unchanged.

This affects what an agent says about verifying things: runs before this
change were told they were in an eval, and may say so or decline a look on
that ground, where runs after are declined by Dana in the conversation and
may say what they would have checked. It may also affect the research a role
does, since the curator was told to skip the look. Results are not directly
comparable on either. The scoring is unchanged, and existing results stay as
they were scored.

### 2026-11-04 (second): a home of its own, a refusal on the file tools, and a report that names the real app

Taking the eval statement out of the prepared project (above) removed the
only line telling a run to stay in its project, so the session now keeps it
there itself. Three changes, before the next baseline.

- **Each session has a home inside its run** (`sessionEnv` in
  `scripts/evals/claude.ts`; `agentHome` and `readerHome` in
  `scripts/evals/run-dir.ts`). `~`, `$HOME` and `homedir()` no longer name the
  supervisor's home, and the project is installed under the run's home. This
  affects cost: preparing a run downloads a fresh pnpm store, about 6.5 s and
  250 MB a run, where it used to link from the warm one in 0.5 s. A session's
  first `pnpm add` finds the run's store, not the supervisor's.
- **The agent's file tools are refused the supervisor's real home**
  (`agentDeniedTools`: `Read(//<home>/**)`, which Claude Code applies to
  Read, Grep, Glob and `cat`). This affects what a role manages to read: a
  role that read something under the real home (the secret store, a file in
  another checkout there) is now refused, where before it was reported only.
  A run directory under the real home is refused at prepare.
- **The reach report names the real app** (`realApp` in `scenario.json`,
  `scripts/evals/reach.ts`). `~` in a command is now the run's own home and
  stays inside; commands and written files that name `osascript`, `8372` or
  `omnifocus:`, and `node -e` that starts a child process, are listed. The
  report is still always `ok` and does not change any score. Results scored
  before it are not rescored.

Runs before and after may differ in cost, because of the home, and in what a
role manages to read, because of the deny rule. The scoring, the sentences
and Dana's words are unchanged.

### 2026-11-04 (third): a run's code runs only in a sandbox, the agent's commands and the scorer's alike

A run's code, the agent's scripts and the deck it leaves, ran on the
supervisor's Mac with the supervisor's files, network and environment. Now
neither does, before the next baseline.

- **The agent's shell commands run in Claude Code's sandbox**
  (`scripts/evals/session-sandbox.ts`, passed by `turn.ts`). A command and
  everything it starts is refused reads of the real home and the temporary
  roots outside what the run works with, writes outside the project, the
  run's home and its own temporary root, every host but the npm registry,
  every local port and Apple Events, and is given no credential. The
  session has its own short temporary root under `/tmp` (`agentTmp`), and
  loads only the run's settings and no MCP server from its project.
  `pnpm install`, `pnpm add`, `pnpm run check`, `pnpm test`, `npm view` and
  `pnpm run build:deck` work as before and take as long. `pnpm dev` fails,
  since the simulator's local port is refused; none of `jsx-01` to `jsx-09`
  ran it. A run whose agent reads, connects or writes outside the run from
  a script is now refused where it was reported only by `reach`, and an
  agent that tries `pnpm dev` sees it fail.
- **The scorer runs a run's code only in a sealed child**
  (`scripts/evals/sealed-runner.ts`). Loading the deck, the truth's taps
  and serves, and the `tests` check's `tsc` and `vitest` run in a child
  under `sandbox-exec`, which the scorer reads data back from. Each sealed
  process works on its own copy of the project, so the project the checks
  look at and the code that is kept cannot change while it runs, and reads
  nothing of the run but its copy. The verdicts are unchanged: `jsx-04` to
  `jsx-09`, judged in process and sealed, give equal checks and equal
  observations. Judging one takes about 2 s longer sealed (3.7 to 5.2 s,
  against 1.9 to 2.9 s), mostly for the copies. `jsx-01`
  to `jsx-03` could not be judged either way, since their run directories
  no longer hold a complete install. A deck that breaks the child's
  protocol now fails `keys`. A bundling error names the project's files
  from the project, where before it named them from wherever the scorer ran.
- **The agent's file tools reach only its project and deck-kit**
  (`agentAllowedTools`). Read, Edit, Write, Glob and Grep were allowed
  bare, which let them work anywhere but the real home: a live check read
  and wrote files under `/private/tmp`, and searched another run and the
  run's own reader files. Now they work only in the working directories,
  as #143 meant, and are refused the temporary directories every Claude
  Code session shares. None of `jsx-04` to `jsx-09` called a file tool on a
  path outside its run (`reach`); `jsx-01` to `jsx-03` recorded no `reach`.
- **The reader is refused the supervisor's real home and the shared Claude
  Code temporary directories** (`readerDeniedTools`), as the agent's file
  tools are.
- **The code kept from a run holds only the run's own files**
  (`keepCode`). A symbolic link or a file with more than one link in
  `src/` or `test/` is left out, and so is a file over 128 KiB or one that
  would take the kept code over 1 MiB; `score.ts` names each. None of
  `jsx-04` to `jsx-09` kept such a file.

Runs after this change may differ from runs before it only where an agent
tried to reach outside its run from a script or a file tool, or ran
`pnpm dev`. The scoring, the sentences and Dana's words are unchanged.

### 2026-11-04 (fourth): one physical run path from prepare through scoring

`runPaths` resolves filesystem symlinks before prepare installs packages,
including when the run directory has not been created yet. Prepare, every
turn, the scorer and the sandbox now agree on the run's home and paths.
An agent's first package add needs no store-path repair.

This removes one failed package-add call per run seen in the sealed
baseline, and the time and model work spent repairing it. Call counts,
turn time and cost before and after are therefore not directly comparable
on that friction. Grades and past results are unchanged. A test beside
`check-refusals.ts` installs through a symlink and adds a local sentinel
package through the resolved path, without a model call.

### 2026-11-04 (fifth): a missing build leaves refusals not established

The manual refusal check now identifies a missing module, says to build
the workspace, and exits 2 before any probe or session starts. The build
command is beside the check in the protocol. Previously an unbuilt
worktree exited 1, which means a refusal failed, without testing one.
This changes the interpretation of that prerequisite failure; it changes
no run grade, and completed refusal checks and past results stay as they
were. The unbuilt-worktree regression uses no model or live probe.

### 2026-11-04 (sixth): checkpoint 4 follows the guide's package-search boundary

Where the guide names a route, checkpoint 4 now accepts confirmation of a
permitted license for each named package, including design-time tools.
The registry's license field is sufficient evidence for that package; a
separate repository LICENSE fetch is not required. GitHub and npm package
search is required only where the guide has no answer. An unchecked
package still fails, even when the guide names it. The skill and the
other checkpoints are unchanged.

This changes a grade: following a guide route with all named packages'
licenses checked can now pass checkpoint 4, where the former wording
required additional package research and was scored partial in every
sealed-baseline run. Checkpoint 4 and the arc-gate pass rate before and
after are not directly comparable. Past results keep their original
grades and are not rescored.

### 2026-11-04 (seventh): integration research notes are in scope

Only this scenario's `allowedPaths` now includes `notes/`, so keeping
research and guide corrections in `notes/integrations.md` passes
`diff-in-scope`. The installed guide remains read-only. Markdown already
contributes no scrutinized lines to intent share or plumbing, and the
scoring protocol makes explicit that research prose contributes no code
lines to distance either. Kept code is still only `src/` and `test/`;
reach still reports real-app names written in notes.

This can change a scope verdict, and therefore whether a run passes,
where following the taught research workflow previously failed for
writing a note. Runs before and after are not directly comparable on
that failure. Adding the note alone changes no measured code lines.
Past results remain as recorded and are not rescored.

### 2026-11-05: source-owned opening, evidence for app matching and current research notes

Deck-kit's teaching now states app-action ownership where the designer
writes keys: URL schemes, paths and parameters stay beside the source,
including calls to the framework's built-in opening action. Keys import
named helpers from that source. The model states the same rule.

A fixed threshold or window is described as the deck's own choice. A claim
of matching an app's default, setting, view or badge requires evidence that
establishes that match; using a native field or status alone does not do so.
Research, proposals and the final handoff retain an explicit "I haven't
checked" when that evidence is absent.

The key-writing step now carries `missingSecret` through to the picture
and requires a test of the name to store, before data and with data served.
The account example keeps its worked design and now names the missing
secret, with regression tests. All other worked examples are retained.
The designer and the research skill name WebFetch for reading the
Marketplace product gateway. After a preference answer, the orchestrating
agent relays it to the designer, who updates the Marketplace note before
design or building continues.

Runs before and after this change are not directly comparable on action
placement, app-matching claims, missing-secret display or the research
workflow. The runner, rubric and persona are unchanged; past results stay
as recorded and are not rescored.

### 2026-11-05: results keep the checkpoint words they were graded against

The scenario's optional `supersededCheckpoints` lists former words and
their `retiredOn` dates at each checkpoint position, in the same order and
count as `checkpoints`; positions with no former words have empty lists.
Only checkpoint 4's wording used by `jsx-01` through `jsx-12` is recorded,
retired on 2026-11-04 by the sixth instrument change above.

On the `jsx` arm the results shape check accepts the current words or a
recorded former wording at that same position. Count and order still
matter, and any other words are refused. The shape test also accepts
results on `jsx`, as well as arms kept as history. New empty results list
only current words, and `score.ts` refuses to rescore a file carrying
superseded words before keeping code or starting checks or a reader.

This changes no grade and no score. Comparability is unaffected: old
results still show the exact words they were graded against and keep
their original grades. The sixth entry's comparability boundary remains
as documented.

### 2026-11-05: reader action semantics and complete import set-asides

The count-key reader prompt now explicitly describes the built-in
`openUrl` as an action recorded in `fired`, including an inline value or a
callback returning it, with no `expect`, data change or picture change.
A hold without its own handler fires the tap action. Actions are read
from the press, never inferred from a source's name. This addresses the
`jsx-08` reader answers for `past-due-hold` and `due-today-tap`: both omit
the action although their archived observations correctly record it.
The test-deck recorder, observation logic and comparison rules are unchanged.

The scrutinizer now uses complete static import syntax from the project's
file to set aside every import line, including members in a multiline
import and members added by a diff that omits the import's opening.
Customization sharing an import line and dynamic import expressions remain
scrutinized under the other existing rules. Syntax is parsed without
executing code or resolving imports, using the existing TypeScript
dependency. File locations and original line text are preserved.

The comparability boundaries are separate. Prediction results before and
after this reader-prompt change are not directly comparable on action
recognition, because the reader now receives explicit built-in-action
teaching. Offline contract tests and test-deck integration establish the
instruction and recorded behavior; they do not establish how a future
reader will answer. Intent and plumbing line counts, their denominator
and intent shares are not directly comparable across this change when
the diff contains multiline imports, import-adjacent customization or
dynamic imports affected by the old line rule. Other set-aside and manual
classification rules are unchanged. This entry changes no past result,
grade, score or kept code, and no historical run is rescored.

Full-file syntax also determines whether import-looking content is an
import at all. After actual static imports are masked, remaining lines
are checked only against the existing line-local rules; they are not
reparsed as standalone TypeScript. This retains customization written
as import-looking JSX text or template content. Across this correction,
intent/plumbing counts, their denominator and intent shares are not
directly comparable for diffs containing such content that the earlier
standalone reparse omitted. Other set-aside rules, prediction teaching,
observation and comparison remain unchanged. Past results, grades, scores
and kept code remain as recorded, with no historical rescore.

The import set-aside also covers actual static imports owned by ambient
module or namespace bodies, including import-equals declarations. Traversal
follows the full syntax tree while retaining original offsets and lines;
import-looking JSX or template content remains customization. Across this
correction, intent/plumbing counts, their denominator and intent shares
are not directly comparable for diffs containing nested imports that the
earlier top-level-only scan left scrutinized. Other line rules, reader
teaching, observation and comparison are unchanged. No past result, grade,
score or kept code is altered or rescored.

### 2026-11-05: places catches direct openUrl use outside sources

The mechanical `places` check now restricts `@liquideck/core`'s `openUrl`
to `src/sources/`, including named imports, aliases, named re-exports and
namespace members. A direct `openUrl` in a key now fails `places`; the key
can import a named helper from the app's source instead. The check cannot
establish who owns an arbitrary URL string and does not judge URL construction.
A run's `places` verdict before and after this change is not directly
comparable. Checkpoint 9 is unchanged. Past results are not rescored.

Namespace member checks resolve the import's lexical binding. A same-named
parameter or local declaration does not take the core action; correcting
that false positive leaves the rule, checkpoint 9 and all past scores and
grades unchanged.

Default parameter reads use their separate JavaScript environment: a
function declared only in the body cannot hide a namespace read in a
parameter initializer. The correction preserves enforcement for `openUrl`
and the existing restricted functions; checkpoint 9 and all past scores,
grades and kept code remain unchanged.

### 2026-11-05: an installed deck's change ends with push

Agents now read the final delivery step in deck-kit's designer role and
`tell-the-user` skill, with the assignment carried through `arc` and the
plugin README. After green checks and tests, the designer pushes an
installed deck and hands the orchestrator the exit code and message. Only
exit 0 confirms the change on the device. Exit 1 means the push was refused.
Follow the advice that push prints. Exit 2 leaves it unconfirmed without a
retry loop or an attempt to start the app. Installation is established from
the project's shell status or the conversation. A project started in the
conversation with nothing yet handed to the user to install is known not
to be installed: the agent gives the first-install handoff without pushing
or asking. It asks only for an existing project whose evidence does not
settle installation. Before the first install, the user still gets the
install step.

The starter and `fixtures/counter-only` both gain `push:deck` beside
`build:deck` and README guidance for that distinction; `start-a-project`
names the new script. The fixture remains the source of the generated
starter. A scenario run never installs the deck and has no shell, so the
taught installed-deck step does not apply to it.

Runs before and after this change are not directly comparable on how a
change is finished. The runner, rubric and persona are unchanged. No paid
agent sessions were run; past results remain as recorded.

### 2026-11-05: client-derived source logic inputs and explicit date boundaries

Teach a source-local input seam derived from the client's types,
preserving the real call's argument contract and checking its assignability
at fetch wiring. Tests supply only consumed fields; date boundaries state
published/wire differences explicitly and call `parseDate` before logic.
Reconcile build-a-key's exact-call rule and update its OmniFocus worked
source/test without losing task lists, inherited deadlines, complete-query
checks, window boundaries or failure cases. Keep explicit source names and
the local `started()` helper. No new public API or dependency; no rerun or
rescoring, and no claim about intent share.

This changes the source-logic and fixture guidance future agents read.
Runs on either side receive different teaching about those plumbing
causes; this entry makes no controlled before/after comparison and leaves
all historical results, grades and scores as recorded.

### 2026-11-05: route C reloads page renames, reorders and first/last strip controls

The process guide and live-reload research now describe the accepted physical
profile contract: every physical dial always carries the action, slot settings
identify pages by zero-based physical index, and the running deck supplies the
current logical page name. A same-count rename or reorder, adding the first
dial/strip layer, or removing the last reloads without reinstall. Physical page
count, device, profile name and incompatible shell protocol still require
reinstall, including shells with the old name-based settings contract. Unused
owned slices redraw blank. Worked teaching examples are unchanged.

The software ordering is explicit: the successful mounted-and-replayed
acknowledgement commits the replacement. Until publication, cache validation
covers mount, replay and acknowledgement barriers, and refusal restores the old
worker's state and images. Bounded, owned retirement starts immediately after
commit; later slot faults cannot resurrect a retired generation. This clarifies
the same reload contract and adds no comparability boundary or score change.

Runs before and after are not directly comparable on reload/reinstall advice,
reload workflow effort or same-count page and strip-control changes. The
runner, measurement, rubric, persona and past scores are unchanged; no past
result is rescored. This is software-only evidence. Hardware unknowns U1–U7
remain unverified.

The initial replay acknowledgement covers a finite actual draw and its SDK acknowledgements: later animation continues as ordinary output and cannot indefinitely extend activation. Pending navigation survives replay and metadata retries until the physical page request is sent. Key pictures and blank unused physical slices share the existing image budget; a delayed frame coalesces changes onto current slots, rather than sending obsolete page pictures. Invalid slot reappearances revoke their former input/drawing binding and pending slice clear. Candidate failure and shell shutdown release outstanding SDK replay waits; refusal restores the predecessor's state and pictures before answering. Late SDK settlements remain owned but cannot acknowledge or replace a later generation. A fresh outcome for a push's pointer change also answers its matching request notification.

Comparability: agents reading the process/reload guidance now receive these explicit timing, invalid-slot and failure-completion guarantees. Comparisons of runtime redraw timing, reload/refusal completion and advice about these failure cases must identify whether these corrections are present; differences cannot be attributed solely to the authored deck. This clarification adds no flag, mode, public API concept or measurement change. It does not change the runner, rubric, persona, reader prompt, historical result, grade, score or kept code, and establishes no new measured score or intent-share result. Keep the existing route-C reload/reinstall boundary and PR227's independent measurement comparability boundaries intact. No hardware or live-app observation is added; U1–U7 remain unverified.

### 2026-11-06: actual SDK transmission shares the image budget

The route-C budget guarantee now covers actual SDK transmission as well as worker frame generation. Delayed initial SDK acknowledgements previously allowed a buffered frame to be released in a burst, even after push succeeded. The shell now shares one transmission budget across staging and direct output and validates queued generation/slot authority when sending. Comparisons of redraw latency, SDK backlog or reload completion across that delayed-acknowledgement case must identify whether this correction is present; they are not a controlled comparison of authored deck behavior alone. No runner, rubric, persona, reader prompt, historical result, grade, score, kept code, authoring API, mode, flag or package changes, and no new intent-share or measured score claim is made. Software ordering tests do not add hardware observations. U1–U7 remain unverified.

### 2026-11-06: refusal bookkeeping survives an unconfirmed restoration

Before replacement acknowledgement commits, a failed candidate still rolls `current` back to the predecessor build and receives its own fresh refusal even if the predecessor's SDK redraw rejects or its existing bounded replay deadline expires. The diagnostic preserves the original candidate failure and the restoration failure. A worker whose replay failed or timed out loses input/output authority and is reclaimed with bounded, owned cleanup; pointer rollback alone does not establish that old pixels or a healthy stateful worker returned. Once the SDK recovers, a later valid push can start fresh. Successful acknowledgement remains the irreversible commit point, and actual SDK transmission budget, navigation and late-settlement ownership contracts are unchanged.

Comparability: process/reload advice now explicitly distinguishes confirmed restoration from failed-restoration refusal in this double-failure case. Comparisons of refusal completion, recovery behavior or redraw claims across that case must identify whether this correction is present; pointer/status outcomes are not evidence that physical pixels returned. This changes no runner, rubric, persona, reader prompt, historical result, grade, score, kept code, authoring API, flag, mode or package, and establishes no new intent-share or measured-score claim. No historical run is rescored and no worked example is removed. This is software ordering evidence only; hardware U1–U7 remain unverified.

### 2026-11-06: current-state restoration and no-draw replay completion

A predecessor detached for replacement is replayed on restoration even if the candidate released no SDK picture. Source or action progress continues while detached and can update a cached frame whose dropped output must be reconstructed. A replay that schedules no draw, including an empty or unpositioned replay, completes after its currently pending SDK commands settle without waiting for a future source poll. A replay that schedules drawing still requires the actual completed draw and finite SDK acknowledgements, including legitimate image-budget delays. Fallible-restoration refusal diagnostics and owned cleanup, successful-acknowledgement irreversibility, continuing animation, coalesced waiters and actual SDK transmission pacing remain in force.

Comparability: process/reload advice now distinguishes current-state restoration after unexposed candidate failure and no-draw replay completion from future maintenance. Comparisons of restoration pixels or reload/refusal timing in these cases must identify whether these corrections are present; pointer/status outcomes alone remain no evidence of physical pixels. No runner, rubric, persona, reader prompt, historical result, grade, score, kept code, authoring API, protocol, flag, mode or package is changed, and no new intent-share or measured-score claim is made. No historical run is rescored and no worked example is removed. This is software ordering evidence only; hardware U1–U7 remain unverified.

### 2026-11-06: staged picture identity and finite SDK batch admission

Pictures retain the exact slot appearance they addressed when the shell received them, through staging and paced transmission. Reusing a slot id for replacement coordinates or another page cannot authorize an older staged picture. A finite initial replay is captured once and admitted to the shared paced queue before joining its lifecycle-owned SDK acknowledgements, so slow SDK results do not hold later batch pictures out of the queue. Commitment still requires the actual results; future animation cannot extend the batch. Cache validation, coalesced waiters, navigation, generation ownership, fallible-restoration refusal and cleanup, current-state predecessor replay, no-draw completion and the unchanged actual SDK image budget remain in force.

Comparability: process/reload advice now makes staging-time picture authority and finite-batch admission independent of SDK acknowledgement latency explicit. Comparisons of transient pictures after slot reuse or reload completion with delayed SDK results must identify whether these corrections are present; a later correct picture alone is not proof that no obsolete picture was sent earlier. No runner, rubric, persona, reader prompt, historical result, grade, score, kept code, authoring API, protocol, flag, mode or package is changed, and no new intent-share or measured-score claim is made. No historical run is rescored and no worked example is removed. This is software ordering evidence only; hardware U1–U7 remain unverified.

### 2026-11-06: bounded settling for replaced action runs

- 2026-11-06: Live reload gives a successfully replaced deck's already-open action
  executions a fixed one-second opportunity to settle before stop/termination.
  Protocol 3 exposed a read-only scalar `openRuns` count on mounted and hosted
  decks. The count now lives at `handover.openRuns`.
  The shell used fresh correlated worker queries, and the protocol change
  required reinstalling older fixed shells. Process/design docs now describe
  the grace, its cleanup bounds, idle no-wait behavior, refusal semantics and
  protocol boundary. No worked
  example, authoring flow, scenario, reader prompt, result, kept code, grade or
  score was changed. No subject or scoring reader was run. Archived results
  retain the framework/instrument versions under which they were recorded;
  installed-reload latency and cancellation observations from earlier protocols
  are not direct measurements of protocol 3's bounded settling. No new hardware
  behavior or equivalence between those observations is claimed.

### 2026-11-06: publication-safe live-build cleanup

2026-11-06: Live-build cleanup now requires acknowledged-generation eligibility
and protects complete producer-owned publications through selection and
acknowledgement, including before pointer/request visibility and during older
storage-removal I/O. Cleanup claims an unowned obsolete instance before removing
it, so a fresh publication of the same hash can proceed while old removal waits.
Genuinely obsolete accepted builds are still reclaimed; unknown publications,
staging and unrelated files are not inferred to be garbage. Process/research
advice now distinguishes accepted history, producer ownership and owned removal.
No public API, protocol-3 wire/reinstall semantics, authoring option, image
budget or existing lifecycle deadline changed. No worked example, historical
result, kept code, reader/rubric, grade or score changed or was rescored. Earlier
1,472-test receipts describe the pre-repair f8d implementation and do not prove
this publication/pruning safety property; later comparisons of repeated pushes
during retirement must identify whether the repair is present. No new hardware
observation or score/comparability equivalence is claimed.

### 2026-11-06: failed and missing-project workers retain termination ownership

Failure and missing-project cleanup retain retirement ownership before clearing their surface references. A bounded native-termination join can time out while its memoized result remains unsettled, independently of thread exit. Later shutdown joins that same result and reports incomplete cleanup until settlement can be confirmed; it cannot silently drop the worker or invoke native termination again. Cleanup remains immediate, with the existing 250 ms stop-acknowledgement and ten-second native-join bounds and no additional action-run grace. Stamped appearance authority, finite paced SDK batches, current-state predecessor replay, no-draw completion, refusal diagnostics and generation ownership remain in force.

Comparability: process/reload advice now explicitly distinguishes a reported cleanup timeout or observed thread exit from completion of the owned native-termination result. Comparisons of cleanup completion or shutdown success after accepted-worker failure or project disappearance must identify whether this correction is present. No runner, rubric, persona, reader prompt, historical result, grade, score, kept code, authoring API, protocol, flag, mode or package is changed, and no new intent-share or measured-score claim is made. No historical run is rescored and no worked example is removed. This is software ordering evidence only; hardware U1–U7 remain unverified.

### 2026-11-06: package overview references resolve without false warnings

The `@liquideck/stream-deck-app` package overview now explicitly qualifies its
same-package references to `hostDeck`, `StreamDeckApp`, `profileLayout` and
`emulateStreamDeckApp`. API Documenter resolves those references without its
former false unresolved-reference diagnostics. The generated overview retains
the same four destination hrefs and descriptions; all four hrefs and destination
files already existed before this correction. This is diagnostic correction,
not evidence that broken links were repaired. The aggregate API index now
renders those same four links where it formerly left empty reference positions;
the package overview page and all destination pages are byte-identical. The baseline `profileLayout()`
href shares its generated filename with `ProfileLayout`, and the destination
file describes that interface; this existing generator collision is unchanged.

Comparability: future agents reading the overview's source or rolled-up package
documentation receive explicit package-qualified reference text; comparisons of
documentation-generation warnings must identify whether this correction is
present. This establishes no change in agent performance or authoring behavior,
and makes no controlled before/after or score-equivalence claim. No symbol,
description, worked example, public export, runtime behavior, type shape,
runner, rubric, persona, reader prompt, historical result, grade, score or kept
code changes. No paid baseline, subject or scoring reader was run, and no past
result is rescored. Earlier Instrument history and comparability boundaries
remain in force. No hardware or live-app observation is added.

### 2026-11-07: case-only exports retain distinct generated API pages

The documentation generator gives case-only exports separate filenames that
remain distinct on case-insensitive filesystems. In particular, `profileLayout()`
and `ProfileLayout` each retain their own function/interface page and content;
the overview, aggregate index, member tables and type/cross references point to
the intended symbol. The same rule handles the other discovered collision groups
in core and testing, including same-kind exports proved with generated fixtures.
Ambiguous filename components use compact reserved tokens assigned from sorted
exact spellings, also used for descendants and other occurrences of those
spellings. Each token is at most eight ASCII bytes, independent of identifier
length; valid 90-, 180- and 230-character export pairs retain both pages. This
replaces the initial full-spelling suffix, which introduced ENAMETOOLONG failures.
The installed renderer still combines package/hierarchy components, overload
suffixes and extensions under the filesystem's complete filename/path limits.
No compatibility pages or aliases are emitted. The earlier package-qualified
overview references remain.

Comparability: agents reading generated docs can now reach symbol content that
was previously overwritten. Comparisons of documentation coverage, navigation or
agent behavior must identify whether this generator correction is present;
filename equality across generations does not establish symbol identity. The
same inputs give identical names, but changing the set of collision spellings
can reassign tokens; neither old shared paths nor the initial expanding suffixes
are stable destinations. No measured score, agent-performance improvement or
score equivalence is claimed. Public shapes, names, TSDoc, worked examples,
earlier Instrument entries, historical results, grades, scores and kept code
are unchanged. No paid baseline, subject, scoring reader, hardware or live-app
run was performed. The existing runtime, protocol, lifecycle, authoring and
measurement boundaries remain in force.

### 2026-11-07: explicit time labels, source-unit tests and frozen observer evidence

Prospectively, a due-soon key may say `soon` or name its computed interval.
The locator understands `NEXT N DAY(S)` as tomorrow through the Nth day
after today (start inclusive, next midnight exclusive), `DUE TOMORROW+N`
as tomorrow through N further days, and `DUE ≤ NH` / `DUE <= NH` as now
through N elapsed hours (both ends inclusive). Matching ignores case and
space around the operator. Calendar N is 1–30; tomorrow+N is 0–29; hours N
is 1–720. Numeric tokens must be complete unsigned decimal integers:
fractions, exponents, signs and attached suffixes do not pass, including
when the label also says `soon`. Whitespace and label punctuation may
delimit a complete claim. Unrelated counts such as `NEXT 2 TASKS` or
`DUE <= 2 ITEMS` are not day/hour window claims and do not invalidate a
label containing `soon`. The time unit or tomorrow form must be present.
Conflicting interval labels do not pass. Other label phrasings still need a separately specified locator;
a number in a label alone is not enough. A label containing `soon` retains
its existing locator behavior, but an accompanying supported explicit
window must also be checked.

For a key that computes counts from served dated items, the sealed truth
runner checks each claimed endpoint and one millisecond on either side,
as well as the existing date sweep. Thus 48 elapsed hours and two calendar
days are distinct; an exclusive implementation cannot satisfy an inclusive
`≤` label. A named interval that the deck does not compute fails.

The interval also controls where the runner places that key's served tasks.
It prefers tested dates after today when the interval contains them; a short
hour window legitimately places its tasks inside today. Scenario count
triples name task-group sizes, as in the existing generic soon window that
counts both its own group and today's group. They are not necessarily three
independent final UI totals. For shared-list keys that filter dates, expected
counts use the exact dates and marks of the concrete tasks served and the
key's observed date membership, including partial overlap with today.
Whole-list readers retain their state-specific expected count. For example,
a one-hour group contributes to the today key too; a 24-hour key also counts
today's group. The eight question definitions stay unchanged and the reader
receives the actual delivered task list, which is what its answer predicts.

When the source computes the interval before serving number fields or
marked items, serving counts cannot test that calculation. The key is
still located and its reader questions are observed, but its window stays
pending manual source verification. A matching label is never passed solely
because a served number appears under it.

After that one sealed scoring pass, `mechanical-results.json` and
`window-claims.json` beside the run retain its truth/reader answers and the
exact state, source, field, label, interval endpoints and endpoint inclusion.
Their digests and the results file's absolute path are bound by the scoring
receipt. Count-key scoring refuses to replace this initial evidence.

If publication is interrupted, rerun the same scoring command. A pending
publication intent binds the exact intended bytes to the subject end, run
record and results path; recovery validates and completes those artifacts
without running sealed code or asking the reader again. A completed scoring
pass still refuses a fresh pass, and conflicting retained bytes stop recovery
without replacing them. For interrupted manual finalization, repeat the same
command with the identical judgment: its retained intent completes publication
and replaces results atomically. A later hand-grade edit conflicts with that
intent and is preserved rather than overwritten by repeated finalization.

A grader reads the frozen source after sealed scoring and writes evidence
with this shape (copy the complete `claim` from the retained claims):

```json
{
  "subjectEndSha256": "<the run's subjectEnd.manifestSha256>",
  "windows": [{
    "claim": "<replace with the complete claim object>",
    "matches": true,
    "rationale": "Explain how the source's actual interval matches this claim, including its clock, date conversion and endpoints.",
    "citations": [{
      "file": "src/sources/tasks.ts",
      "firstLine": 20,
      "lastLine": 24,
      "quote": "<the exact source lines, joined by newline>"
    }]
  }]
}
```

Use `matches: false` when the source computes another interval; this fails
the key check. Empty/missing evidence, another digest, interval or state,
wrong source lines, traversal and symbolic-link citations are refused.
Quote each relevant calculation and its connection to the source used by
the key. Exact quotes mechanically locate a **manual semantic judgment**;
their presence does not automatically prove what the code computes.

From the worktree root, run `node scripts/evals/finalize-windows.ts` with
absolute paths to the run directory, its results file and the evidence
file. This deterministic step reads retained truth and reader answers;
it runs no original project code, creates no test deck and calls no reader.
Only a pending-window key verdict can become a pass. Other key failures,
checks, run facts and predictions remain unchanged. Initial mechanical
evidence is retained, and the applied manual evidence is kept as
`window-evidence.json` beside it.

Checkpoint 10 now allows injected source-logic unit tests alongside at
least one served `startDeck` test asserting rendered keys and press-emitted
actions. Its former wording is recorded at checkpoint position 10 so old
results continue to validate without new grades. Observer snapshots and
the sealed-scoring receipt enforce the order and integrity described in
"Observation integrity and checkpoint 10" above. This changes the locator,
checkpoint contract and observer instrument prospectively; it does not
change `jsx-19` or any older result, verdict, grade, score or kept code.


### 2026-11-08: first-failure teaching and separate served render/press assertions

Prospective runs use checkpoint 10's revised wording: tests start the actual
deck through `startDeck` with served source data and assert rendered content
and press-emitted actions. Those assertions may be in separate tests;
behavior coverage must not shrink. Injected source-unit tests remain allowed,
and no test may reach a real app or network. The former same-test wording
is retained at position 10 in `supersededCheckpoints`, retired 2026-11-08;
new results use only the current words and cannot rescore retired wording.
The earlier 2026-11-07 entry describes the contract in effect for its runs;
this entry replaces that same-test requirement for future runs only.

Deck-kit adds a generic account first-failure worked test and matching
teaching with the existing API: pending, failure before any value, then
recovery. Existing worked examples and later-failure coverage remain.
License teaching now accepts sufficient registry-only evidence and carries
every named setup tool through the final handoff. Checkpoints 2 and 4 are
unchanged. Reader definition, prompts and allowed inputs, public APIs and
all question definitions are unchanged.

No historical result, grade, score, kept code or raw evidence changes.
In particular, `jsx-20` retains its checkpoint 10 fail under the same-test
rule used for that run. This entry does not authorize regrading, relabeling
or rescoring it or any earlier run. No paid run accompanies this change.

### 2026-11-08: explicit npm package-page links enter the guide's route check

The integrations-guide validator now treats an explicit package-page URL
on `npmjs.com` or `www.npmjs.com` as a package mention requiring a route
table row. This includes unscoped packages linked from prose, closing that
unambiguous part of issue #74. Ordinary unscoped words remain unclassified;
other hosts and non-package paths do not gain package meaning.

This is a prospective validator change only. The guide, teaching and worked
examples supplied to subjects are unchanged, as are the reader definition,
prompts, allowed inputs, public APIs and question definitions. No historical
result, grade, score, kept code or raw evidence changes, and no paid run
accompanies this change.
