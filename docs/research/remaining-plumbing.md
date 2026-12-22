# Remaining plumbing in the OmniFocus count decks

**Proposal, 2026-11-05; design only.** Keep the existing source, reading,
shape, action and test-deck vocabulary. Address client-fixture construction
first, using a narrow, client-derived input contract in the source's logic
and explicit test data. Reuse the shape's existing inferred types where
that avoids restating a record. Keep explicit source names, boundary date
conversion and the local `started()` test helper. No new public API is
recommended on this evidence alone.

The important distinction is between removing repeated representation and
removing a choice. A framework can relieve authors of manufacturing unused
client fields. It must still let them choose which tasks count, what a
missing deadline means, how stale data looks, and what a press opens.

## Evidence and counting method

The comparison reads all kept deck, source, key and test files for
jsx-13–17, without running or changing them. The result snapshots are not
all on main. These immutable revisions define every historical location
in this document:

| Evidence | Revision and location |
| --- | --- |
| Current repository contracts and teaching | `origin/main`, `fbd2432b9f74c48dd6dbafeab6e93db501586239`, also this work's starting HEAD |
| jsx-13–15 kept code and recorded classifications | `origin/baseline-4`, `16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb`, under `scenarios/omnifocus-counts/results/` ([tree](https://github.com/mike-north/liquideck/tree/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results)) |
| jsx-16–17 kept code and recorded classifications | `origin/baseline-5`, `11d0fcdc116fba27638abfd6affc3c3f87e98409`, under the same directory ([tree](https://github.com/mike-north/liquideck/tree/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results)) |
| Baseline interpretation and limitations | An unpublished baseline report |

To recover a historical file, use `git show <revision>:<path>`, then number
its physical lines from 1. Paths in the ledger below are relative to
`scenarios/omnifocus-counts/results/code/jsx-N/` at the revision above.
Links point to those revisions so later result-PR merges cannot move the
evidence. The baseline report's relevant conclusions are restated here and
checked against kept code and result JSON; the report is not needed to review
them.

This is a **cause audit of the saved plumbing ledger**, not another scoring
pass. For each `results/jsx-N.json`, take `intentShare.intentLines` and
`intentShare.plumbingLines` as recorded. The scrutinized denominator is
their sum. Take each `intentShare.plumbing` location once and assign one
primary cause; the appendix enumerates every location. All 225 entries
resolve to the saved source line text, with no duplicate locations within
a run. Repeated occurrences in different files or runs count separately.

The governing rubric in [the legibility phase](../legibility-phase.md#measurement)
sets aside imports, ordinary declaration/closing lines, braces, re-exports
and bare JSX openings/closings. It counts what a reviewer scrutinizes,
rather than physical file size. The saved ledgers include substantive type
declarations, fixture members and some call-wrapping lines; they remain in
this audit exactly as saved. In particular, jsx-17's split `listing`
declaration counts four saved lines, while jsx-16's closing cast counts
one. Reformatting those lines here would change the historical unit.

No fresh exclusion pass, fractional rescoring, new reader, runtime verdict
or causal claim about teaching is implied. Notes, transcripts, dependency
code and setup instructions are outside these code-line denominators.
jsx-18 is excluded: it has no completed implementation or intent score.

| Run | Recorded intent | Recorded plumbing | Scrutinized denominator | Recorded share, rounded | Plumbing in `src` / `test` |
| --- | ---: | ---: | ---: | ---: | ---: |
| jsx-13 | 89 | 33 | 122 | 73.0% | 5 / 28 |
| jsx-14 | 115 | 37 | 152 | 75.7% | 5 / 32 |
| jsx-15 | 104 | 62 | 166 | 62.7% | 5 / 57 |
| jsx-16 | 93 | 37 | 130 | **71.5%** | 7 / 30 |
| jsx-17 | 95 | 56 | 151 | **62.9%** | 6 / 50 |
| Audit population | 496 | 225 | 721 | No new aggregate run score | 28 / 197 |

Seven mutually exclusive causes account for the saved plumbing population:

| Cause | Meaning | 13 | 14 | 15 | 16 | 17 | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| R | Restated record/list/face types and client type extraction in production modules | 2 | 2 | 2 | 4 | 3 | 13 |
| N | Explicit source name matching the export's spelling | 1 | 1 | 1 | 1 | 1 | 5 |
| D | Boundary date conversion and the undated-task guard | 2 | 2 | 2 | 2 | 2 | 10 |
| C | Source-logic test fixtures, client stand-ins, fixed dates, helper/call wiring and rejection setup | 10 | 13 | 40 | 20 | 39 | 122 |
| F | Source-report fixtures for control and preview tests | 8 | 4 | 6 | 2 | 0 | 20 |
| S | Starting a fresh test deck, including the local helper and split startup options | 10 | 14 | 11 | 8 | 8 | 51 |
| V | Portable-image checks classified as plumbing in the saved ledger | 0 | 1 | 0 | 0 | 3 | 4 |
| Total | | 33 | 37 | 62 | 37 | 56 | 225 |

The causes explain where the authoring cost landed. They are **not a count
of safely deletable lines**. Tests contain 197/225 (87.6%) of the saved
plumbing. C alone is 122/225 (54.2%); startup S is 51/225 (22.7%). Both
contain mixed lines whose concrete values express the test's world.
Production-only scrutiny would conceal the largest cost.

## Why 71.5% becomes 62.9%

The recorded arithmetic is unchanged: jsx-16 is `93 / (93 + 37)`, or
71.538…%; jsx-17 is `95 / (95 + 56)`, or 62.913…%. The difference is
about 8.6 percentage points. Intent increases by two lines; plumbing
increases by nineteen, making the denominator twenty-one lines larger.
Production plumbing actually decreases from seven to six; test plumbing
increases from thirty to fifty.

The cause delta accounts for all nineteen added plumbing lines:

| Cause | Change from 16 to 17 | Evidence |
| --- | ---: | --- |
| C: source test construction | +19 (20 → 39) | jsx-16 test 15–35 makes a small `Fake` and a cast list call; jsx-17 test 17–57 constructs a full client task and wraps a typed list call |
| R: production types | −1 (4 → 3) | jsx-16 source 33,37–39 versus jsx-17 source 52,55 and key 31 |
| F: separately declared report fixtures | −2 (2 → 0) | jsx-16 key test 14,16; jsx-17 puts its values directly in startup line 22, already counted under S |
| V: image checks | +3 (0 → 3) | jsx-17 key test 58–60 |
| S, N, D | 0 | Eight startup, one name and two date lines in each run |
| Net plumbing change | **+19** | 37 → 56 |

jsx-17's full task construction is the largest concrete difference; C also
includes other source-test wiring, so the +19 is not solely a fixture-body
delta. Its test 18–47 supplies notes, creation dates, counters and other
fields unused by the counting function at source 62–74. The fixture
matches the broad SDK return type even though the logic reads only three
fields. It still needs a cast to represent no deadline at test 41 and an
ISO wire date at 123. jsx-16 avoids most full-record defaults, but pays for
its own `Fake` interface, field mapping and `as unknown as ListTasks` at
test 15–32. jsx-15 repeats the full-record pattern at test 16–44 and has
the highest plumbing count in this five-run population.

These are different kept designs, not a controlled rewrite of identical
behavior. jsx-16 shows a dim numeral zero and uses the two days after
today; jsx-17 shows a dim check and uses tomorrow only. Source 16:52 and
17:64 establish the different windows, even though both constants say 2.
The report explicitly leaves app-default equivalence unverified. Neither
window can be silently standardized to shorten code.

The shares also do not establish correctness or whole-deck readiness.
The report records a first-failure prediction miss in 16, an omitted
missing-secret hint in 17, and source-action placement failures in both.
Those are separate concerns; moving a URL or improving a fixture does not
repair a recorded arc grade or retroactively improve an intent share.

## What can be absorbed, and what must remain expressible

### Repeated shapes and names

There are three distinct repetitions. A shape describes the reports the
deck accepts; a TypeScript type describes values a helper manipulates; a
display table describes the choices a key offers. Matching field spellings
do not make these one responsibility.

Current `defineSource` already returns `Source<DataOf<Shape>>` and checks
`fetch` against that shape ([source.ts](../../packages/core/src/source.ts),
lines 100–125, 202–212). `DataOf` and `FieldValue` are public existing
types ([shape.ts](../../packages/core/src/shape.ts), lines 69–97). Reuse a
literal shape and `DataOf<typeof task>` for a record that really is the
same record. Derive a list-name union from the owning shape or design
table instead of restating its string literals. Let a count-returning
function infer its object where an independently maintained interface
adds no semantic boundary. No new extractor is needed for these cases.

This can replace restated structure, but it will not eliminate every
annotation. `ListTasks` extracts an external operation's contract; a face
type names a presentation projection. A named type may be useful if it
states a real boundary. Core's `key` already infers what `read` gives
`show` and presses ([controls.ts](../../packages/core/src/controls.ts),
lines 32–54, 297–299); a new face adapter is not warranted by one alias.
Also, `Source.shape` is exposed as `DataShape`, not the original literal
type. Do not suggest that `DataOf<typeof omnifocus.shape>` recovers its
precise fields. Keep the literal shape if it is the intended type source.

The record variant matters: jsx-14's helper guarantees a dated task
(`due: Date`, source 43), whereas its published shape permits a missing
date (`"due?"`, source 29). Reusing the wider report type uncritically
would lose that helper invariant and can add guards instead of removing
them. Likewise, jsx-13–15 return task lists supporting task selection;
jsx-16–17 return counts. Replacing lists with counts would remove future
task-opening/cascade capability, and jsx-14 already uses the first task
on tap. That is a product choice, not a boilerplate cleanup.

The five N lines are a different case. The current contract deliberately
requires an authored name. The comment at [source.ts:10–17](../../packages/core/src/source.ts)
explains why: runtime identity is the source object; the name labels logs
and refusals; bundled code has no reliable export name or source maps;
factory-created sources may have no export. `SourceSpec.name` also supplies
the name shown by expected changes and must be unique within the deck.
[The existing design research](paradigm-simplification.md#3-open-questions-answered),
question 10, retains source names; current teaching gives the packing and
factory rationale at `build-a-key`, lines 31–38. Keep that decision.
Inferring a name from a JS variable is not available to an ordinary
runtime function.

### Date conversion

The ten D lines are five conversion/guard pairs, present in all five
sources. `parseDate` already absorbs strict parsing, calendar validation,
local date-only semantics and error behavior. Its current declaration
and [date contract](../date-parsing.md) distinguish nullish absence from
malformed input. The shape validates a returned `Date`; it cannot repair
a count computed earlier from an unreadable string.

Keep conversion at the client boundary before comparisons and counting.
The choice to omit an undated task from a due count remains app intent,
even though the historical rubric puts the guard in plumbing. A different
deck may display undated tasks in their own list. Do not make the source
runtime drop records or turn a bad date into absence.

The guide's versioned finding is specific: `@macts/omnifocus` 0.2.0 declares
`Date` while returning JSON without parsing it
([integration guide](../../deck-kit/integrations/omnifocus.md#due-dates-by-route),
lines 276–299). This research relies on that repository evidence, not a
fresh client release or live-server check. A future client correction
belongs to that client's contract. It would still have to distinguish
valid dates, legitimate absence and malformed data. It would not eliminate
the deck's decision about undated tasks or calendar windows.

### Typed clients and stand-ins

C is the largest category, but manufacturing an entire SDK `Task` is not
a responsibility of core or of the recording world. The SDK describes an
app response; LiquiDeck's source owns what that response means to the deck.
A schema for the source's output cannot manufacture the source client's
input, because fields and semantics differ before projection.

Prefer a source-local logic boundary whose required fields are selected
from the client's types, rather than a handwritten imitation or a cast to
the full task. For jsx-17's counting policy, those fields are effective
deadline, effective completion and effective dropping. jsx-16 additionally
reads own completion/drop flags; jsx-13–15 also need id and name. Select
only what that particular logic consumes, preserving those differences.
The real client operation must remain assignable at the fetch boundary.
Keep any query options, result discriminants, pagination/completeness
checks and rejection semantics that the chosen route actually needs.

The declared/wire-date mismatch needs an explicit boundary type, not
`Partial<Task>` masquerading as a complete task. Derive the unaffected
fields with `Pick`, then state the accepted date representation at that
boundary and normalize it with `parseDate`. Absence is a deliberately
absent optional property or null where the wire permits it, rather than
an assertion that null is a `Date`. A changed client field name/type must
fail the type check; reading another field must require expanding the
boundary and its fixtures. Tests should not silently receive default
values for newly consumed fields.

This is a **proposed refinement of the source-logic seam**, not a claim
that a tiny object is currently assignable to `ListTasks`. Today's teaching
at `build-a-key:131–149` requires the client's own call type, explicitly
rejects a restated interface, and mentions `Pick` for task fixtures. A
narrower return contract would need that rule reconciled in a later,
authorized teaching change, while retaining the actual client's argument
types and compile-time assignability. For a typed SDK response that is
already truthful, an ordinary client-derived subset is enough. For this
version's incorrect date declaration, the local boundary must document
the difference instead of claiming it came from `Pick` alone.

Keep two tests distinct: source logic on explicit client answers, and
controls on served source reports. `serving` never executes fetch. It
cannot prove date conversion, completeness or counting. A source-test
fixture must exercise inherited effective deadlines, wire strings,
absence and invalid dates; key tests still need loading, first failure,
retained stale data and missing-secret behavior. The baseline report's
optional-property failure in jsx-17 is another reason to represent
absence deliberately, not to weaken types globally.

### Test-deck setup and report fixtures

S counts 51 saved lines, and F another 20. A startup call often combines
plumbing with the entire premise of a test: local time, delivered counts,
no report yet, or a missing secret. All five runs already use a local
`started()` helper. Replacing the repeated call to that helper with a new
framework call would not remove a line.

Current [testing declarations](../../packages/testing/src/index.ts)
and `build-a-key:274–291` deliberately keep defaults in the test file:
one parameterless, commented start for the common world; explicit
`startDeck` for different worlds. `StartDeckOptions.at` is required.
`serving<Data>(source, data: NoInfer<Data>)` already checks report data
against its source, so a generic report-fixture builder is not needed for
three numeric fields. Fixing time and zone, isolating each deck and
expressing which sources have answered are necessary even with shorter
syntax. Omitting `data` must continue to mean an unanswered source, not
zero or automatically generated sample data.

Keep source reports suited to the chosen behavior. Lists in jsx-14 tests
exercise which task opens; numbers in jsx-16–17 test counts. Dummy task
titles and dates can be centralized locally where irrelevant to a count
picture, but ids and ordering cannot disappear from task-opening tests.
Never satisfy `serving` by running the production fetch, reading real
secrets or constructing a real app client.

The four V lines exercise SVG size/encoding rather than OmniFocus policy.
They are no reason to add a second image-testing API. Keep the portable
preview worked examples; a future teaching decision could distinguish
framework serialization guarantees from app picture expectations without
deleting the examples or editing these historical tests.

## Options, costs and product decisions

Costs below are relative design/maintenance costs, not elapsed-time or
line-savings forecasts. The observations are five small count decks, not
evidence of a recurring whole-deck consumer for a new abstraction. Every
option below is proposed; none is implemented or accepted by this file.

| Option | Benefit and cost | Boundary and exact decision before a public API |
| --- | --- | --- |
| **A. Reuse existing types and narrow the local client-logic seam** | Best fit for the 122 C lines and part of R. Low framework cost; moderate source-contract/teaching work because the current exact-call rule must be reconciled. A local projection can itself become boilerplate if repeated without need. | **Recommended next design choice.** Decide whether source logic may consume a client-derived subset of its answer while the real call's arguments and assignability stay checked. Explicitly permit a documented wire-date boundary where the published client type is inaccurate. This requires no LiquiDeck public API and authorizes no edits in this PR. |
| B. Add a public source-value type extractor | Could make extraction from an existing `Source<Data>` shorter when the literal shape is unavailable. Small runtime cost (none), but permanent public naming, variance and declaration-test obligations. It cannot narrow an SDK task input or infer a schema. | Decide: **Should consumers have a public, type-only operation that extracts precisely the data of `Source<Data>`, including a feed's stamped-event list, independently of `DataOf<Shape>`?** Accept only with a concrete consumer that current shape/return inference does not cover. Keep `DataOf`'s meaning unchanged; choose the new spelling through API review. Do not add aliases or competing meanings to `DataOf`. Not recommended now. |
| C. Name sources through a registry or build transform | Might remove five N occurrences, at the cost of another authoring/build boundary and factory/duplicate-name rules. A registry moves naming to a key; a transform needs reliable bundled metadata and editor/test parity. High cost for the observed benefit. | Decide: **May authored names cease to be required, and which authority supplies a deterministic, unique label for every source, including factory instances, identically in tests and the packed plugin?** Choose registry ownership or build metadata and settle rename effects on logs/expected changes before changing `defineSource`. Until then keep required explicit names. Rejected for this recommendation. |
| D. Parse dates through shape-driven input decoding | Attractive for forwarded records, but output validation happens too late to help these pre-output counts. Needs an independently described input boundary, conversion/failure policy and client representation. High scope and maintenance cost. | Decide: **Does core own decoding external client answers before source business logic, separately from validating source reports?** If yes, explicitly accept a new input-contract responsibility; preserve strict nullish/error/local-date rules and per-field intent. Changing `"date"` to coerce reports is a different, incompatible decision and would still not fix these counts. Rejected here. |
| E. Public typed-client stand-in or full-record fixture builder | Could shorten fixture bodies if it had truthful runtime metadata. TypeScript types alone supply none; automatic defaults hide newly read fields, while `Partial` plus a cast hides invalid fixtures. An OmniFocus-specific fixture would bind testing to an app and version. High ongoing compatibility cost. | Decide: **Is `@liquideck/testing` to own third-party-client input construction, and who supplies a complete, versioned runtime contract and explicit defaults?** Reject fabrication from a type parameter and silent defaults for required consumed fields. If the client itself ships fixtures, they belong with that client's contract, not a new LiquiDeck package. No package/dependency is proposed here. |
| F. Public deck-bound startup defaults | Could shorten repeated options, but every run already has the one-line local helper. Adds default/override semantics and risks hiding unanswered-source cases. Moderate maintenance cost, little demonstrated gain. | Decide: **Should the library own reusable test worlds instead of the test file?** An approval must also require caller-authored local time, fresh state per call, whole `data`-list replacement on override, explicit omission of defaults for a no-data test, and replacement rather than merging of `missingSecrets`; it must continue to run no fetch or action. This reverses the current deliberate teaching rule. Keep the local helper now. |

An upstream correction to the typed client is compatible with A and is a
separate client project decision. It is not permission to modify that
package, install a different version, or assume a newer release fixes the
contract. None of B–F should enter implementation just because it appears
in this table. Each needs a product decision on the stated question,
then an exact proposed contract and the normal public API review described
in [the process](../process.md#changing-a-public-api). Pre-1.0 changes should
make the chosen pivot directly, without aliases, shims or deprecated forms.

## Recommendation and responsibility boundaries

Take A as the next bounded design discussion. Retain explicit N, existing
date parsing D and local startup S. Do not create a general fixtures
package, automatic source registry, input decoder or fetch-testing mode.
There is no promise that all 122 C lines vanish: dates, varied task states,
rejected calls and test inputs remain evidence of intended behavior.
Evaluate the narrower boundary on those outcomes, not on a forecast score.

| Owner | Responsibility that stays there | Responsibility it must not acquire |
| --- | --- | --- |
| Client library | Truthful task/operation types, transport and any date normalization it promises | Deck window, display or task-inclusion policy |
| Source and its actions | Client selection/completeness, date conversion before logic, effective deadlines, count/list projection, cadence, declared secrets, app URL/action knowledge | Pictures, UI state, implicit fixture defaults |
| Core | Source identity, explicit labels, schema checking, readings/staleness, scheduling and expected changes; existing `parseDate`, `days`, `within` | OmniFocus field names, SDK fixture records or a universal due-soon definition |
| Key | Read the needed data/cause, choose picture, gestures and a named source action | App URL construction or client calls |
| Testing | Fresh recording world on a caller-fixed clock, typed report serving, input events and recorded actions | Running source fetches/actions or reaching an app to fill omitted data |
| Project tests | Explicit input cases and expected behavior; local shared start and minimal relevant fixtures | Blindly captured output or claims of live-app equivalence |
| Teaching | Explain the chosen seams using preserved worked examples and current declarations | Quietly enact a product decision through a helper's defaults |

This recommendation composes the current model. A source still delivers
data; a reading still distinguishes unanswered, stale and missing-secret
states; a key still draws from its `read`; actions still live beside the
source. No global store, hook, second data model or alternate authoring
vocabulary is introduced. Current shipped declarations govern over the
older research's historical spellings and scratch prototypes.

Keep the observed design defects separate from fixture cost. App-opening
knowledge at jsx-16 key 23 and jsx-17 key 72 belongs beside the source
under existing teaching. jsx-17 key 67–69 drops the existing
`missingSecret` cause; restoring that information is an existing-contract
issue. A generalized reading-to-face API would conceal these decisions
rather than establish their ownership. This PR fixes neither defect and
changes neither preserved example.

## Conditions for any later implementation

The product decision for A is still open: **permit a client-derived,
minimal input boundary for source logic, with truthful wire-date semantics
and the actual client call checked at its production wiring, or retain
the full client-call return contract and accept its fixture cost?** The
recommendation is the former. Approval of this research does not by itself
approve B–F, a public API, teaching changes or another measurement run.

A later implementation should first state its expected outcomes from the
date contract, reading contract and the chosen deck policy. Write tests
before changing behavior; for any bug fix, show the relevant test failing
before the fix and passing after it. At minimum, preserve these outcomes:

- Client-derived fixture fields and real-call assignability fail type
  checking when a consumed field or call argument becomes incompatible;
  unused client fields need no dummy values. A newly consumed field must
  be deliberately added. Do not use broad double assertions to make this
  demonstration pass.
- Real wire strings, valid `Date` identity, null and absent dates remain
  distinct from invalid dates/strings/unsupported types. Invalid input
  fails the refresh rather than producing a zero or dropping a task.
  Preserve local date-only and daylight-saving behavior in fixed zones.
- Effective-only inherited deadlines count without own-date filtering or
  an arbitrary overdue look-back bound. Preserve complete-list handling
  and the chosen inclusion policy. Exactly-now and the chosen local
  midnight/soon boundaries are disjoint; test each side from the design.
- Source logic is exercised with supplied client answers, while control
  tests serve reports. An unanswered source stays undefined and not stale;
  a first failure is undefined and stale; a later failure retains data;
  a missing secret remains actionable even if data was served.
- Each test start owns independent state on its stated clock. Presses
  record named actions and never execute them. A fixture or convenience
  API must not widen the recording world's authority.

This research adds no executable behavior requiring a regression test.
The required repository checks validate repository health, not the
unimplemented recommendation. Adding this file alone does not change the
agent-facing instrument or justify a new baseline. Keep the scenario
README (including its ordered Instrument changes entries), result JSON,
kept code, teaching and every worked example unchanged.

## Appendix: complete cause ledger

Each row lists **only** the saved scrutinized plumbing lines, inclusively
where a range is used. A count is the number of listed physical lines,
not the length of the linked file or enclosing block. Expand a path using
the run's `code/jsx-N/` prefix above. These rows partition the 225 saved
entries; they neither add findings to the score nor remove mixed lines.

| Run | Cause | Pinned file | Exact lines | Count |
| --- | --- | --- | --- | ---: |
| 13 | R | [src/sources/omnifocus.ts](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-13/src/sources/omnifocus.ts) | 31,50 | 2 |
| 13 | N | same source | 67 | 1 |
| 13 | D | same source | 55–56 | 2 |
| 13 | C | [test/omnifocus.test.ts](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-13/test/omnifocus.test.ts) | 11,13,19–20,23,28–29,51–52,66 | 10 |
| 13 | F | [test/tiles.test.tsx](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-13/test/tiles.test.tsx) | 14,17–20,22–23 | 7 |
| 13 | S | same tiles test | 27,31,37,42,49,54,59,69,75 | 9 |
| 13 | F | [test/preview.test.tsx](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-13/test/preview.test.tsx) | 12 | 1 |
| 13 | S | same preview test | 13 | 1 |
| 14 | R | [src/sources/omnifocus.ts](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-14/src/sources/omnifocus.ts) | 26,43 | 2 |
| 14 | N | same source | 69 | 1 |
| 14 | D | same source | 48–49 | 2 |
| 14 | C | [test/omnifocus.test.ts](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-14/test/omnifocus.test.ts) | 10,12,15–16,19,29,42–43,67–68,83–84,101 | 13 |
| 14 | F | [test/counts.test.tsx](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-14/test/counts.test.tsx) | 15–18 | 4 |
| 14 | S | same counts test | 21,25,32,37,48,54,60–62,75,81,85,93,105 | 14 |
| 14 | V | same counts test | 106 | 1 |
| 15 | R | [src/sources/omnifocus.ts](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-15/src/sources/omnifocus.ts) | 34,53 | 2 |
| 15 | N | same source | 70 | 1 |
| 15 | D | same source | 58–59 | 2 |
| 15 | C | [test/omnifocus.test.ts](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-15/test/omnifocus.test.ts) | 13,16–44,48,50–53,64–65,97–98,130 | 40 |
| 15 | F | [test/due-count.test.tsx](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-15/test/due-count.test.tsx) | 14,17–20 | 5 |
| 15 | S | same due-count test | 24,28,35,42,47,55,61,66 | 8 |
| 15 | F | [test/preview.test.tsx](https://github.com/mike-north/liquideck/blob/16b5d119d022a65f02f8bab0b6b96cd8d7b0d6fb/scenarios/omnifocus-counts/results/code/jsx-15/test/preview.test.tsx) | 12 | 1 |
| 15 | S | same preview test | 13–15 | 3 |
| 16 | R | [src/sources/omnifocus.ts](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-16/src/sources/omnifocus.ts) | 33,37–39 | 4 |
| 16 | N | same source | 69 | 1 |
| 16 | D | same source | 58–59 | 2 |
| 16 | C | [test/omnifocus.test.ts](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-16/test/omnifocus.test.ts) | 12–13,16–20,25–30,32,35,90,100–102,109 | 20 |
| 16 | F | [test/due.test.tsx](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-16/test/due.test.tsx) | 14,16 | 2 |
| 16 | S | same due test | 19,23,35,40,45,53,58 | 7 |
| 16 | S | [test/preview.test.tsx](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-16/test/preview.test.tsx) | 12 | 1 |
| 17 | R | [src/keys/due.tsx](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-17/src/keys/due.tsx) | 31 | 1 |
| 17 | R | [src/sources/omnifocus.ts](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-17/src/sources/omnifocus.ts) | 52,55 | 2 |
| 17 | N | same source | 78 | 1 |
| 17 | D | same source | 68–69 | 2 |
| 17 | C | [test/omnifocus.test.ts](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-17/test/omnifocus.test.ts) | 14,18–39,41–47,52–55,57,106,112,133–134 | 39 |
| 17 | S | [test/due.test.tsx](https://github.com/mike-north/liquideck/blob/11d0fcdc116fba27638abfd6affc3c3f87e98409/scenarios/omnifocus-counts/results/code/jsx-17/test/due.test.tsx) | 22,26,32,37,45,50,57,64 | 8 |
| 17 | V | same due test | 58–60 | 3 |

Mixed lines are retained, not quietly reclassified. For example, jsx-16
`test/due.test.tsx:53` both mounts the framework and asserts a world with a
missing secret; jsx-17 `test/omnifocus.test.ts:37–38` constructs a full
task but also permits deliberate blocked/deferred variations; jsx-14
`test/counts.test.tsx:62` names the task each key will open. The policy
values must remain visible even if their enclosing plumbing is shortened.
