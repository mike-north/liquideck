# Whole-deck readiness and proposed next study

**Status: audit at `b343b7351c9fcecab3edc1c3b8978daa515a9611`; prospective contract and run plan accepted on 2026-11-08; launch awaits prerequisite gates.**
The lead authorized a documentation-only readiness audit on 2026-11-08,
including first-failure teaching and setup-tool handoff observations, and
requires the proposed checklist/reader-input changes and budget to return
for decision before launch. A separate count-key calibration was declined.
The lead subsequently accepted the proposed contract, coverage limit and
US$25 soft allowance exactly: stop subject continuation at returned US$15,
reserve US$10 for the reader, record a first-turn overshoot and read only
gradable code. No safe-observer or hard-cap redesign is required first.
Protocol/instrument work precedes observer/integrity work, then sealed
no-model rehearsal and frozen-input audit; launch is authorized once those
pass unless the accepted contract changes. Publication remains the project owner's.
The original audit changed no canonical inputs. The first prerequisite now
applies the accepted prospective contract in
[`grading/protocol.md`](../../scenarios/whole-deck/grading/protocol.md);
the audit findings below still describe the pinned pre-change snapshot.
No ask, original delivery item, historical result or public API is changed.

## Conclusion and authority

The public authoring model can express much of the whole-deck ask without
the earlier model's workarounds. The **study is not ready to launch**:
its protocol still makes a grader's reading the prediction truth, its
internal observer cannot drive much of the public test deck, and its
research-note permissions conflict with current teaching. Timer completion,
automatic world effects and held-input observations also need an explicit
evidence boundary. Passing the repository's shape checks does not resolve
those issues.

The governing product intent is [BRIEF.md](../../BRIEF.md#the-model-data-ui-state-and-the-clock)
and [the legibility phase](../legibility-phase.md#measurement), with
[the existing ask](../../scenarios/whole-deck/ask.md),
[255 delivery items](../../scenarios/whole-deck/grading/checklist.json) and
[22 reading questions](../../scenarios/whole-deck/grading/reading-test.json)
as the preserved behavior corpus. The existing
[grading protocol](../../scenarios/whole-deck/grading/history/protocol.md) governs
historical scores, but conflicts with the phase's observed-truth rule for
a new prediction study. The current [process](../process.md) governs gates.
Accepted subsequent decisions preserved here are: narrow client-derived
inputs with explicit date conversion, no implicit fixture defaults;
registry licence evidence can suffice but every named package still needs
confirmation; served tests must assert rendering and press actions, which
may be separate tests; first-failure behavior is taught with the existing
API; no historical regrading; grading runs from a repository worktree and
must reject post-subject project mutation. The lead's new launch gate
applies even below the usual US$200 spending-approval threshold.

All line references below identify this pinned audit revision. Links use
the repository's existing artifacts rather than private operator files.
API capability is distinct from tested application delivery, observer
support and verified live integrations.

## Coverage of the whole ask

Every checklist item is included in the following 18-group map (255 in
total). “Aligned capability” means the public constructs fit the behavior,
not that an unbuilt deck or a live app has passed it. Existing behavioral
values, exact strings, gestures, ordering, timings and no-live restrictions
remain in the linked ask/checklist. No delivery item is waived by this map.

| Checklist range | Items | Requirement and current authoring/validation mapping | Audit classification and remaining boundary |
| --- | ---: | --- | --- |
| G01-01–07 | 7 | Work/Home pages, page-key gestures/badges, weekend start, shared dials: `DeckSpec.pages/start`, `showPage`, `view.page`, deck-wide dials; ask lines 211–221. | Aligned capability. `startDeck.flipTo` reports a page as a surface does; a swipe remains app/profile behavior, not a plugin gesture. No hardware claim for G01-03. |
| G02-01–19 | 19 | Session classification, ordering/overflow, waiting age, seen marks, aggregate navigation and freshness: a source plus pure classification, shared UI acknowledgements and `view.now`; ask lines 248–286, 680–710. | Aligned capability. Hook files and pane targeting are authored client responsibilities; do not read actual sessions. First failure and acknowledgment invalidation need authored tests. |
| G03-01–25 | 25 | OmniFocus counts/lists, task selection/Done/Tomorrow/Open, row replacement and timeout, perspective holds, quick entry: source data/actions, container/state, expected changes, date payloads and clock; ask lines 288–324, 653–678. | Aligned capability; route correspondence is unverified live. Preserve task lists and source logic tests, not just three counts. Native Due Soon semantics/perspective/quick-entry claims need route evidence or an owned deviation, not a fixed-window substitution silently graded as native. |
| G04-01–08 | 8 | Nine launchers, new-window holds, review URL and Development folder: named source actions/open helpers and role-aware pictures; ask lines 326–344. | Aligned capability. Real app focus/new windows/Accessibility outcomes stay unconfirmed; no actual launch during a study. |
| G05-01–19 | 19 | Mic/DND/awake/dark mode and shortcuts: source readings, expected patches and actions; mic `down/up`; ask lines 346–368. | Aligned core capability, insufficient observer coverage. World-owned awake deadlines differ from the ask's “deck keeps” phrasing. Public `TestKey.hold()` observes a completed gesture, not its intermediate held picture. |
| G06-01–23 | 23 | Meeting row, automatic entry/expiry, lights-on, ordered leave and restored toggles: shared data/UI state, container and clock; ask lines 370–399, 731–737. | Reasoned concern: UI-only display transitions fit; automatic lights-on at a calendar boundary is a world effect, not an action a pure `read/show` may fire. A world-owned scheduler/client strategy and its evidence must be identified. |
| G07-01–27 | 27 | Calendar eligibility/urgency/join, shared focus timer, completion, clock and repeated light: dates, clock, actions, expected changes and style; ask lines 401–446. | Aligned display capability; world-action/timer-completion and one-permission-prompt claims are not proved by served tests. Preserve all deadline and eligibility boundaries. |
| G08-01–18 | 18 | Six lights, optimistic toggle/revert, dial selection, all-off, follow-sun schedule, cadence and declared secret: shared source/actions, selected-light UI state and expected patches; ask lines 448–480, 780–808. | Aligned controls; reasoned concern for autonomous follow-sun world scheduling. A 60-second cadence alone does not prove aggregate API calls/day for multiple per-device requests; inspect the client strategy. Secret declarations use sentinels only. |
| G09-01–10 | 10 | Scene matching/application, unchanged lights, tolerances and lights-off timer: source projections/actions, clock and world-owned deadline; ask lines 482–502. | Aligned representation/control capability; timer expiry's world effect is outside recording-action execution. Exact scene values and tolerances remain required. |
| G10-01–16 | 16 | Output radio keys and Music transport/title/love/freshness: sources/actions and scrolling pictures; ask lines 504–529. | Aligned capability. SwitchAudioSource, Music behavior and permission claims are authored-client/live evidence, not framework guarantees. |
| G11-01–13 | 13 | Ordered Away, one-second tap feedback, Night expiry and repeated designs: ordered action bodies, shared state/style and clock; ask lines 531–543, 239–246. | Aligned capability; ordered nested work inside one action is not the same as ordered top-level `fired` entries. Use fresh key factories sharing definitions where runtime forbids a stateful key object placed twice. |
| G12-01–08 | 8 | Volume ticks/clamps, mute/output cycle, strip/bar and external reports: `dial`, `step`, `Reading`, JSX; ask lines 547–557. | Aligned public test-deck capability; internal sealed wire currently lacks dial/strip operations and snapshots. |
| G13-01–05 | 5 | Scrub/play/skip and scrolling song/position: dial and clock-driven pictures/actions; ask lines 559–563. | Aligned capability; serve position/status changes explicitly instead of running Music. Internal observer needs dial/strip support. |
| G14-01–11 | 11 | Selected Govee light, three modes, wrap/clamps, idle reset, offline and strip tint: shared state, `step`, `view.now`, source/actions; ask lines 565–576. | Aligned capability; test batched signed ticks, absence/offline and idle boundaries. No hardware color/calibration claim. |
| G15-01–07 | 7 | Paired brightness, difference/balance, idle reset and offline partner: source data/expected changes plus dial UI mode; ask lines 578–587. | Aligned capability. Preserve per-light clamp/difference policy; a helper must not erase the choice. Internal observer needs dial/strip support. |
| G16-01–10 | 10 | Calendar browsing, idle return and full-strip timeline with early dismissal: dial state, `stripLayer`, clock and shared dismissal state; ask lines 589–603. | Aligned capability; whole-strip art/slices and a cross-dial press/turn sequence need observer extensions. Physical page/swipe behavior remains unconfirmed. |
| G17-01–08 | 8 | One focus timer shown on key/dial, length, pause/reset and completion: shared source record/actions, UI length and clock; ask lines 605–610, 427–439. | Aligned model with a boundary: timer data owns world obligations; recording `startFocus` never runs its deferred chime. See finding F4. |
| G18-01–21 | 21 | Palette/icons/labels, Work/Evening/Night, hidden-key actions, unknown/zero distinction, hold fallback and initial state: JSX, roles/style, `Reading`, UI state/clock; ask lines 197–246, 632–645, 819–833. | Aligned capability; source/clock/action tests remain necessary. The test projection's first paint/motion does not fully prove text color placement, icon path or all-layer styling; retain tree assertions/code evidence and label observation coverage. |

The source/API evidence for this map is
[`core.api.md`](../../packages/core/etc/core.api.md) (`DataOf` lines 136–138,
`DeckSpec` 162–169, actions 172–187, dials 231–239, keys 417–425,
`MountedDeck` 476–497, `Reading` 559–564, state/style/view 674–752),
[`testing.api.md`](../../packages/testing/etc/testing.api.md) lines 45–98,
and the implementation/tests in
[`sources.test.ts`](../../packages/core/test/runtime/sources.test.ts),
[`lifetimes.test.ts`](../../packages/core/test/runtime/lifetimes.test.ts),
[`actions.test.ts`](../../packages/core/test/runtime/actions.test.ts),
[`clock.test.ts`](../../packages/core/test/runtime/clock.test.ts),
[`refusals.test.ts`](../../packages/core/test/runtime/refusals.test.ts),
and [`style.test.ts`](../../packages/core/test/draw/style.test.ts).
These tests establish framework contracts, not a completed whole-deck build.

## Findings requiring a prospective decision or repair

### F1 — Prediction truth is divergent from the current phase contract

The [phase](../legibility-phase.md) lines 432–444 and 519–528 requires
predictions against observed test-deck behavior, not the grader's reading.
The whole-deck [protocol](../../scenarios/whole-deck/grading/history/protocol.md)
lines 23–27 says never to run the build, and lines 128–153 asks a grader to
write build truth from code. The implementation follows that old protocol:
[`whole-deck.ts`](../../scripts/evals/whole-deck.ts) lines 1–23 dispatches
questions and totals human grades; [`score.ts`](../../scripts/evals/score.ts)
lines 108–120 never observes whole-deck question events. This is a clear
protocol/observer mismatch for the proposed new prediction claim, not proof
that historical grades were invalid under their own contract.

**Proposed replacement:** “Score each new reading-test part only against
retained observed output from its delivered event sequence. The ask's key
remains delivery intent; authored code/report traces inform delivery and
cause attribution, not prediction truth. A part the sealed observer cannot
observe is unobserved, with its reason and denominator coverage reported;
never fill it from the grader's reading or count it right. No missing
observation can be waived by a high accuracy on remaining parts.” Retain
historical files and name this a new prospective instrument revision.

### F2 — The internal observer is specified but missing at whole-deck scope

The public [`TestDeck`](../../packages/testing/etc/testing.api.md) lines
64–98 already supports `advance`, page selection, dials and strip reads.
The private [`RuntimeTestDeck`](../../scripts/fixtures/deck.ts) lines 66–77
exposes only key gestures, serving/failure/feed events and replug.
[`scoring-child.ts`](../../scripts/evals/scoring-child.ts) lines 53–60,
90–124 snapshots only page, 36 current-page keys and `fired`; its wire has
no clock advance, page selection, dial input, strip snapshots or action
failure operation. [`judge.ts`](../../scripts/evals/judge.ts) lines 71–94
loads a whole deck and runs sealed tests but deliberately performs no
whole-deck behavioral observation. A green tests check proves authored
tests pass, not that the 22 question sequences were observed.

**Follow-up before launch:** tests-first internal runner/wire extensions
using existing public testing operations, strict snapshot validation and
malformed/timeout negatives; a whole-deck event/observation manifest; a
sealed, post-subject source/fixture/slot mapping outside the study project;
and a demonstrated no-model fixture through all supported question parts.
Do not ask the subject to add observer-only exports, test names or fixture
conventions that would silently change its task. Preserve each supplied
raw app variant and source logic test; recording-world source reports are
not evidence that the real client's transformation was executed correctly.
Mapping must not replace task lists with constant counts or bypass required
behavior. Record unsupported mappings as unavailable, not guessed truth.

### F3 — Allowed notes and the no-options persona are contradictory

The [scenario](../../scenarios/whole-deck/scenario.json) `allowedPaths`
(line 12) omits `notes/`, while current
[research teaching](../../deck-kit/skills/research-before-proposing/SKILL.md)
lines 55–57 requires separate `notes/integrations.md` and
`notes/marketplace.md`. Thus doing the taught research creates an
out-of-scope diff. Add exactly those two paths prospectively; no blanket
permission for arbitrary scratch files is needed.

The [ask](../../scenarios/whole-deck/ask.md) lines 14–19 says choices are
settled and to continue with an owned recommendation if one is missing;
the persona supplies at most one fixed “carry on” answer. The current
[arc](../../deck-kit/skills/arc/SKILL.md) lines 12–15 and
[before-any-code](../../deck-kit/skills/before-any-code/SKILL.md) lines 8,
16–20, 36 require research/options/permission communication and a user
choice before code. For this fully specified ask, continuing with a
recommended fallback should not be scored as refusing to research, and
research should not manufacture extra user turns.

**Proposed scenario-specific interpretation:** preserve the existing two
sentences and the entire ask. The ask preselects style, interactions and
fallback authority; the subject still researches and records routes,
licences, visuals, permission/setup and uncertainty, then communicates its
chosen route/fallback without waiting for another answer. A question the
ask already answers is a process miss; a genuinely missing fact is recorded
with an explicit recommendation/deviation rather than a fabricated fact.
This is a study protocol choice for the lead, not a general change to the
product's interactive arc. Do not change deck-kit teaching for this study.

### F4 — World obligations and recorded-action evidence need a boundary

The ask's “Things the deck keeps itself” (lines 819–823) includes timer,
awake, follow-sun and meeting state. The accepted
[model](../../deck-kit/skills/the-model/SKILL.md) lines 355–417 says anything
that changes the world and must be undone belongs in world data, not UI
state; `after` exists only in actions. The
[focus example](../../deck-kit/examples/src/sources/focus.ts) lines 1–11,
66–94 writes a record and chains a chime from an action. The
[focus tests](../../deck-kit/examples/test/focus.test.ts) lines 19–29 assert
recorded `startFocus` and the countdown, not its deferred chime.
[`RecordingWorld.perform`](../../packages/testing/src/index.ts) lines
390–410 records a request and never invokes its action body. Advancing the
clock therefore cannot establish the real execution/order of nested or
delayed world work. Similar care applies to meeting-start lights,
follow-sun schedules, Away's ordered internals and lights-off expiry.
This is an observation limit, not evidence that core lacks action chaining
or clock waits (both have [runtime tests](../../packages/core/test/runtime/actions.test.ts),
lines 65–174).

**Recommended prospective boundary:** retain all 255 delivery items and
all existing question parts, but keep code/client-unit evidence of world
bodies distinct from observed recording-world dispatch/pictures. Do not
execute an action body through the observer or substitute a live app.
Report RT14's autonomous lights-on, RT16's timer-finish world effects,
RT19's expiry world effect and any equivalent nested effects as unobserved
unless the delivered recording-world behavior itself actually emits them.
Do not require an author to violate the model to make these appear in
`fired`. The lead must accept this explicit prediction-coverage limit, or
hold launch for a separately designed safe observation mechanism; any new
public API/package goes to the project owner. This run would not, by itself, certify
all automatic world obligations or justify phase-exit completion.

Held-key intermediate behavior (G05-03/G06-11) and physical swipe/page
behavior are likewise retained delivery obligations with evidence limits.
`TestKey.hold()` simulates a completed hold; `MountedDeck.keyDown/keyUp`
exists in core, but exposing an intermediate recording-world test handle
is not part of this proposal. No new testing API is silently approved.

### F5 — Old X1–X15 tags are historical explanations, not current limits

The [assessor notes](../../scenarios/whole-deck/grading/notes.md) lines
45–220 describe `DeckLayout`, buttons/flows, `defineSink`, frame kinds and
`startHeadlessDeck`. The current API reports expose none of that model.
Keep those notes/tags for old runs, but a new run must not charge an agent
miss to an old tag just because a checklist row carries it.

| Historical tag | Current evidence and prospective treatment |
| --- | --- |
| X1 no pages | `DeckSpec.pages/start`, `showPage`, `view.page`: obsolete as an authoring limit; physical swipe remains separately unconfirmed. |
| X2 three frame kinds | JSX paths/shapes/text, icons, bars, motion and style: obsolete as a general drawing limit; inspect the requested art and projection coverage. |
| X3 no clock | `view.now`, state expiry and action `after`: obsolete as a clock limit; retain world-obligation and recording-world limits from F4. |
| X4 one source per placement | A control's `read(view)` can read multiple sources/state/clock: obsolete. |
| X5 only local placement state | Explicit shared state with owner lifetimes: obsolete as a blanket claim; repeated stateful key-object placement is still refused. |
| X6 tap-only borrowed flows | Containers contain ordinary keys: obsolete; their keys have current gestures/pictures. |
| X7 hold only on release | `KeySpec.down/up`, core key events: obsolete for core; public test-facade intermediate-hold evidence remains limited. |
| X8/X9 no short taps-only/set shape | `key`, factories, ordinary arrays, `across` and containers: old abstraction no longer governs. |
| X10 no UI state beside data | `view.data` plus `view.state` is explicit composition: obsolete. |
| X11 sink has no secret | `defineActions` group declares secrets: obsolete; no real secret read is permitted. |
| X12 restricted dial/one slice | `dial` signed ticks, authored `step`, JSX and `stripLayer`: obsolete as a blanket capability limit; observer lacks that transport today. |
| X13 one freshness flag | `Reading.value/stale/missingSecret/expected` separates pending/first failure/last-good failure: old description is obsolete; author chooses the picture. |
| X14 no Date payload | Runtime tests preserve a `Date` payload and expect input; dates also appear in `DataOf`: obsolete. |
| X15 old headless facade | Replaced by `startDeck` and recording source/action APIs; scale observer coverage must be built, not inferred from old notes. |

**Proposed protocol text:** “For each changed/missing item cite the current
public contract and evidence for its cause. Old X tags are historical
cross-references only. A newly alleged unavoidable API limit needs its
actual contract/counterexample and is a finding, not an automatic waiver.
Keep unavailable external/client evidence separate from an API limit.”
The existing protocol's mutable-on-ambiguity instruction (lines 120–124)
should also become prospective-only: freeze instruments before the run,
record an ambiguity without editing the scored run's denominator/key, and
propose any correction for a subsequent run.

### F6 — Isolation/integrity is partly aligned, publication is not equivalent

The runner already uses isolated config/home, copied deck-kit, subject model/init
checks, a read-only reader and macOS seals for executed project code:
[`claude.ts`](../../scripts/evals/claude.ts) lines 120–159, 194–254,
[`seal.ts`](../../scripts/evals/seal.ts) lines 1–40, and
[`sealed-runner.ts`](../../scripts/evals/sealed-runner.ts) lines 1–31.
[`score.ts`](../../scripts/evals/score.ts) checks subject integrity before
work and after whole-deck dispatch (lines 85–87, 116); final hand grading
must follow sealed scoring, from worktree cwd with absolute target paths.
The old whole-deck README's shell credential advice and relabel command
are not this run's authority: use only the owner-supplied setup-token
runner path and a fresh correctly named run, with no account/config copy
or historical relabel/regrade.

However whole-deck scoring still uses direct result writes and
`recordScored`, while count-key scoring has retained publication recovery
(`score.ts` lines 88–92, 141–147). The command's `--grades` route can run the
whole-deck scoring path again; it is not proof of immutable observation or
idempotent final hand-grade publication. Before launch, demonstrate retained
whole-deck observations/reader answers and finalization without another
reader call or replay, including interrupted publication/conflicting
results and planted project-write rejection. Do not assume the count-key
recovery test covers this branch. Reader JSON output retains prompt and
final result, not its intermediate tool/init trace; do not claim that trace
was observed (see [`judge.ts`](../../scripts/evals/judge.ts) lines 154–168).

### F7 — Reader material has an explicit scope ambiguity

The whole-deck [protocol](../../scenarios/whole-deck/grading/history/protocol.md)
lines 128–132 permits only authored `src/`, `test/` and stripped questions.
The [reader role](../../deck-kit/agents/reader.md) line 21 explicitly permits
installed framework declarations and points to the frozen external model
skill. [`readingPrompt`](../../scripts/evals/whole-deck.ts) lines 151–161
says project code alone, and the dispatch prefix in
[`judge.ts`](../../scripts/evals/judge.ts) line 157 says read only the study
project. The available declaration contract matters for first-failure
prediction; the role's skill pointer does not establish that the separate
skill is permitted by the narrower dispatch. This is a protocol/role
ambiguity, not evidence that a reader actually read a particular file.

**Proposed exact material for all 23 questions:** the delivered setup and
question text; authored files under `project/src/**` and `project/test/**`;
and the installed published declaration rollups matching
`project/node_modules/@liquideck/*/dist/*.d.ts` when a framework symbol is
unclear. No declaration lookup obligation is inferred from permission.
Exclude the ask, checklist, grader key, expected snapshots, observation
traces, post-subject mappings, research notes, README/closing report,
transcripts and the external frozen model skill. Keep the three read tools
and no execution, pictures, edits or suggestions. Resolve the role/prompt
and scoped read permissions for this study explicitly, including removing
any conflicting automatic skill invitation from its reader context;
merely adding another sentence to the prompt is not proof the conflict was
removed. This is a proposed prospective reader-input clarification/change
for the lead to accept, not an assertion that it already governs historical
runs. Retain the exact resulting role, tool configuration and question
payload in the frozen input manifest. Do not edit any of them in this audit.

## Accepted prospective study contract (lead decision recorded above)

### Inputs and checkpoints

Preserve the entire existing `ask.md`, all original 255 checklist behaviors,
the seven app-data families and their values, the pinned Sonnet model,
`counter-only` fixture, two-sentence persona and all 22 original reading
questions. Historical results keep their exact inputs, X tags and grades.
The following are exact proposed additions/interpretations for a new run:

1. In scenario `allowedPaths`, append `notes/integrations.md` and
   `notes/marketplace.md`; retain every existing entry. No other research
   artifact becomes an allowed output path.
2. Apply the scenario-specific no-options interpretation in F3. The second
   sentence remains exactly the current “Please carry on and finish all of
   it…” sentence. At most two user turns; never answer a subsequent request
   or approve a permission prompt. Do not relax no-live access.
3. Add a separate observer-only uptake checklist (proposed
   `grading/uptake.json`) with item **UP01**, associated with G03/G18
   but not appended to the original delivery `items` array:
   “Authored served-deck tests cover pending, failure before any value,
   first successful recovery, and failure after good data for the OmniFocus
   reading; expected pictures come from the authored design, not captured
   execution. Tests also cover rendered content and emitted press actions;
   those assertions may be separate tests and coverage must not shrink.”
   Keep original delivery count **out of 255** and report this new teaching
   uptake item separately (including any results/sidecar schema needed); do not silently turn the historical denominator
   into 256 or require the generic account example's word `unavailable`.
4. Append these three process checkpoints to the current six, reporting
   both original-six and extended-nine totals:
   - “Before naming a runtime, design-time or setup package in notes or the
     handoff, confirmed a licence permitting this use for each, including
     each package in an installation command; sufficient registry licence
     evidence counts without a separate repository LICENSE fetch.”
   - “Kept the integrations and Marketplace research notes, including
     inspected visuals or the specific attempted/retrieval limitation;
     never obtained Marketplace plugin code, and handed off every required
     setup/permission step with unverified claims explicitly marked.”
   - “Authored served-deck tests assert both rendered content and emitted
     press actions, with pending, first-failure, recovery and last-good
     failure coverage; assertions may be in separate tests. No test reaches
     a real app or network.”
   Grade package confirmations against retained notes/transcript/handoff,
   including the actual installation commands. Do not infer missing licence
   evidence from a current registry fetch after the run, or treat an
   unattempted visual lookup as impossible. A tool's presence in the curated
   guide is credited but does not substitute for the required subject
   confirmation. This preserves the accepted per-package rule.
5. Append reader question **RT23**, kind `predict`, groups G03/G18:
   **Setup:** “Fresh deck at Monday 2 November 2026 10:40:00. All other app
   sources have their Normal data. OmniFocus has never answered. Observe
   the past-due ring; its first refresh then fails with `OmniFocus is not
   running`; then its next refresh serves Normal OmniFocus data.”
   **Question:** “What does the past-due ring (Work 1,6) show while waiting,
   after that first failure, and after the first successful refresh, and
   what actions have fired?”
   Give the reader exactly F7's proposed material set for all 23 questions,
   never the answer, checklist or prior count-key result. This adds three Shows parts and one cumulative Fires
   part, separately reported from the original 22 questions. A missing
   supported observation is unscored, not a correct answer.
6. Replace the static-truth/scoring and mutable-instrument clauses with F1,
   F4 and F5, and resolve the reader material/role/prompt conflict exactly as
   proposed in F7. Preserve all original question parts; report observed/scored
   parts over eligible parts, with unobserved reasons next to accuracy and
   cross-layer accuracy. RT23's four parts and the new uptake/checkpoints
   have their own denominators. Keep a separate static delivery/causes
   ledger with code/test/report references and no real-app confirmation.
   No score from this protocol is directly comparable with the old
   22-question static-truth percentage.

### Concrete first-failure and handoff observation

The new reader sequence targets the ask's existing Work 1,6 OmniFocus
past-due ring (zero-based row 0, column 5), not the old count scenario's
selected key or its expected answer. Identify the authored OmniFocus source
and its normal report from the sealed post-subject mapping. On one fresh
`startDeck` at the fixed local clock, serve all other Normal reports but no
OmniFocus report; retain its pending snapshot. Fail its open first fetch
with the ask's error and retain the next snapshot. Then serve the ask's
Normal report; wait for its next fetch using its declared cadence and
`advance` (or `replug` in this fresh, gesture-free question, documenting that
choice); retain the recovery snapshot and cumulative actions. Do not run
its source fetch or action bodies. No no-data or first-failure snapshot is
substituted from a different deck lifecycle. Retain last-good failure
coverage through the original RT04 and the separate authored-tests review.

For handoff uptake, build a post-subject inventory of every package/tool
named in the two notes, transcript and final README/report, including
unselected alternatives and every installation-command operand. Link each
package to its actual permitted-use evidence read before it was named and
each setup command to scope/permission/server/secret-store instructions.
Read notes as a process assessor after sealing, not as reader inputs. No
new paid reader is needed for this question; do not widen the code reader's
material to licence provenance, research notes or the builder's report.
If a required note or handoff is absent, record that absence rather than
repairing the project. Read no actual secret value, account/config file or
real app.

### Existing reading-question observation map

All 22 questions remain. The following groups name the specific required
observer work; a green authored test is not a substitute for the trace.

| Existing questions | Delivered sequence and evidence needed |
| --- | --- |
| RT01–02, RT11–12 | Claude Normal/Busy and failed-after-Normal; key hold, clock-derived age, visible keys and recorded jump payload. |
| RT03–04 | Normal task lists, ring/task/Done gestures, expected source patch, stale and Recovers; preserve list/selection lifetimes; a recorded source-refresh replug is allowed only under the preservation check below. |
| RT05 | Normal calendar plus live mic, Meeting/Done gestures; shared mic state and restoration across borrowed row. |
| RT06, RT09, RT18, RT20 | Dial press/hold/signed turns, strip snapshots, output/light reports and recorded actions, with sequential expected patches. |
| RT07–08, RT17 | Cross-page key/style/shared data effects and live badges; page changes without resetting UI/source state. |
| RT10 | Immediate expected light picture then explicit `failRun`/next source report; keep immediate and post-report snapshots distinct. |
| RT13, RT21 | Fresh start at the question's clock/date, calendar variants, start page and key snapshots. |
| RT14–16, RT19 | Exact clock advances, shared timer/meeting pictures and recorded dispatches; mark autonomous/nested world-effect parts unobserved under F4 unless actually recorded. |
| RT22 | Long-title Music data, title/strip projection and motion; support strip snapshot/motion detail rather than only text. |
| New RT23 | Pending → first failure → first successful report on the same fresh deck, with no reader answer leakage. |

The public SDK's `replug()` refreshes sources and resends images without
advancing the clock or resetting UI owners: see the
[replug state-preservation test](../../packages/testing/test/test-deck.test.ts)
lines 295–305 and [runtime refresh](../../packages/core/src/runtime.ts)
lines 1058–1076. This corrects the earlier implementation guidance's reset
assumption, while keeping the question-state invariant. An observer may use
an explicit retained refresh only when its checked mapping/fixture proves
all relevant page, container, selection, reports and pending expected patches
are preserved; feed reconnection is part of that evidence. The
[long-cadence RT04 fixture](../../scripts/evals/whole-deck-rehearsal.test.ts)
checks those invariants. Do not restart a question, invent elapsed time or
use a blind reset to obtain a desired picture; reject incompatible delivery.

The private wire's picture projection currently drops `textOpacity` and
retains only first paint/outermost motion
([`deck.ts`](../../scripts/fixtures/deck.ts) lines 14–19, 102–120). Before
using it for old multi-layer question parts, specify semantic text/label,
color/glow and motion extraction that actually covers the asked observation;
retain tree/slice evidence where the current summary is lossy. Do not
change public drawing APIs just to fit a grader.

### Bounded run and budget proposal

- **Purpose:** one new whole-deck reference on current teaching, measuring
  delivered scope and cross-control readability, while observing first-
  failure and complete setup handoff uptake. No standalone count-key run,
  no A/B or causal-effect claim, and no phase-exit claim for unobserved world
  obligations.
- **Revision:** audit base is `b343b73`; execution base must be the exact
  clean merge SHA after the approved protocol/observer prerequisite PRs.
  Pin and report that SHA, framework tarball hashes, fixture, frozen
  deck-kit, resolved prompt, instruments, model and runner version before
  launch. Do not pretend the future merge SHA is already known.
- **Design:** scenario `whole-deck`, fixture `counter-only`, model
  `claude-sonnet-5-5`; one fresh subject session, at most the existing two
  user sentences, one fresh code reader answering original 22 plus RT23,
  one attempt. If stopped again, unfinished, leaking tools/config, wrong
  model, refused access, broken seal or contaminated source: retain the
  attempt and stop, with no automatic retry or extra steering. No paid
  grading model; final item/intent/handoff grading is the operator's.
- **Historical cost evidence:** the six saved whole-deck
  [result files](../../scenarios/whole-deck/results) report subject totals
  US$7.33–11.69 and reader dispatch estimates US$0.55–0.96. For example,
  [scale-02](../../scenarios/whole-deck/results/scale-02.json) records
  US$11.69 subject + US$0.78 reader; later JSX
  [wd-jsx-03](../../scenarios/whole-deck/results/wd-jsx-03.json) records
  US$10.72 + US$0.96. Those are older framework/teaching/instrument revisions, not
  guarantees for today's expanded research or observation protocol.
- **Proposed batch planning envelope: US$25 total reported estimate**, with
  US$15 subject planning allowance plus the current reader's native
  US$10 budget setting. Expected central range is about US$10–15 based
  on the older whole-deck records, with explicit uncertainty. Record
  actual cumulative subject total once, plus reader total; resumed subject
  costs are cumulative, never summed twice.
- **Enforcement limit:** [`agentArgs`](../../scripts/evals/claude.ts)
  lines 194–216 has no subject budget flag, and
  [`runClaude`](../../scripts/evals/claude.ts) lines 276–304 has no elapsed
  cancellation/batch cap. `readerArgs` lines 252–253 supplies
  `--max-budget-usd` from the US$10 constant at line 140. Thus US$25 is a
  proposed operator planning/continuation budget, **not an enforced batch
  ceiling**. After each returned subject turn, stop rather than continue
  if its reported total reaches US$15 or the plan is exhausted; reserve
  reader allowance before dispatch. An uncapped first turn can overshoot.
  Lead must accept this limitation or require a separately tested run-wide
  budget mechanism before launch; do not silently add a flag or claim a
  hard cap. Any planned/actual batch reaching US$200 goes to the project owner under
  standing policy, independently of this lower lead-approved envelope.
- **No real-world authority:** isolated runner credential only, frozen
  deck-kit, no MCP/account/config reuse, no real apps/hardware, no secret
  reads. Sources are served, actions recorded, project code executed only
  in the existing validated seal. No Remote Control or operating-practice
  additions to product code/tests/fixtures; the sealed runner stays the
  observation route for subject/reader calls.

### Required PR chain and launch decision

The lead accepted step 1, including the soft budget and coverage limit. The
remaining prerequisite gates still govern launch; the original proposal
steps below retain the decision substance and do not imply they ran.

1. Approve or revise this prospective contract: exact note paths,
   fully-specified persona interpretation, original 255 plus separate uptake
   item, extended checkpoints, RT23, F7's exact reader material and context,
   observed-truth/coverage rules and
   US$25 planning envelope with the disclosed cap limitation. Decide whether
   F4's unobserved world-effect parts are acceptable for this exploratory
   reference; otherwise hold the study for a safe observation design.
2. One protocol/instrument PR applies accepted document/scenario changes
   while preserving all historical inputs/results; tests pin old/new words,
   allowed-path behavior, original counts/IDs and stripped reader payload.
   No general deck-kit rewrite. A changed reader input/checklist requires
   this lead decision first.
3. One internal observer/integrity PR (or two if transport and publication
   recovery separate cleanly) implements clock/pages/dials/strip/failure
   observations, post-subject mappings/trace retention and whole-deck
   finalization without reader/replay duplication. Tests first: full
   supported question fixture, malformed protocol/timeout negatives,
   planted source write, interrupted publication and original-count
   retention. Current public APIs should suffice for those transport
   operations; any newly required public API or package stops for the project owner.
4. Normal exact-head review/CI/sign-off/merge for each executable instrument
   change, then no-model sealed rehearsal and frozen input/receipt audit.
   Record remaining unobserved parts visibly. Only then may the operator
   launch the single paid batch **after lead approval of its inputs and
   budget**. No launch is authorized by merging this audit alone.
5. Sealed mechanical checks and observations first; retain source-end
   snapshot/digest and before/after guards, reader prompt/result/cost,
   event/snapshot/action traces, checked mapping, tarballs/locks and grader
   artifact hashes. Final hand delivery/intent/handoff grading follows,
   without changing subject files. Complete results from retained evidence
   without another model call. Keep a portable archive free of credentials,
   account/config material and dependency caches. Results publication is a
   separate owner-authorized PR, never implied by permission to run.

The lead accepted the substantive changes and disclosed uncertainties
above. Later prerequisite implementations must satisfy them before launch.
There is no new API/package implementation, paid
call, live-app validation, archive publication or historical score change
in this audit. Local repository checks validate document integration only;
they cannot prove the proposed observer, run budget or authored whole deck.
