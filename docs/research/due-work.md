# Due work: reaching the moment without holding a press

**Design, 2026-11-12; C1 admission, C2 body writes and C3 external-change
comparison implemented.** This answers #359,
including on-time performance: #353 closed unmerged, and `KeptSourceSpec.due`
is absent at the frozen base `d4fa280`. C1 now uses the
[authoring API](#8-public-api-and-later-write-contract) for discovery and admission.
C2 adds cancellable body writes, ordinary overtaking and non-waiting retirement
writes. C3 builds the accepted net-scope and conflict policy and §4's two
decisions: [what happens when two due pieces meet on one
source](#when-two-due-pieces-meet-on-one-source), and [which elapsed moments
still run after a piece settles](#a-moment-that-elapses-behind-an-open-piece).
§9 records [what C3 settled while building them](#as-built-in-c3). The
remaining [implementation slices](#9-implementation-slices) retain their
stated boundaries.
C1 proves software-path detach and final stop. Whether plugin restart or
reinstall requests final stop before process loss remains unobserved; no
final-stop diagnostic is promised for those device events until D records it.

**Due work may wait, but waiting owns no place in input order.** Descriptions,
data waits, continuations and waiting due writes reserve no source, group or
input-order position. A due action never supersedes an ordinary run. A press
can supersede an admitted due run without waiting for its execution to settle.
That is a direct admission rule: reactions caused by due changes still use the
ordinary press path, and field take-back has its own documented limit (§5).
It is not a guarantee that every downstream effect preserves every press. An overtaken acknowledgement can leave the undo owed for a later mount, and
in this mount too: its moment stays attempted, although an ordinary write can still end or move the record before the next mount.

Keep `due(data, wasSkipped?)` returning `{ at, perform(now) }`. Re-evaluate that
pure callback at a fresh admission check. First admission or a terminal
planning outcome consumes the attempt, while waiting does not. A list can use
`wasSkipped(at)` to select a later moment after an elapsed-work skip (§4).
Use `now` to select what is still right to do late. Dispatch an admitted action
in the same synchronous turn as applying its expected changes, without waiting
for their saves. On restart, perform what the loaded data still owes, late and
logged. `DeckSpec.dueSources` lists the kept sources with due work to load at
mount, including closed content and sources no control reads. Other kept sources
retain ordinary lazy discovery.

## Evidence

The code references are frozen: **base** is `d4fa280049ac4e2283a3d2af339740e1cb51bb33`, and
**attempt** is `1e7e1abbb05b156b66c3cd28c1ee825108624ea4`. A `path:line` names that
revision, not a future implementation. The [hand-over dependencies](#hand-over-dependencies)
define delivery ownership and ordering once, including the revision counter, report and
storage receipts. The field contract remains #347. A frozen published head need not
already implement the complete composition; implementation evidence must name the delivering
revision.

| Evidence                                                                                                          | What it establishes                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base `packages/core/src/source.ts:58`, `:285`, `:357`; `packages/core/src/layout.ts:177`                          | Kept definitions are in a `WeakMap`; there is no due API or enumerable deck membership.                                                                                                                                                                                                                                           |
| Base `packages/core/src/runtime.ts:586`, `:604`, `:1564`, `:1600`, `:1645`, `:1655`, `:1862`                      | Presses and run writes share input order and propagate blocked groups and sources. A due request in that walk can block unrelated input transitively.                                                                                                                                                                             |
| Base `packages/core/src/runtime.ts:1679`, `:1691`, `:1711`, `:1726`, `:1951`                                      | Expected writes and world dispatch share a synchronous turn; saves are asynchronous, with a coalesced runtime queue.                                                                                                                                                                                                              |
| #347's decided field contract                                                                                     | Kept values are plain data. Changed top-level fields restore while their current values deeply equal the expected values; nested values are indivisible. An equal later write can still be restored. There is no separate whole-value fallback.                                                                                   |
| Base `packages/core/src/runtime.ts:1141`, `:1175`, `:1200`; `packages/stream-deck-app/src/surface.ts:213`, `:240` | `nextDue` drives wakes and considers future times; equal-clock work needs event-end dispatch.                                                                                                                                                                                                                                     |
| Base `packages/core/src/runtime.ts:1757`, `:1951`, `:2398`, `:2228`                                               | Load/save callbacks need containment; drawing does not discover closed content or invisible sources.                                                                                                                                                                                                                              |
| Base `packages/testing/src/index.ts:16`, `:127`, `:428`, `:453`                                                   | The test deck runs no body. `workRun` resolves a recorded body to nothing and performs its declared follow-on. Its recording world is not a deck-author API.                                                                                                                                                                      |
| #301 reaction hand-over contract                                                                                  | Consult [hand-over dependencies](#hand-over-dependencies) for the report and comparison contract. A transferred point and a loaded disk value require distinct revision evidence. An unloaded intermediate forwards inherited evidence; before-drain uncertainty is reported rather than resolved by time or by the memory value. |
| Slice B kept-data hand-over                                                                                       | See [hand-over dependencies](#hand-over-dependencies) for retirement/drain and storage-receipt delivery. The operational boundary is file access after retirement, with explicit uncertainty at cleanup bounds. Untouched data retains its inherited storage evidence.                                                            |
| Base `packages/plugin/src/live/shell.ts:70`, `:845`, `:950`; `packages/plugin/src/live/kept-files.ts:137`, `:159` | At the frozen base, release at commitment refuses later writes and waits only for issued saves. Slice B now retains file access through retirement and includes core-queued covering saves before release.                                                                                                                        |
| Base `packages/core/src/runtime.ts:1938`, `:1951`; `packages/plugin/src/live/kept-files.ts:140`                   | A save queued in core behind another save can first reach storage after commitment and be refused. This differs from an already-issued file save completing or being cut short.                                                                                                                                                   |
| `findings/02-slot-and-device-discovery.md:36`; [kept sources](kept-sources.md), §3                                | App quit produced key disappearances followed by process termination; no graceful stop was established. App quit is a plugin restart event like a crash.                                                                                                                                                                          |
| Attempt `packages/core/src/runtime.ts:1652`, `:1716`, `:1901`, `:2187`, `:2193`, `:2367`                          | Obsolete data-ready starts, blocked-source propagation, interrupted settlement and false partial-work claims explain the required counterexamples.                                                                                                                                                                                |
| [Owed work](owed-work.md), §§4, 8–9; [reactions](reacting-to-data.md), §§4–5                                      | Due work is a kept obligation at a moment; reactions are ordinary presses on entries. Both share validation and clock/commitment boundaries without sharing input priority.                                                                                                                                                       |

### Ticket questions and cases

#359 asks for five decisions: how to find and handle obligations across a
restart; whether busy work waits or skips without blocking input or run writes;
how late planning receives time, logs and guards effects; when a failed end can
be tried again; and how a press's complete change, including later run writes,
affects waiting or open work. It describes skipping as current behaviour,
leaving the choice open rather than asking to preserve it.

Its seven reported cases are:

- Two due actions share a group; parking the second can trap a write awaited by
  the first. A due continuation behind a press can produce the same cycle.
- A queued due action delays a press, then loses its moment when that press
  finally starts and supersedes it.
- Admitting due work over an open press can restore fields from the press.
- Comparing intermediate writes can discard work whose final moment is
  unchanged, or plan the same moment twice after an intermediate reset.
- A group wait lasting twenty minutes can leave planning with the old time and
  no indication that the eventual call is late.
- A source used only in closed container content can remain undiscovered, so
  its obligation neither runs nor produces a diagnostic (#354).
- Another source write can erase the record that would have allowed a failed
  end to be attempted after restart; retry cannot be promised independently of
  the remaining data.

#361 distinguishes sources used only in closed content from sources used by no
control at all. It requests mount-time loading of both when they have due work,
without drawing content, while leaving non-due sources lazy. Its future-record
cases retain the earlier busy-skip, press-supersession, no-retry and once-only
rules. Its past-record cases request no action and one source/time diagnostic
for each of the two hidden-source kinds. It asks for test-deck and emulated-shell
coverage, with matching API teaching and release records. Loading itself only
reads data. This proposal keeps that loading boundary, then admits eligible
past work after loading instead of preserving #361's past-record outcome.

The §6 map covers these cases and additional counterexamples from #353 at
`0624f02`, `dc5b049`, `7644639` and `1e7e1ab`. Its numbers identify the twelve
attempt counterexamples, not numbered requirements in the saved #359 text.
Those attempts reproduced undone presses, per-write staleness, self-deadlock,
stale time, transitive blocking and settlement failures. This design does not
execute that branch again.

## 1. Options and reasons

### Waiting and restart

| Choice                                                | Consequence                                                                                                                                        | Decision                                                                                                                                                                               |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skip whenever group, data or input prevents admission | Smallest design only if it also rejects every due-origin write that would wait. An otherwise healthy timer can remain owed indefinitely.           | Main waiting alternative.                                                                                                                                                              |
| Queue due work as ordinary input                      | A waiting continuation can hold its predecessor's write; a due write can block unrelated presses through a source.                                 | Rejected.                                                                                                                                                                              |
| Wait outside input order                              | Keeps an obligation live while giving ordinary input precedence. Requires separate cancellable due write requests and whole-change reconciliation. | Accepted answer to #359's wait-or-skip question; implemented within C1 and C2's scope. The end waits for its prerequisites without holding ordinary input or an open run's own writes. |
| Log past-at-load moments without acting               | Prevents a delayed chime, but also leaves a promised undo undone.                                                                                  | Rejected as the complete restart rule; replaces #361's past-at-load skip.                                                                                                              |
| Derive from current kept data after restart           | No durable action queue. A late end can suppress optional effects. It cannot infer whether an interrupted external call completed.                 | Accepted; implemented in C1 with §5's interruption policy.                                                                                                                             |
| Persist a separate execution/acknowledgement journal  | More recovery phases, but no atomic transaction with an external service.                                                                          | Deferred.                                                                                                                                                                              |

No fairness, timeout or retry cadence is implied. A busy group, unresolved read
or never-ending source writer can starve due work. A wait is observable; a press
can still change or cancel the obligation.

### Dispatch and stopping

| Choice                                                                                             | Benefit and cost                                                                                                                                                                                                                                                                                            | Decision                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Save the consumed obligation, then dispatch                                                        | Makes durable consumption precede the call. A push can detach after the save and before the call, losing an end with no call at all. It also makes a failed save a prerequisite for an external action.                                                                                                     | Rejected.                                                                                                                                                                        |
| Save first; restore due expectations on stop/detach and drain that restoration before file release | Can recover undispatched and interrupted work when restoration makes it owed. Must distinguish begun effects, support partial field restoration, and extend teardown to drain runtime-coalesced saves before file release. Equal later writes can be undone; already-completed external effects can repeat. | Rejected. It retries uncertain external work at detach/stop. Retirement-time file access preserves ordinary failure take-backs without inventing a stop-time restoration policy. |
| Dispatch synchronously with expected changes, save asynchronously, keep ordinary stop semantics    | Removes the scheduled save-to-dispatch cancellation window and its wait state. An interrupted dispatched action can still leave its consumed marker kept even if the external effect did not finish.                                                                                                        | Accepted. Report that uncertainty explicitly; do not promise completion or automatic retry across push/quit.                                                                     |

### When the files change hands

Commitment acknowledges the replacement and moves input/output authority. The
predecessor keeps file access through retirement and a bounded drain of saves
covering its accepted changes. Only then does the successor acquire the files
and complete its kept loads. Slice B supplies this built ordering, including
core-queued saves; the [kept-sources hand-over](kept-sources.md#3-where-it-lives)
describes the holder and release-receipt contract.

| File access policy                                        | Persistence and readiness                                                                                                                                                                                                                                                                                    | Author and user experience                                                                                                                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release at commitment; finish only issued saves           | Rejected. Can refuse an accepted snooze, a failure take-back, a completion acknowledgement and a core-queued save. Loading can finish before old work settles, requiring another due readiness gate.                                                                                                         | Shorter kept-data loading, but avoidable lost intent and replay.                                                                                                                          |
| Release at retirement after a bounded covering-save drain | Required. Accepted ordinary work and already-dispatched due bodies can finish their permitted writes before release. Include queued/coalesced core saves and issued storage operations. A successor kept read therefore also follows predecessor retirement; no due-only settlement latch or receipt exists. | Kept-dependent controls stay loading and presses stay expected through retirement/drain. Commitment, available non-kept reactions and ordinary successor input do not wait for the files. |

#369 chose small A with files-only kept loading: storage remains the value
boundary, and the worker protocol carries revision evidence and receipts.
The alternative considered there would transfer the predecessor's last held
kept values with their applied revisions. The successor would validate them
against its shapes, adopt them and save them, with files as a fallback when no
usable report arrived. That fallback would still need explicit unknown provenance.

Compared with files-only loading, adopting that final memory value would avoid
loading an older, still-owed value when the predecessor already holds its
consumed value. For that path it would remove
the proven-older hold, the first due-check boundary before rebasing, and the
press-entry absorption caused by rebuilding a baseline from the older file.
It would not establish whether an external call completed or make saving
infallible. Costs include sending plain kept values through the worker protocol,
checking a new build's shapes, and defining adoption/save failures. Files-only
loading keeps storage as the value-transfer boundary and avoids that protocol
payload, at the cost of the revision comparison and recovery machinery in §5.
The selected files-only boundary is implemented by slice B's retirement/drain
and storage receipts; the recovery rules in §5 use that same boundary.

The drain shares the **one-second retirement deadline**, measured from the host's first
detach request for that predecessor, supplied by the reaction push hand-over (#301). History waiting, accepted-work
settlement and saves use the remaining time together. No reply, commit, zero-run report,
newly queued save or later push restarts it. When accepted queues and runs are empty, drain
the core's latest covering saves before stopping; do not terminate merely because the
open-run count reached zero. Drain can finish early. At the deadline, abort remaining runs
and stop accepting body writes; no extra drain interval follows. Include already-applied
failure take-backs and writes from active dispatched bodies, not new stop-time restorations.

A covering save records the current accepted revision, or a later revision that
includes or supersedes it. Merely waiting for storage operations already issued
is insufficient: core can still have a save queued behind one in flight (base
`packages/core/src/runtime.ts:1951`). Quiescence includes those queues and their
outcomes, with an ordered report after the last predecessor input. Save failure
is reported normally; it is a settled failure, not proof of durable data and not
an automatic retry. At the deadline, any unsettled accepted work, outstanding
core or storage save, or unanswered ordered report emits one host-owned line
for that predecessor. This is conservative: accepted work can queue a save after
the last save-free report and before stop, so that report cannot prove
quiescence. The line is:

```text
kept data: save drain reached the retirement deadline; some accepted changes may not have been saved
```

Then use the existing stop/release/termination bounds to finish hand-over; no new save may
be accepted during that cleanup. The existing 250 ms stop wait, two-second
unresponsive-release bound and ten-second native-termination join are distinct cleanup
bounds, not extra time to run or drain writes. A bounded join failure stays reported and
owned; it is not a successful-save receipt. Confirmed release prevents new predecessor
saves. If release is unconfirmed, hand over two seconds after the release request under the
existing release bound; the failed-worker path also hands over when the native-termination
join has waited its existing ten seconds. Keep that join owned and reported, without leaving
successor kept controls loading for an unbounded join. When the outgoing worker
remains unconfirmed at release hand-over, the shell logs:

```text
kept data: previous worker did not confirm release; handing over with unconfirmed saves
```

The host stops routing work to that predecessor and requests native termination.
It cannot revoke permission inside an unreachable worker: an old issued or late
save may still replace the file. While that writer remains unconfirmed, pass
`"unknown"` for the whole profile on pushes that replace an outgoing deck.
Use the reaction fresh fallback when a revision cannot be established.
Successor data can still be overwritten. Keep the outstanding native-join
result owned across those pushes.
A confirmed release with settled saves can retain valid provenance even if an
unrelated termination join times out.
An issued save cut short or unconfirmed supplies no claimed saved revision.
The [open hand-over questions](#open-questions) assign B (#367) the outstanding
repair decision after a late old save and eventual confirmation; treating
provenance as unknown does not repair overwritten data.

A write from a still-active, already-dispatched due body is allowed during the
remaining grace if it can apply before release. It has the same non-reserving
ordering and ordinary precedence as other due writes. If it would park, reject
it immediately instead; detach never creates a new waiting due request.
During event handling or an already-running due check, a write needs another
admission turn and is refused with the same would-wait reason. Unavailable
data is refused before starting or retrying a kept read. Parked
requests from before detach stay cancelled, even when their blockers clear.
New due admissions, resolved effects and declared continuations remain disabled.
An author puts the completion write in the dispatched body after success, not
in an unstarted follow-on. Ordinary abort, supersession and source precedence still apply;
the exception cannot revive a cancelled run. The runtime grants no special
persistence guarantee from “completion”; authority belongs to the active,
already-dispatched body.

This preserves the accepted snooze, eligible failure take-back, completion
acknowledgement and queued-save cases when they finish successfully within the
bound. Aborted calls, dropped required follow-ons, failed or cut-short saves and
abrupt quit retain their limits. A kept load after hand-over is the due readiness
gate; there is no separate settlement signal to accidentally open early.

Synchronous dispatch prevents a consuming expected write from being deliberately
parked ahead of a world call. Persistence and external completion are still not
atomic. The author chooses when the obligation is consumed:

| Authoring shape                                                  | What restart can infer                                                                                                                                                          | Appropriate use                                                                                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Consume in `expect` before the call                              | A durable consumed marker suppresses another mount's call if the call is aborted, a required follow-on is dropped, or an eligible failure take-back cannot be saved.            | Optional feedback such as a chime, when avoiding a repeat matters more than a missed effect.                                               |
| Mark ended with the run's own `write` **after** external success | An absent acknowledgement still owes the end. Failure or an unsaved/refused acknowledgement leaves a later mount free to repeat it. Attempt memory prevents same-mount looping. | Required idempotent undo, such as turning Do Not Disturb off. Preferred for that example; own-source acknowledgement is implemented in C2. |
| World owns the timed end                                         | The world can finish even while the plugin is absent.                                                                                                                           | Prefer this where the world supplies the capability.                                                                                       |

A post-success replay may repeat a reaction entry after rollback rebasing. Its
first check can start an asynchronous end without changing data, then establish
a fresh focusing baseline. A later successful ended write enters idle again,
even if the predecessor already entered idle. The rollback log reports the
fresh start's cause; it does not describe which entry may repeat. This reaction
limit is separate from possible repetition of the external end itself.

Mark-after-success uses existing run writes, not a durable execution journal or
a stop-time take-back. The dispatched body may acknowledge after success during
the remaining grace; retirement drains its covering save. A deadline, a write
that would wait, storage failure or a crash can still leave success unacknowledged
and permit replay. Old and new due admission do not overlap across file hand-over;
external calls that ignore abort can still outlive retirement. An unstarted
whenWorked acknowledgement is dropped on detach. The record remains retryable,
not a promise that mounts, I/O and external calls eventually succeed.

The interruption limit in §5 is consequently conditional on the chosen data
shape. No stop-time restoration policy is needed merely to support the
mark-after-success form. C2 implements own-source acknowledgement and ordinary
kept writes; the cross-source limit remains documented in §9.

### Lateness and deck-author tests

| Choice                                                       | Cost                                                                                                                                                                                                                                                              | Decision                                                                          |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `perform()` once; guard inside the run with `RunContext.now` | Fewer pure evaluations, but the test deck never executes the guard. A deck author needs a separately exported pure helper/unit test or another public testing capability. Threading `scheduledAt`, or adding it to due-origin contexts, also needs justification. | Rejected as the default authoring model.                                          |
| Pure `perform(now)` at fresh admission attempts              | Effects, groups and data dependencies can change while waiting, so plans must be discarded and checked again. Identity remains source plus moment, not callback result. The test deck sees the chosen effects and payloads.                                       | Accepted; implemented in C1. No new testing member or due-specific clock context. |

`now` is the current deck beat at the **first admission of a piece**, or at an
unsuccessful attempt to make that admission. Re-evaluate after time or relevant
readiness changes; never retain a timestamped plan across a wait. After the
first effect begins, freeze the selected effects and admit each part at most
once. A delayed continuation's existing `RunContext.now` is its own start time;
its actual late start is logged. `perform(now)` cannot predict another wait
inside a started piece or a run body. Timing decisions for those later stages
need a pure helper tested separately, or a separate due obligation. The teaching
must not claim the test deck executes run-body guards.

## 2. What may wait

Identity is the source object and the validated scheduled millisecond of `at`.
Dates snap forward to the beat; `exact` opts out (base
`packages/core/src/clock.ts:88`). Logs use the scheduled ISO UTC moment.
Different descriptions at that moment are the same piece. Callback evaluation
is pure planning, not evidence that anything ran.

| Wait                              | What holds it                                                                                                                                                                      | What it owns                                                                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Future or ready description       | Clock; an unsettled execution or waiting ordinary press in a required exclusive group; ordinary precedence on a required source; an unfinished external change scope               | Description and dependency subscriptions only; no expected values, group/source reservation or input-order position                             |
| Expected data loading             | The shared kept-source read                                                                                                                                                        | A cancellable subscription. Read completion schedules a new full admission check after ordinary input; it cannot directly start the old action. |
| Continuation / later initial part | Its predecessor's required outcome, then group/data/source readiness                                                                                                               | Pending effects of this piece only; no place ahead of input                                                                                     |
| Due run's read                    | Its ordinary shared source load                                                                                                                                                    | Its run's waiter; abort releases this waiter without waiting for the shared read                                                                |
| Due run's write                   | Load, a waiting press of the run's exclusive group, earlier ordinary precedence, or an unfinished ordinary change of that source; blockers arriving after the request also hold it | Separate cancellable request invisible to ordinary input ordering                                                                               |

Only an admitted action owns a run and its usual expected changes. Before a
piece starts, an external open execution or waiting press in a required
exclusive group prevents admission. Once admitted, `exclusive` has its ordinary
meaning: a later same-group action supersedes an earlier action of that set.
An unsettled aborted execution from another operation still delays a new due
piece; it cannot delay a press's supersession. Non-exclusive groups impose no
group wait. Use separate groups for overlap or `whenWorked` for sequencing.

A due waiting write is absent from ordinary `heldWrites`, `contested`,
`mustHold`, `blockedGroups` and `blockedKept`. It observes ordinary precedence
without becoming precedence. A newer ordinary write to its source or newer ordinary press whose expected change targets it can overtake
it: reject the due request, cancel its remaining piece and log the reason,
rather than later overwriting newer input. Validate the ordinary change
against the cancelled runs' restored fields before cancelling anything, and
apply it after take-back. An invalid ordinary change leaves the piece intact;
an older held ordinary write cannot overtake a newer due request. An overtaken acknowledgement can leave the undo owed. A press whose expected change targets the source logs the same `a newer ordinary write overtook it` words as a write does. Ready due requests keep call order
within a piece. Across pieces, C2 applies ready requests by scheduled moment,
then due-list order, whatever order they were called in. C3 keeps that
order, and never makes one piece's request wait on, be refused because of, or
overtake another piece's request on ordinary data
([§4](#when-two-due-pieces-meet-on-one-source)).

The accepted non-reserving wait and ordinary input precedence are implemented for **due-origin** `RunContext.write` in C2. Ordinary runs retain their input-order contract. Serial physical
saves remain serial: an ordinary write can await storage I/O already in flight,
including I/O initiated by due work. The guarantee concerns admission and input
ordering, not preemption of filesystem operations.

## 3. Operational rules

C1 and C2 implement and test the rules within their delivered scope; C3 and later slices retain the recommendations and open boundaries identified below.

1. **Due-source discovery.** `DeckSpec.dueSources` lists every kept source in
   this deck whose definition has `due`. Load every entry at mount, regardless
   of readers. Refuse duplicate objects/names, non-kept entries, and kept entries
   without `due` before starting those loads. A source with `due` encountered
   unlisted is refused on a control/run/fetch/reaction read, expected change,
   run write or test serving, before that operation changes data. Sources
   without `due` keep today's discovery and require no list. An entirely
   unimported source cannot be detected. A missing due member may first be
   discovered during use: conditional reads and closed content need explicit
   authoring coverage, not a claim that mount validates every possible path.
2. **Validate without effects.** `due(data)` and `perform(now)` are pure.
   Validate an object, a valid finite `Date` and a function, preserving its
   receiver. An invalid/throwing `due` logs once per unchanged data version and
   reason, and may heal on later data. Calling `due`, or a planning attempt
   that waits, does not save, supersede, claim action names permanently or mark
   an attempt. Terminal invalid effects or a throwing `perform` do count under
   rule 6; a valid empty result has the explicit outcome below.
3. **One clock.** Future moments enter `nextDue`. Equal or past moments become
   ready after the current event, without another clock move. A clock jump
   considers due work at its endpoint, not intermediate walked times. Backward
   or repeated advances do not repeat an admitted piece. A source read settling
   after its moment makes it ready late, whether it was future at mount or
   already past; there is no first-read-time cutoff. Unreadable data yields only
   the ordinary source failure until an obligation becomes knowable.
4. **Fresh admission.** After startable ordinary input/writes and ordinary
   reactions have run, reconcile complete external changes (§4). This includes
   explicit results deferred to `commit()`: perform them or admit them to the
   ordinary queue first, so their source changes or pending operations precede
   the first due check. If committed, not detached, with kept reads ready
   after the retirement/drain hand-over in §5, call `perform(currentBeat)` and plan
   its full initial set using existing page/name/effect/shape validation.
   If any external group/source/data prerequisite is unavailable, perform
   nothing, retain no expected values or stale effects, and wait for a relevant
   event. On retry derive the current groups and dependencies again. A waiting
   press counts even if its own data is not loaded or it waits on another read.
5. **Begin atomically with dispatch.** Once that initial set is ready, keep
   the chosen plan and apply parts in order. Applying an action's expected
   kept changes and calling `world.perform` are one synchronous admission turn,
   as on base; there is no save gate. Catch a synchronous world throw as a
   failed action. A save failure marks data stale and logs as it already does;
   it does not retroactively cancel an action or invent a successful save.
   Create the action context at its dispatch, with the current beat as `now`.
   A later external scope can begin only after that call: there is no admitted
   action parked at a save gate awaiting a staleness decision. Its subsequent
   writes and continuations still respect unfinished scopes.
6. **Attempt memory tracks attempts.** Mark a moment attempted immediately
   before its first effect is committed, or on terminal invalid effects or a
   throwing `perform`. A valid `undefined` or empty list is a deliberate no-op:
   consume the attempt and emit the selected-no-effects line in §5, including
   when late. The record is unchanged, so another restart can select nothing
   and log the same line once again. Never mark it merely
   because its clock was reached or its group/data was unavailable. A stale
   cancellation before the first part admits leaves it eligible if restored.
   Admission, failure, refusal, supersession or a no-op result suppress another
   attempt for that moment in this mount. Restoring an already-attempted moment
   explicitly logs suppression once for that reappearance. A failed action's
   own take-back is explained by its failure line instead of a duplicate
   suppression line.
7. **Each part once.** Validate the initial set before any part runs. A
   temporarily blocked initial set runs nothing, including its messages/page
   changes. Once it begins, do not rerun `perform` or replay its prefix. A later
   action of the same exclusive group supersedes the earlier action exactly
   as on a press; it does not wait on its sibling. This intentional in-set
   supersession drops the earlier action's continuations, with a named line,
   but does not cancel the later action or the rest of the set. Resolved
   effects precede declared `whenWorked` follow-ons. Every continuation checks
   authority and readiness afresh. External supersession, failure, refusal,
   stale cancellation or an overtaken write cancels remaining work visibly.
8. **Own progression only.** One piece is active per source. Its **own changes
   to its owning source** do not invalidate it; derive its own next moment only
   after all its runs settle. C1 and C2 treat every next moment that is already
   reached alike: log it as not performed and consume that skipped recurrence
   for this mount. C3 keeps that outcome only for a moment already reached when
   the piece began, and admits late a moment that passed while the piece was
   open; see [§4](#a-moment-that-elapses-behind-an-open-piece). Do not
   defer a skipped moment to another beat or replay elapsed history. An ordinary operation
   can still introduce a distinct unattempted earlier moment. Changes by other
   operations, including another due piece, follow §4 and can cancel an open
   piece. There is no exemption for an external snooze. A skipped past
   recurrence stays in the record; a restart treats it as an initial past
   obligation and can attempt it once. This asymmetry is intentional: memory
   prevents replay in one mount, while a new mount derives what it actually
   finds. It is not a recurring scheduler that remains live without new input.
   Derive the next moment from the run's `now`, not from the old scheduled
   moment; a body lasting longer than its period can still produce a past
   next moment. In C1 and C2 that moment hits this bound; in C3 it passed
   while the piece was open, so it runs late once. A body that always
   outlasts its period gets one late run per mount, not a run after every
   settlement (§4). Through C2 this rule also
   suppresses a distinct elapsed item selected from a list, not just a repeated
   recurrence. [§4](#a-moment-that-elapses-behind-an-open-piece) decides
   which of those items C3 performs.
9. **Failure and restart.** Apply the fields contract in §5 to failed or
   superseded runs; do not infer restoration from source write counts. A run's
   own write may already have ended its take-back. There is no same-mount retry.
   Restart discards attempt memory and derives only from current kept data:
   retry is possible only if that data still describes an obligation. After
   successful actions settle, an unchanged obligation logs still-due and stays
   suppressed in this mount. Choose expectation-time consumption or
   post-success acknowledgement according to §1; required undo should normally
   use the latter. A still-due failure gets its failure outcome and one
   still-due diagnostic after settlement, with no same-mount retry.
10. **Detach and final stop differ.** Processed detach disables new due
    admissions/reactions, cancels never-begun pieces and rejects parked due
    writes. Requesting detach alone cannot disable a blocked worker; fallback
    needs the host retirement boundary in §5. Already-dispatched bodies keep
    their remaining grace and may write before release;
    they cannot add a waiting write or start a continuation. Accepted ordinary
    presses, including serial queues, retain their settlement and result handling.
    Retire after accepted work and covering saves settle, or at the one-second
    deadline, then hand over the files under the existing cleanup bounds.
    Successor due admission waits for its kept reads, which cannot finish before
    that hand-over; it needs no separate permit. At the deadline abort open runs
    and log interruption then, not at commitment. Explicit final stop immediately
    cancels/aborts; late callbacks only clean up. App quit promises no grace or
    final log. Replug retains attempt history.

## 4. A complete external change decides staleness

Staleness compares scheduled moments, not incidental fields, callback objects
or individual `keepValue` calls. For its own piece only, its own source changes
are progression. Every other operation touching that source is external:
user input, reactions, ordinary runs, and another due piece's writes or take-backs.

Batch synchronous admission's planned supersession take-backs and all expected
writes. If it starts runs, retain the pre-change description until that
operation's runs, resolved effects and outstanding writes settle, including
failure take-backs. A declared follow-on still waiting to be admitted is not
waited for: the comparison is made when the runs before it settle, nothing is
retained across the wait, and the waiting follow-on holds no operation and no
scope. This prevents mutual waits, but another due piece can observe a half-finished external change between the run and its follow-on. A clear followed by a restore in that follow-on can therefore abort an open piece; its attempted moment remains suppressed after the restore for this mount. A new mount can attempt the restored moment once, late, even if the aborted body already acted. A never-begun piece, by contrast, can become eligible again. Keep changes that must be compared together in one run and its saves. The controlled-clock test “currently cancels a due piece between another piece's clear and its waiting restore follow-on” in `due-elapsed.test.ts` checks the abort and suppression, then stops and mounts the same world to check one late run. Its own changes, once admitted, are compared in turn (see "As built in C3" in §9). A run that writes no moment, awaits, then
restores the same moment creates one comparison, not two cancellations. Visible
data still changes at each write; only due reconciliation waits.

Overlapping external operations merge comparison scopes per source. Compare
before the first external change with the value after all contributors settle.
Pending due actions and continuations touching that source cannot admit during
the unfinished scope. Open due runs can already have affected the world, but
their new source writes park and their later parts wait. Their own changes do
not contaminate that comparison. A cancelled run's immediate take-back lands
in the synchronous batch that cancelled it, but it is the piece's own change
and does not count as that batch's move (see "As built in C3" in §9).

**Cross-source due work is external to the other piece.** If the focus end
writes `lightsTimer`, its expected writes, later writes and take-backs belong
to one external scope for the lights piece. A final cleared timer cancels that
piece; a temporary clear restored before settlement does not. Its own focus
progression remains exempt only from focus's self-invalidation.

Use a conservative conflict rule between admitted due operations: a new write
that would wait on another due operation's unfinished scope is rejected and
cancels its piece, even if those particular operations could not form a cycle.
For example, focus's unfinished change of lightsTimer can cause the lights
piece's own write to be rejected even when focus needs nothing from lights.
This is deliberate over-rejection to avoid a dependency graph and cycle
inference; log the exact conflict. This also refuses a writer meeting the open owner of that source, even if no cycle is possible. Declare a change computable at admission as an expected change to wait for admission. `expect(payload)` cannot use the run's result; a result-dependent body write to another piece's listed source is still refused while that source has an open owner. An exclusive group serializes runs, but a prior run's save can still hold the scope after the group is free, so a later body write can still be refused. A body can return a follow-on carrying the result as its payload; that follow-on's `expect` uses the payload to change the other source when admitted. In “carries a body result into a follow-on expectation for another listed source” (`due-review.test.ts`), the separate own-source write clears `at`, ending the piece's moment, and keeps a record; it does not carry the result to the other source. This route reaches the other source only if the follow-on is admitted in the same mount. A push drops a waiting follow-on (`packages/core/src/runtime.ts:2997`–`:3005`, `:4146`; see the [“Push: required follow-on dropped” in §6](#6-how-a-test-shows-it)); a restart or reinstall forgets it because it exists only in memory. A separate owed moment provides a durable route: the body clears its original moment and saves the result with a new owed moment on its own kept source. The source's `due` describes a new piece from that moment and result; its expected changes clear the owed moment and apply the result to the other source. With the owed record successfully saved, “delivers a saved result through an owed moment” in `due-review.test.ts` shows delivery once in the same mount and, when the owed piece was still waiting before admission at the boundary, once after push or stop/remount. A boundary after admission but before the clearing is saved can leave the moment owed and deliver the change again, so the owed action must tolerate a repeat. This is not a guarantee of at-least-once delivery: the two expected changes save independently (`runtime.ts:3495`–`:3505`, `:3933`–`:3975`). “independent save failure” in `due-review.test.ts` shows that if the clearing saves but the other change fails to save, and no later save of the other source succeeds in the same mount, a successor finds no owed moment and loses that change; if the clearing fails but the other change saves, the successor delivers again. The plain waiting follow-on remains lost in “loses a waiting result-dependent follow-on”. Pending descriptions hold no operation and
can wait safely. Ordinary operations always retain precedence and can settle
without waiting for a due request. This is a necessary extension
of the due-write drop policy, not a new ordinary-input wait.

If the final moment is unchanged, preserve the piece. If moved or removed,
cancel pending parts, abort open runs, drop their waiting writes and derive the
replacement. If no part began, restoring that old moment is eligible again.
If already attempted, log suppression. A press in the same exclusive group can
still supersede an admitted due run immediately regardless of the net moment;
that is ordinary group supersession, separate from semantic staleness.

An external writer that never settles can postpone a source forever. The start
of a timer should write its end and finish, not retain a looping run. Net
comparison cannot undo an external call already sent. Conflicting actions need
an exclusive group, including when their expected fields are equal.

The per-source net scopes, the conservative conflict rule and the rule that no
ordinary press or write depends on a due request are accepted (§10, question
6). The two subsections below apply them to cases C3 must settle. Both are
decided (§10, questions 8 and 7). Their tests are in §6 and §9.

### When two due pieces meet on one source

**What C2 does.** References in this subsection use `packages/core/src/runtime.ts` at `261f4f3a`. Two due pieces can each have a write parked on the same
ordinary kept source. Ordinary precedence decides when a parked request can
apply (`dueWriteWait`, `:3542`); another piece's
due work never holds it, because that check counts only operations with no due
piece (`:3548`). Ready requests are then applied in the piece's scheduled
moment, then `dueSources` order, then call order (`checkDueWrites`, `:3553`).
Each request applies its change to the value current at that moment
(`keptChange(state, state.value, change)`, `:3631`). So updater writes, which
derive the new value from the current one, compose. Only a field an updater
sets without reading it takes the value of whichever request applied last:

- In `due-writes.test.ts`, “ready requests keep call order within a piece and
  scheduled moment then list order across pieces” calls writes from pieces at
  2 s, 1 s, 1 s and 1 s while `note` loads. Every increment lands, and the
  request called first applies last.
- With P at 18:30 parked behind a waiting press of its exclusive group, Q at
  18:31 writes `note` and applies at once. When P's request is released, its
  updater runs on Q's value: both increments land, and a field both set
  without reading ends with P's value. This is sketch S9 in §6.
- Three pieces append to one shared `history` while it loads. All three
  appends land, in moment order (sketch S10).

Ordinary changes are different. A newer ordinary write or press overtakes an
older parked due request (`overtakeDueWrites`, `:3516`, called only for
operations without a due piece at `:3239` and `:3495`). This is shown by “ordinary writes
overtake a parked due request and cancel every remaining part” in
`due-writes.test.ts`. Pieces before admission already wait instead:
`externalChange` (`:2779`) counts due operations too. So a third piece whose
expected change targets `note` waits with `an external change of note has not
settled` while P's operation is unfinished (`:2873`). C2 refuses any due change
to another listed due source (`:2867`, `:3614`; “refuses an expected change to
another obligation before its set changes anything” in `due-review.test.ts`
and “refuses another listed due source before evaluating the write callback”
in `due-writes.test.ts`).

**What the accepted rule decides on ordinary data.** The accepted conflict
rule concerns a due write that would wait on another due operation's
unfinished scope. On ordinary data its position has three parts:

- It **excludes** one option: a due write may not queue behind another
  piece's parked request.
- It **neither requires nor forbids** refusing a write that does not need to
  wait.
- Its rejection remedy is **never triggered**. Under the decision below,
  a due write on ordinary data waits only on ordinary blockers (`:3548`), so
  no write waits on due work.

Refusing such a write would therefore be a separate policy, argued on its own
merits below.

On a **listed due source** the rule decides more. A piece's own write during
another piece's unfinished external scope of that source is rejected,
cancels its piece and is logged. This covers the `lightsTimer` example above.
It also covers a piece writing its own source while another piece's request
for that source is parked. That case arises only when the piece was admitted
before the other piece's write was called. A due write touches its
operation's sources when it is called (`touchOperation`, `:3638`), while its
open run keeps that operation pending. A piece not yet admitted therefore
waits for it (`dueReadiness`, `:2857`; `externalChange`, `:2780`, checked at
`:2873`) and is never refused.

**Decided: keep C2's application order.** On ordinary data, two pieces'
requests are independent:

- Each request waits only on ordinary blockers, as in C2.
- No request waits on, is refused because of, or overtakes another piece's
  request.
- Requests released together apply by scheduled moment, then `dueSources`
  order, then call order (`:3558`–`:3559`). Within a piece, requests keep call
  order.
- Each updater runs on the value current when it applies.

On a listed due source, the accepted rule above applies. The exact conflict
is logged as:

```text
<source>: what was due at <at>: <action>: its write of <name> was refused: what <other> had due at <other at> is changing <name>
<source>: what was due at <at> was not performed: the remaining work was cancelled after <action>'s cross-piece conflict
```

Two further rules keep C2's behaviour:

- **Before admission, wait.** A pending piece or continuation whose expected
  change targets that source waits, as it does in C2. It holds no operation,
  so it cannot form a cycle (§4 above). On ordinary data this is
  conservative, not required, and it costs only delay.
- **An applied write imposes nothing on ordinary data.** If another piece's
  write to ordinary kept data has already applied, a later due write applies
  after it. On a listed due source, the later due write is refused
  instead while that piece's operation is unfinished, as §9 records.

**Why due order.** A deck's behaviour then depends only on its data, its
input and the clock, never on how long a body takes to reach its write.
Tests on a controlled clock can pin every outcome, and a log read in due
order tells the same story on every run. In sketch S10, appends called as
`three`, `one`, `two` end as `one;two;three;` whatever the bodies' latency.
This needs no code change, and the committed test “ready requests keep call
order within a piece and scheduled moment then list order across pieces”
stays as it is.

The two orders differ only for requests released together, such as writes
waiting on one shared load. A request held by an ordinary blocker applies
after any later request that was not held, so neither order holds for it,
whichever is chosen.

**Call order is rejected.** Its deciding case is a set-style field whose
freshest value should win. Take an ordinary `mode` while its source loads.
An 18:30 piece's body waits for a fresh weather or presence fetch and sets
`mode` from it at 18:35. An 18:31 piece set `mode` at 18:31 from older
information. Due order lands the 18:31 value last; call order would land the
18:35 value last. The committed test shows the same shape: the request
called first applies last. Call order is still rejected, because body
latency would pick the winner: the same deck, data, input and clock could
end with a different `mode` on each run, and no controlled-clock test could
pin it.

Freshness is the author's to state, in one of two ways:

- **One exclusive group.** Put such writers in one exclusive group. Two due
  pieces in one group are serialized, so the later piece begins after the
  earlier one settles and computes from what then holds.
- **An updater.** Write with an updater, which reads the current value when
  the write applies, and keep whichever value is fresher, for example by
  comparing a stored fetch time.

**Where refusal would be better.** Take an ordinary `lights` source whose
`mode` field is set without reading it. A focus end sets it to cool, a
sunset timer sets it to warm, and each has a follow-on that assumes the mode
it set, such as announcing it. Suppose the earlier-due writer is held behind
an ordinary blocker and the later one applies first.

- **Under refusal,** the later writer is refused and its piece cancelled,
  with a log line, before its follow-on runs.
- **Under the decision,** both apply, so the held mode lands last and
  unlogged. The later piece's follow-on has meanwhile acted on a mode
  that no longer holds.

The final `mode` is the same either way; refusal adds the log line and stops
the stale follow-on. For this deck, refusal is the better outcome. It is
still rejected, for two reasons:

- Two actions whose effects conflict are already the case §4 assigns to one
  exclusive group, even when their expected fields are equal. Two due pieces
  in one group are serialized, not superseded: the later piece waits with
  `its exclusive group is busy` until the earlier one settles, then runs.
  The later-admitted mode lands last, and its follow-on announces the mode
  that holds.
- Refusal is source-wide. It cannot tell a conflicting set-style field from a
  composing append on the same source, so it would also cancel the `history`
  appends above.

The residual cost is real: a deck that leaves such actions ungrouped gets
an unlogged last-applied value.

| Choice on ordinary data for two pieces' requests                       | Benefits                                                                                                                                                                                                           | Costs                                                                                                                                                                                                                                                                                                                                                                  | Decision                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Keep C2: independent waits, requests released together in due order | Behaviour depends only on data, input and the clock, never on body latency, so controlled-clock tests pin every outcome and a shared log reads in due order on every run (S10). Updaters compose. No refusal, cancellation or code change. | A set-style field released together can end with the value computed from older information (the `mode` case above); the author states freshness with an exclusive group or an updater. A held request still lands after a later unheld one, unlogged, as under any order. | **Decided.** |
| Call order: independent waits, requests released together in call order | A newer call wins, as within a piece and for ordinary input, so a set-style field ends with the freshest value (the `mode` case above). Updaters compose. | Body latency picks the winner: the same data, input and clock can end differently on each run, and S10's appends would end `three;one;two;`. The held-request gap is the same. Changes `checkDueWrites` and its committed test. | Rejected. |
| Wait in call order behind the parked request                           | Exact call order, and updaters compose.                                                                                                                                                                            | A due write queued behind another piece's work is the one option the accepted rule excludes, acyclic or not.                                                                                                                                                                                                                                                          | Excluded by the accepted rule.            |
| Refuse a write that meets another piece's parked request              | No due change lands between an earlier-called parked request and its application, and every collision is logged. Better for an ungrouped set-style field whose writers' follow-ons assume their own value (`lights` above). | Shared ordinary sources lose work whenever requests overlap: three reminders appending to `history` while it loads keep one append, and two pieces are cancelled with take-back. A cancelled piece's later own-source acknowledgement is lost too, leaving its undo owed. Separate sources defeat a shared log, and an exclusive group delays independent timers. Neither required nor forbidden by the accepted rule. | Rejected.                                 |
| The newer due write overtakes the parked one, as an ordinary write does | Newest value wins without waiting.                                                                                                                                                                                 | The earlier piece's change is dropped and its piece cancelled, including a parked own-source acknowledgement, leaving its undo owed. Ordinary input overtakes because it has precedence over due work; due pieces have none over one another.                                                                                                                         | Rejected.                                 |

Refusal and overtaking both cancel a piece and abort its runs with take-back.
Under the accepted scope rules, a cross-source due piece's take-backs belong
to its external scope for each listed source it wrote, so either can cause a
further comparison. That is C3 behaviour; C2 refuses those writes (`:2867`,
`:3614`). Neither ordering choice cancels anything. The model teaching
describes the C3 behaviour.

### A moment that elapses behind an open piece

**What C2 does.** After a piece's runs settle, its own source's next moment is
derived (rule 8). If that moment is already reached, C2 logs `the next
recurring moment is not in the future`, marks it attempted and makes no call
(`checkDueWork`, `packages/core/src/runtime.ts:3005`–`:3010`). C2 cannot tell
an independent list item from a recurrence calculated from an old time. Take
reminders A at 18:30 and B at 18:31 in one source whose `due` returns the
earliest:

1. **B passes while A's body is open.** A begins at 18:30 and settles at 18:32.
   B is skipped in this mount, whether A consumes its item in `expect` or
   acknowledges it after success.
2. **A mount after both times.** Loading at 18:32 admits A late. When A
   settles, B is skipped. A later mount admits B once.

Both outcomes are reproduced by sketches S1 to S3, whose inputs are listed in
§6. The committed evidence for the skip is “derives its next moment
after settlement, skips an elapsed recurrence, and permits it after restart”
in `due-dispatch.test.ts`. C2 has one exception, from the same code: if
another operation touched the source while the piece was open, the skip
branch is not taken (`:3005` requires no external change). The elapsed moment
is then admitted late, so an unrelated note edit during A's body lets B run.

The code takes the same path when the piece ends by failure or supersession
rather than by working. A reader can check it in five steps:

1. **The own write ends the take-back.** The piece's own write of its source
   ends that run's take-back of the source (`:3633`, through `endTakeBack` at
   `:3811`–`:3813`).
2. **Failure restores nothing there.** Failure restores only the take-backs
   that remain. `takeBack` (`:3745`–`:3773`) plans its writes with
   `takeBackWrites` (`:3788`), which reads only the run's remaining
   take-backs, and applies them at `:3768`–`:3772`. Nothing of that source is
   restored.
3. **The piece is cancelled.** It is cancelled after the failure (`:3860`) or
   the supersession (`:3233`). `cancelDue` empties its remaining parts
   (`:2807`). A supersession only takes this path if the superseding press
   never touches A's source. If it expects a change of that source or writes
   it, that marks the source externally changed (`:3083` and `:3446` call
   `touchOperation`, which sets the flag at `:2756`–`:2764`). While that press
   is open, `externalChange` (`:2984`) defers the comparison. Once it settles,
   the `:3005` guard fails and `:3018` admits B late instead.
4. **It counts as finished.** Once its runs settle, `finished` holds (`:2985`).
   The own write never sets the external-change flag, because `touchOperation`
   skips the piece's own entry (`:2756`).
5. **B is skipped.** The `:3005` guard holds, and B is skipped at
   `:3007`–`:3009`, as for a worked piece.

If no own write ended the take-back, failure restores A, and the still-due
line applies instead (“failure settlement reports still-owed data once
without retrying”, `due-dispatch.test.ts`). The own-write case has no
committed test; sketch S7 agrees, and C3's §6 row first pins it.

**Decision.** A piece's **begin** separates what its plan could see from what elapsed during its work. It is the later of its moment and the previous piece's settlement on that piece's own timeline, or, with no previous piece or after an external change moves or removes its moment, the clock at derivation. Waiting for admission does not move it. `perform(now)` receives the current beat at admission.

- A next moment at or before the begin is skipped with `it was already due when the work before it began`.
- A moment after the begin reached on the piece's own timeline at settlement runs late as **catching up**, subject to the hold rule below.
- A moment reached on a catching-up piece's own timeline at settlement is skipped with `it elapsed while the work before it was catching up`, regardless of any hold.
- A moment still future on the own timeline schedules normally, subject to the hold rule below. A skipped record remains for a later mount.

After a skip, the runtime calls `due(data, wasSkipped)` again. A list can use
the predicate to return its earliest item whose moment has yet to be skipped
in this mount. Each newly described moment is judged against the same settled
piece and its holds. A description that returns any already-skipped moment
ends the search, so an earliest-only selector that ignores skip history still
waits at the same item. The predicate uses the source and scheduled millisecond
(snapped unless exact), so reminders sharing that moment are skipped together.
A sweeping plan uses the same eligible items for selecting the moment and for
selecting items through the later of that moment and the admission beat. The
selected exact moment can fall after the beat. The predicate only reports
elapsed-work skips of moments with no prior attempt. Skip history belongs to
the mount and leaves the kept record intact.

The runtime finishes the source's skip search before delivering its diagnostics.
An edit started by the logger is reconciled as a new external operation.

A piece is open only while its own runs are, not while saves or a waiting continuation remain. Its scope stays held through its own saves, except that cancellation ends the scope when its bodies are aborted, even if the take-back save is in flight. The own timeline judges reachedness: it starts at the begin and advances only while the piece is open, so it leaves out every wait for admission and any offset the begin inherited. Its settlement is the begin plus its open time.

A **hold** bounds the effect of delayed admission. It runs from readiness to admission, whether the wait is for another operation, an exclusive group, a press, a load, a save, or admission on a later clock step than readiness. The next-but-one is the moment after the held piece's next moment. For A, B, C and D at successive seconds, C is A's next-but-one moment and D is B's. A hold ending before the held piece's next-but-one moment leaves runtime perform/skip decisions as without the hold; `perform(now)` still receives the later clock, so a recurrence derived from it can shift. A longer hold permits at most one additional moment that elapsed during it to run late and skips further moments from that hold with `it elapsed while the work before it was catching up`. Each hold has its own allowance. A moment between holds belongs to neither and is judged as if no hold had happened. For instance, A held until +2.9 s makes B run late for that hold; B held from +3.1 to +3.65 s still lets C at +3 s run, because C elapsed between the holds.

A hold can change the outcome for a moment still future on the own timeline, or skip a moment that would otherwise run catching up if that hold's late run was already used. It cannot change the skip of a moment already due at the begin or reached by a catching-up piece's own timeline. If catching-up B is held past C and D, and B's own timeline has not reached C, C can use that hold's unused late run; C is not catching up. If B's own timeline has reached C, C is skipped even when the hold's late run is unused. Every run admitted after its moment logs `began late` alike, whether it is catching up, uses a hold's late run or was delayed for another reason. That line alone does not identify the hold's one late run.

For example, reminders A 18:30, B 18:31 and C 18:32, with an unrelated edit
open from 18:30:52 to 18:32:15 holding B's admission. B begins at 18:31, and
its plan runs at 18:32:15. An earliest-only plan performs B, and C then runs
late once, where a begin at the admission would have skipped C as already due.
A sweeping plan performs B and C in one piece, as before. C never runs twice.

This is the same rule for a list and for a recurrence. The moment's time
relative to the begin decides under the hold rule above. A touch that leaves
the first selected moment unchanged affects this judgement only through a
hold. This removes C2's exception. The external comparison applies to the
first selected moment, including when an external edit moves or removes it.
A distinct earlier unattempted moment that becomes the first selection stays
eligible (“a distinct earlier unattempted moment is not lost to a high-water
mark” in `due-dispatch.test.ts`). If the first selection stays the same and
is then skipped, any later moment exposed by that skip is judged against the
same settled piece and its holds, even if an external edit added that later
moment.

- **A touch of another field.** Reminders A at 18:30 and B at 18:31. A's body
  is open from 18:30 to 18:32. At 18:31 an ordinary edit opens and writes the
  source's `note`, and it settles after A does. The moment it sees has not
  moved, so the comparison finds nothing moved (`:2992`). At 18:32 B is
  derived by A's settlement and judged by the begin time: one late B, exactly
  as without the edit. In C2 the edit admits B only while it is still open at
  A's settlement; an edit that settled before then leaves C2 skipping B.
- **A new earlier moment.** Same reminders, but at 18:31 an ordinary press
  adds Z at 18:25. The current moment moves from A's 18:30 to 18:25, so
  when the press settles A's piece is cancelled (`:2998`) and Z, never
  attempted, is admitted at once (`:3018`). It runs late at 18:31 although
  18:25 is before A began. With no piece open, the same press after A
  settled at 18:30 also runs Z at once.
- **A new moment behind an existing one.** A begins late at 18:33 and clears
  its own marker. An edit adds C at 18:32 behind B at 18:31 while A is open.
  B remains the first selected moment, so the comparison finds no move.
  When A settles, B is skipped. C is then exposed and is also skipped
  because it was due before A began.

The test also applies whatever way the piece ended: worked, failed, superseded
or cancelled, including by a cross-piece conflict. What matters is the record
its own writes left. If a failure comes after the piece's own write already
consumed A, the next moment B was never covered by A's plan, so whether A
later worked tells us nothing about B. Skipping B because A failed would
drop an independent reminder; that is not a retry of A, which rule 9 still
forbids in this mount. Where no own write ended the take-back, failure
restores A, and the existing still-due outcome applies.

Under this rule, case 1 gives one late B at 18:32. In case 2, B was already due when A's
plan ran at 18:32, so the plan decides. A `perform(now)` that selects every
item reached at `now`, such as one `remind` per elapsed item in a
non-exclusive group, performs both. A plan that selects only the earliest
item skips B in this mount and logs it. This plan-time selection is what the
owed-work earliest-of-a-list pattern needs to promise each reminder within
one mount.

The late admission in case 1 does not promise every elapsed reminder by
itself. Add C at 18:31:30, with A still open until 18:32. B is admitted late
and begins at 18:32. C was already due then, so it is B's plan that decides:
an earliest-only plan performs B and skips C, and a sweeping plan performs B
and C. Only a plan that sweeps every item reached at `now` performs each
elapsed reminder in one mount.

The replay guard is kept. A tick due at 18:30 that a mount at 18:50 begins
late, and that writes 18:45 from its old schedule, derives a moment already
due when it began: one skip line, no call on later beats, one late tick after
a restart. Held behind other work instead, the tick begins at 18:30. Held until
18:50, it runs 18:45 late once and 19:00 on time, as without the hold. Held
until 19:30, it runs 18:45 late once and skips 19:00, so a hold never replays
missed beats.
Deriving from the run's `now` (19:05) stays live. A body that outlasts its
period once differs: the next moment from its `now` elapses while it is
open, so one late tick follows settlement. That late tick derives its own
next moment from its own later `now`, so there is no catch-up through missed
periods. Its `perform(now)` can still select nothing.

**A body that always outlasts its period.** Take a 1-second tick due at
+1 s whose body derives the next moment from its `now` and always takes 4 s.

- **C2.** The first run begins at +1 s and settles at +5 s. Its next moment,
  +2 s, is reached, so it is skipped with `the next recurring moment is not
  in the future` (`:3005`–`:3009`). One call, then quiet for the mount.
- **Admitting every moment that elapsed after the begin.** The +2 s moment
  passed after the run began, so it is admitted late at +5 s. That run
  derives +6 s, settles at +9 s, and +6 s has passed after its begin, so it
  is admitted late again. The tick runs back to back for the whole mount,
  one call and one began-late line every 4 s, though no new input arrived.
- **The decided rule.** The +5 s run is catching up. Its next moment, +6 s,
  elapses while it is open, so at +9 s it is skipped with `it elapsed while
  the work before it was catching up`. Two calls, then quiet for the mount.
  A restart from that record admits one late tick (question 3), which can
  carry one more.

The unbounded version contradicts rule 8. Rule 8 says the runtime is not a
recurring scheduler that stays live without new input. A tick that can never
meet its period would be kept running by the runtime alone, through every
settlement, for as long as the deck is mounted.

The options, each checked against the code at this revision, and what each
costs reminders A at 18:30 and B at 18:31 behind A's open body, and a third
reminder C:

| Option                                                                       | The always-long tick                                                                                                                                                                                                                                                                                     | Reminders A, B and C                                                                                                                                                                                                                                                                                                                                                                              | Decision         |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| No bound: admit every moment that elapsed after the piece began              | Back to back for the whole mount. Contradicts rule 8.                                                                                                                                                                                                                                                    | B runs late. A C at 18:33 that elapses behind B's open body also runs late, and so on down any list.                                                                                                                                                                                                                                                                                             | Rejected.        |
| While a piece is open, a later elapsed moment supersedes an earlier one      | No change. A source exposes one current moment: settlement derives a single `next` (`:2991`) and holds one piece for it (`:3018`), so there is never an earlier and a later moment to merge. Each settlement still yields one elapsed moment.                                                              | No change: after A, `due` exposes only B.                                                                                                                                                                                                                                                                                                                                                         | Rejected.        |
| Skip a moment the same piece derived; admit late only one another operation introduced | Stops after one call, as in C2. But the runtime cannot tell the two apart. Settlement evaluates `due` on the settled value (`:2991`); the piece's own writes are recorded only as ended take-backs (`:3633`), not as the moments they produced. A tick that writes its next time and a reminder whose acknowledgement exposes B look the same. | If "derived by the same piece" means the piece's own write changed the current moment, then in case 1 A's acknowledgement changes it from 18:30 to 18:31, so B is skipped. That is C2's outcome. Telling them apart needs `due` run on a value the piece never wrote, or an author flag, which is the rejected independence declaration.                                                          | Rejected.        |
| A catching-up piece does not carry another                                   | Two calls, then quiet; one skip line. A restart admits one late tick, which can carry one more.                                                                                                                                                                                                          | B runs late, because A began on time. C at 18:31:30, already due when B began, is decided by B's plan as before. C at 18:33, elapsing behind B's open body until 18:34, is skipped and logged, including if it falls in a hold with an unused late run. The record keeps it, and a later mount performs it once. A piece admitted late for any other reason, such as a load or an exclusive group, still carries one, because it was not catching up. | **Decided.**    |

The decided bound keeps the case the begin-time rule exists for: a
moment that elapsed behind work that began on its own schedule. It limits
what the runtime does without new input to one extra run per chain, as rule
8 requires. Its cost falls only on a list where each reminder elapses behind
the previous one's late body. The third such reminder waits for a later mount,
with a log line naming why, or for a plan that sweeps every item reached at
`now`. Whether a piece is catching up is known when settlement creates it
(`:3018`), so this needs mount-local begin and catching-up state, an own timeline, and hold records with their start, end and late-run use.

| Choice                                                   | Consequence                                                                                                                                                                                                                                                                                                             | Decision                                                                 |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Keep C2's skip of every reached next moment and teach it | Smallest change. Case 1 loses B for the whole mount, and no plan can prevent it, because B was future when the plan ran. A source per reminder is the only remedy, and it does not fit a list that changes. C2's touched-source exception remains. | Rejected.                                                                |
| Admit every unattempted reached moment at settlement     | Handles both cases without author work. But an old-time recurrence replays history: a 15-minute tick loaded at 20:00 with 18:30 writes 18:45, then 19:00 and so on, six calls in one mount. This contradicts rules 3 and 8.                                                                                            | Rejected.                                                                |
| Author-declared independence on `DueWork`                | The author states which moments are independent. It is a new API member that can be mislabelled. It adds nothing for case 2, which the plan already sees, and nothing for case 1 that the begin-time boundary does not already give.                                                                                   | Rejected.                                                                |
| Begin at first admission | Unrelated latency of any length moves the boundary and can decide which moments run. | Rejected. |
| Begin at readiness | Readiness follows the predecessor on the real clock, so a prior hold can move the boundary and make the plan responsible for moments it could not have seen without that hold. | Rejected. |
| Holds never change decisions | Preserving all decisions through arbitrarily long holds requires replaying every missed moment. Even if ordinary input can end that replay, it repeats elapsed history, which rule 8 excludes. | Rejected. |
| Use the next moment as the hold threshold | A hold crossing only that moment can already change decisions, making short unrelated delays more consequential; the chosen next-but-one threshold permits one elapsed moment without changing the decisions. | Rejected. |
| Divide at the piece's begin time                         | No new API. The plan owns what it could see, and the runtime owns what elapsed after it. Replay from an old time is still skipped. Costs: a plan that ignores elapsed items still loses them for the mount, with a log line. A body longer than its period gets one late tick at settlement where C2 skipped it, and a body that always outlasts its period stops after that one. A moment reached on a catching-up piece's own timeline waits for a later mount, even if it falls in a hold with an unused late run. A hold that ends at or after the held piece's next-but-one moment lets unrelated activity decide one late run and the skips after it. Each source keeps hold records and each piece its own timeline, in mount memory only. C2's skip test changes its expected outcome. | **Decided.**                                                            |

The runtime keeps each piece's begin time, ready time, catching-up flag, settlement time and accumulated wait, alongside attempt memory. The settlement time and accumulated wait give its own timeline. Each source also keeps relevant holds with their start, end and whether their one late run has been used. Nothing new is persisted, and nothing crosses a hand-over.

## 5. Field take-back, downstream effects and lifecycle authority

### Field take-back is retained

Use #347 as decided: restore each changed top-level field still deeply equal
to what the run expected, preserving other fields. Nested values restore whole;
absence restores as absence. All written values are plain kept data; no
whole-value fallback or source-write-count rule is added. The run's own write
ends its take-back of that source. These rules apply to due runs just as to
other runs. Taking back a subset does not mean the whole expected change was
taken back, and a later source write does not prove that none was.

An equal later write is the documented limit: D sets `ended: true`; an unrelated
press also sets `ended: true`; D fails; D can restore `ended: false`. This can
undo that later field value. The direct no-supersession rule does not strengthen
field ownership. Put D and that press in the same exclusive group: the press
supersedes D and takes back its eligible fields **before** applying its own
change, so D's later rejection cannot take it back again. Do not change #347's
policy or add per-field versions in this feature.

Failure logs report all/some/none of the source's changed fields actually
restored **in memory**, or no expected change. An own write ending take-back
is one possible reason for none. Memory restoration is not evidence that its
save succeeded. Retirement drains eligible failure restorations before release.
If a covering save fails or the drain reaches its deadline, the due failure
line names the unkept take-back alongside the storage/drain warning. Do not
infer persistence from a field disposition or promise a retry. Observe the
current record on the next mount, not a detached predecessor's memory.

### Reactions remain ordinary presses

Reuse #301's event boundaries and ordinary reaction path. After an event's own
ordinary changes and input/write walk, evaluate reactions with their existing
entry rules, then reconcile and admit ready due work. Due-produced changes are
subsequent complete events under those rules, not an entry for each internal
write or take-back. Keep #301's within-event loop guard and first-report baselines.

A reaction caused by due work **may supersede a press**. For example, an open
`warmLights` press in `lights` can be superseded by an ordinary reaction to
`focus.ended` that fires `setLight(cool)` in `lights`. The no-supersession rule
applies to direct due-origin admission and its own continuations, not this new
ordinary reaction operation. Preserving #301's path requires stating that
boundary rather than claiming causal no-supersession.

Likewise, after restart the source load is a baseline, but a late end's later
expected change is a real reaction entry. An unconditional `on ended → chime`
reaction can play the chime the late guard omitted. Put optional end feedback
in `perform(now)`/its selected follow-on, or make the reaction's read include
its own clock/lateness condition. Deck-kit must teach and test both situations;
there is no inherited late flag or due authority on a reaction.

`[chime(), end()]` in one exclusive group means end supersedes chime on
all origins. An admitted due set follows that meaning too, with named reports
for its intentionally superseded parts. Use `chime().whenWorked(end())` for a
sequence, or separate groups for overlap. External group contention still makes
the due piece wait before admission; no due set can supersede an ordinary run.
[Reacting to data](reacting-to-data.md#5-due-work-and-reactions-two-concepts)
distinguishes shared validation from that external admission priority.

### Commitment, detach and file ownership

Use the reaction push hand-over (#301) for commitment and reaction starting
points. Processed predecessor detach disables new due admissions and continuations.

A detach request is not processed detach. A worker blocked across T can run an
already-ready T wake before the queued detach message when it unblocks. It may
admit the old end while the candidate is uncommitted. If no reply arrives within
the same retirement deadline, use host-owned retirement/termination to fence its
reaction/input/output authority before fallback commit. Each affected reaction
starts fresh, logged. Late replies cannot commit or alter another generation.
Termination/join timeout is reported as unconfirmed cleanup, not a fake worker
receipt or proof an external effect ceased.

Commitment remains acknowledgement, before file hand-over. The predecessor
retains file access through accepted-work retirement and the covering-save drain
specified in §1. Ordinary successor input and non-kept reactions can proceed;
kept-dependent work stays loading/expected. Every successor due source reads
only after that hand-over, so read readiness already includes retirement.
There is no due-settlement latch, permit, extra wait reason or barrier chain.
The plugin serializes activations (base `shell.ts:1046`, `:967-970`); a second
replacement waits for the preceding hand-over before it can activate.

Core still checks committed and not detached on each due admission/read callback.
A never-held store can release pending reads (base `kept-files.ts:159-162`), so a
detached rejected candidate must not regain authority through read completion.
Standalone mounts need no replacement control. At commit, apply the reaction push hand-over (#301) and reconcile deferred
explicit results in accepted order. After kept loading, drain ordinary effects
and reaction processing before a due check. A deferred snooze must move the
moment before admission; cached observations keep their original read times.

A never-begun due piece is a reached moment whose first effect has not been
admitted. It logs `this build detached before it began` and consumes nothing.
A future description is not a missed piece: detach or stop emits no not-performed
line for it, and the successor derives that obligation from its loaded record.
The retirement clock bounds that decision: a future moment passing during grace
does not become missed work for the detached build at final stop. Without prior
retirement, stop compares the moment with its own clock.

Parked writes reject before application and cannot awaken later. An
already-dispatched body may apply its write during grace only if it
need not park, and no later than file release or the retirement deadline.
Follow-ons and resolved effects never acquire authority from that exception.
Accepted ordinary presses and their serial queues must not be discarded by a
global due-stop flag.

Already-dispatched due bodies have these outcomes:

- **Works in grace:** a write from its already-dispatched body may apply and its covering
  save drains. No interruption line. Known unstarted follow-ons get the named
  detached-before-continuation line when settlement makes them ready; they do
  not start. A body write that would wait is refused before application.
- **Fails in grace:** report failure and eligible #347 field take-back in memory,
  then drain its covering save before release. A successful take-back save makes
  the restored obligation available to the successor; do not emit a not-kept
  warning merely because commitment occurred. Failure/deadline of that save
  emits the attributed not-kept and storage/drain diagnostics.
- **Outlasts grace:** abort and log interruption at the fixed deadline. Apply
  no stop-time take-back just to arrange retry; accept no further body writes.
  The loaded record, not an abort report, determines what is owed next.

Core-queued and issued saves both belong to the drain. Finishing them in time
preserves accepted changes even after commitment. Failure or bounded cleanup
can still leave an older record. An expectation-consumed marker can therefore
lose recovery after abort, an unsaved failure take-back, or an omitted required
continuation after a successful prefix. An endFocus prefix does not prove that
restoreLights ran. Keep the no-new-continuations rule; its exact omitted-step
line is:

```text
focus: what was due at 2026-11-12T18:30:00.000Z: restoreLights was not performed: this build detached before the continuation began
```

For required multi-step undo, acknowledge in one body after all required steps,
use separate obligations, or keep unfinished steps owed behind individual
post-success markers. An unstarted whenWorked acknowledgement is not durable
completion. A failed or unacknowledged post-success end remains retryable after
file hand-over, with possible repeated external work. A saved snooze survives
and prevents the old end; only storage failure or the drain deadline can leave
that intent unkept, with its storage/drain warning and possible later end.

### Kept revisions qualify transferred reaction points

The reaction push hand-over (#301) owns the starting-point rule. The
files-only recovery described below is the boundary #369 selected.
An older disk load requires the recovery boundaries below.

Revision identifiers, save labels and reports follow the [hand-over
dependencies](#hand-over-dependencies). At file hand-over, bind storage
provenance to the data actually loaded; the report is not the reaction point's
reading revision. Untouched evidence passes through intermediate builds under
that contract, including builds whose own read never completed. An inherited
load retains that revision; mounting/loading must not manufacture a newer
successor revision. A shape-invalid file set aside in favour of initial is
different: initial has a new successor revision and the shape-reset reason, `its
kept data was reset for a changed shape`. Do not attach the discarded saved
revision to initial. #301 orders unknown provenance before shape reset, omission
and older revision; C1 must prove that ordering with due-check holds. This is
transient hand-over metadata, not a durable action journal, field ownership
rule or change to the JSON data-only format.

Retain the carried dependency set, without loading a source merely because it
was carried. Decide that the current branch omits a source only from a complete
observation: every read it actually reached has completed or failed. An
evaluation waiting on a loading kept source or an unanswered poll is incomplete.
Carried sources it has not reached remain pending until that evaluation can
finish; there is an actual read in flight, not a wait on metadata alone.

Read retries follow the implemented reaction retry rule (#301). Its due-work integration is one of the
[open hand-over questions](#open-questions).

A complete observation that omits a carried source resolves it as unread. It
does not start a fresh baseline past an existing rollback hold. Keep the held
point while any carried source has been proven older and has not passed its
load or first-check boundary. An unread source counts as resolved for this gate,
but cannot cancel another source's required boundary. Record observations,
including ordinary press changes, without entering or advancing the held point.

An older non-due source passes its boundary on its first successful load. An
older due source passes it after the first check of that loaded record,
including immediately applied replay writes and reaction processing. A failed
load does not complete either boundary. Finding no work or a future moment,
an empty plan, planning failure, refusal, a waiting group or an open body each
completes the check. External settlement and retries do not extend a completed
boundary. A later write cannot
erase an older source's still-required first check.

For an observation with usable read values, finish recovery after every required
boundary passes and the current evaluation is complete. Do not substitute an
older observation while a newer one waits on a read. Reassess the final branch:
a source read again with matching provenance clears its unread cause. A required
unreadable source keeps the carried point pending under #301. “Completed or
failed” decides omission; C1 must prove the composed due boundary.

The kept-data fresh-start reasons, in precedence order, are:

```text
the reaction <name>: starting fresh on push: its kept revision could not be established
the reaction <name>: starting fresh on push: its kept data was reset for a changed shape
the reaction <name>: starting fresh on push: a carried kept source is no longer read
the reaction <name>: starting fresh on push: its kept data went back to an older saved revision
```

Use unknown only for unestablished provenance, unread for an omitted source, and
rollback when neither of those causes remains. Emit one line, not a provisional
omission during the hold. #301 places shape reset after unknown provenance and
before unread and rollback; its interaction with due-check holds needs C1
integration evidence. Matched readings with no recovery compare normally; time
alone never qualifies kept data.

A source still read after failure remains pending regardless of retry permission.
A complete branch that no longer reads it resolves that state; it does not need a
replug or a write. If other proven-older boundaries remain, its resolved unread
state waits for those boundaries, rather than retaining a failed-read
dependency. This adds no eager load or retry timer.

For calendar plus non-due dnd and due focus, a disk-full save can leave both
kept sources older. Dnd loading first finishes only its own boundary. While
focus and its provenance are pending, retain the carried idle point and do not
arm a fresh focusing baseline. When U finally loads, process its first due
check: synchronous E replay cannot enter idle while dnd remains behind. Then
both boundaries have passed and the latest idle observation becomes the single
fresh baseline. A entered idle once, B zero; one rollback fresh-start line.

An ordinary press applied after load can also be absorbed by this fresh
baseline. For example, a queued start-focus press writes F before the first due
check; the check sees a future end and rebases to focusing without entering it.
The press's body runs and F is saved normally, but the focusing reaction does
not run for that transition. The rollback line names the fresh start, not the
lost press entry. This is an explicit recovery limit, alongside asynchronous
replay after rebasing; ordinary input does not acquire a new wait or bypass this
boundary.

An unread fresh start can absorb a genuine transition too, including an ordinary
press. If Done changes the branch so it drops a failed dnd read, the final off
observation becomes a baseline without its off entry. The Done body and its save
still run; the unread-source reason explains the fresh start, not which entry
was lost. Later entries use the new baseline normally.

Delivery ownership and first-check notifications follow the [hand-over
contract](#hand-over-dependencies).

Saved-revision evidence must cover every storage operation that could have
replaced that source's file; an unconfirmed later operation makes the receipt
unknown unless cleanup establishes the final revision. A completed generic save
promise or an idle run count cannot supply that proof. Propagate the storage
outcome and serialized revision across core/worker/host, rather than guessing
from the candidate's current data.

Before file hand-over, an evaluation blocked on a required read remains
incomplete. Do not mark an unreached carried source unread from that evaluation.
Inherited report entries pass through unchanged independently of the current
branch and its recovery state.

A known older stored revision keeps its recovery boundary. Unknown provenance or
an omitted read selects a fresh-start cause but does not bypass another
proven-older hold. At the final complete observation after those holds, take one
baseline with no entry and the appropriate reason above. Subsequent real changes
enter normally. Late evidence cannot revise a completed fresh baseline or
reactivate a detached candidate. A fresh start can absorb the entry that changed
the branch, and later replay can enter again; these continuity limits are
distinct from persistence of the press or external effect.

### Due obligations do not transfer reading history

The reaction snapshot is needed because independently polled builds can observe
entries in different orders. Due work has a different source of authority: the
kept record loaded after file hand-over. Its callback is derived from that data,
not from the transition between two remembered readings. The successor already
waits for retirement through its kept read after file hand-over. It needs no
map of old due moments, read times or attempts.

Seeing or planning a moment does not mean it was performed. Even an actual
attempt need not mean its ending succeeded or was kept. Copying that moment into
the successor's suppression memory could lose required work: a mark-after-success
end can fail, or its acknowledgement can be refused, leaving the same moment owed
on disk. The successor must be allowed to attempt it after file hand-over and loading.
Conversely, a saved consumed record owes nothing even if the predecessor once
read that moment. A timestamped old description cannot replace either result.

Thus attempt history remains mount-local. Reusing a source name and unchanged
`due` does not suppress an obligation that its loaded data still describes.
Changing `due` under the same kept-source name applies the candidate's callback
to the loaded record and its existing shape rules; it does not trigger a
reaction-style fresh baseline that discards the end. Renaming a kept source has
the existing file-identity consequence, not a moment-history match. Persisted
consumption or post-success acknowledgement remains the only cross-build
completion evidence this design uses, with the failure/replay limits above.

Both builds use the host's clock for read times, clock advancement and actual
admission. Due work uses that shared time for `at` and lateness, not to decide
which build's remembered description is newer. This transfers no extra due
history and promises no exactly-once external completion.

### App quit is unannounced termination

The observation at `findings/02-slot-and-device-discovery.md:36` is key
`willDisappear` events followed by the process being killed. It establishes no
callback that can complete a stop, no run grace and no completed-save guarantee.
Treat app quit like a crash: no promised interruption line or follow-on cleanup.
A relaunch loads whichever record reached disk. The emulated app's
`restartPlugin` and a test-induced abrupt process exit test recovery from that
record, not whether a real app quit is graceful.

The observation that could refine this assumption is to quit the app once with
a due piece waiting and once with a dispatched end open, then inspect both the
plugin log and the kept file. It would establish whether a final callback/log
and pending save actually complete. No slice is gated on that observation, and
this design performs no hardware experiment. Restart and reinstall need their
own observations; app-quit evidence does not classify their stop paths. Their
[owned questions](#open-questions) include dispatched ends and saves in flight.

### Log contract

Use source names, scheduled ISO UTC moments and action names, without data
values. `part` is an action name, `a message`, or `showing <page>`. On-time
successful dispatch is silent; failure and authority loss are separate outcomes.

```text
<source>: what was due at <at> is waiting: <reason>
<source>: what was due at <at>: <part> is waiting: <reason>
<source>: what was due at <at>: <action> began late, at <now>
<source>: what was due at <at> was not performed: <reason>
<source>: what was due at <at>: <part> was not performed: <reason>
<source>: what was due at <at>: <action> was superseded by <later action> in the same set
<source>: what was due at <at>: <action> failed: <why>; take-back of <name>: <disposition>
<source>: what was due at <at>: take-back of <name> was not kept: <why>
<source>: what was due at <at>: <action> was interrupted after dispatch at the grace deadline; completion is unknown
<source>: what was due at <at> selected no effects; not repeated in this mount
<source>: what was due at <at> is still due after its actions settled; not repeated in this mount
<source>: what is due could not be worked out: <why>
<source>: due work reporting failed: <why>
```

- Wait reasons: `its exclusive group is busy`, `a press of its exclusive group
is waiting`, `the kept data of <name> is loading`, `an earlier ordinary change
of <name> is pending`, `an external change of <name> has not settled`.
  Emit once per piece/reason;
  continuation waits have their own deduplication. Due-body write waits use
  `<source>: what was due at <at>: <action>: its write of <name> is waiting: <why>`,
  once per request and reason, independently of piece admission or other writes.
  Their reasons name loading data, a waiting press of the exclusive group,
  `an ordinary press changing <name> is waiting`,
  `an ordinary write of <name> is waiting`, or the unfinished ordinary change
  of that source. They do not claim that the blocker arrived earlier than the
  request. Before a source loads no
  moment is knowable: emit only the ordinary loading state, not an invented
  source/moment line. Pure re-planning is not a new wait.
- Before the first part begins, whole-piece reasons include `a complete
external change moved or removed its moment`, `its effects were refused:
<why>`, `perform failed: <why>`, `<name> could not be read: <why>`,
  `this build detached before it began`, `the deck stopped before it began`,
  `this moment was already attempted in this mount`, and
  `the next recurring moment is not in the future`. C3 replaces that last
  reason with `it was already due when the work before it began`; a moment
  that elapsed while its predecessor was open is admitted instead, unless
  that predecessor was itself catching up, which logs
  `it elapsed while the work before it was catching up` (§4).
- A due write of a listed due source refused under the accepted conflict
  rule uses
  `its write of <name> was refused: what <other> had due at <other at> is changing <name>`,
  and its piece's cancellation names `<action>'s cross-piece conflict` (§4).
- After a part begins, name external supersession, stale cancellation,
  overtaking, cross-piece conflict or detach. Each known pending part gets
  `this build detached before the continuation began`, or `the remaining work
was cancelled after <part>'s <failure|refusal|supersession|stale change|overtaken
write|cross-piece conflict|stop>`. On detach, known unstarted initial parts are
  logged then; resolved effects and declared follow-ons get their drop line
  when the open run settles. Do not execute a body to invent parts for a log.
- Intentional in-set exclusive supersession gets the superseded line and drops
  that run's continuations. It does not fail the successor or cancel its set.
  A later rejection from its abort does not create a second failure.
- Failure retains ordinary `<action> failed: <why>` and reports each expected
  kept source's observed disposition: `all changed fields restored`, `some
changed fields restored`, `no changed fields restored`, or `take-back ended
by this run's own write`. Use `no expected change` for the obligation's source
  when applicable. Every restoration statement explicitly says **in memory**.
  The runtime must attribute the covering save's outcome to that due take-back,
  including coalesced saves; a fulfilled `save()` promise does not prove success.
  C1 supplies this internal attribution without changing the public write result.
  If its covering save fails/refuses, also emit the due-qualified not-kept line
  and ordinary `<name>: could not be kept: <why>`. Do not infer persistence or
  promise retry from restored fields.
- A take-back whose covering save fails can produce:

  ```text
  endFocus failed: end refused
  focus: what was due at 2026-11-12T18:30:00.000Z: endFocus failed: end refused; take-back of focus: all changed fields restored in memory
  focus: what was due at 2026-11-12T18:30:00.000Z: take-back of focus was not kept: disk full
  focus: could not be kept: disk full
  ```

  Keep the last line's ordinary storage deduplication. A source still owed
  after failure also gets one still-due line at piece settlement; that describes
  this mount's memory, not what a successor will read.

- A worked earlier part and a refused later part get separate outcomes, never
  a promise that an earlier open part's change stays. Valid `undefined` or an
  empty effects list emits selected-no-effects once, consumes this mount's
  attempt, and emits neither late-began nor extra still-due. Every restart
  where the unchanged record selects nothing again emits that one line again.
  Use a data-changing action to consume the record durably instead.
- Do not log interruption at commitment for an open run. Success in the grace
  has no interruption line; failure uses failure/restoration diagnostics; only
  a run open at the deadline gets the grace interruption line. Explicit final
  stop before a deadline uses `was interrupted after dispatch because the deck
stopped; completion is unknown`. After final stop, late outcomes only clean
  up; no new due effects/lines. Unannounced termination promises no final line.
- Parked writes and writes outside the already-dispatched-body exception log
  `its write of <name> was refused: this build detached` before application.
  A write from an already-dispatched body that would wait uses
  `its write of <name> was refused: it would wait after this build detached`. Save failure gets
  the ordinary storage warning; a drain timeout gets §1's host-owned deadline
  line and the attributed not-kept disposition. None means the external call
  was never dispatched.
- Contain reporting failures on all load/save and action-settlement paths.
  Resolve/reject waiters and settle queues in finally paths. A throwing host
  logger gets one best-effort reporting-failed call to the default error sink;
  a throwing fallback cannot interrupt progress either.

A group released twenty minutes late produces:

```text
focus: what was due at 2026-11-12T18:30:00.000Z is waiting: its exclusive group is busy
focus: what was due at 2026-11-12T18:30:00.000Z: endFocus began late, at 2026-11-12T18:50:00.000Z
```

Fresh `perform(now)` sees 18:50 at admission. Began-late is not a success report.

## 6. How a test shows it

C1, C2 and C3 have executed regression coverage for their delivered behavior. Assertions for later slices remain prospective.
Rows naming a test have executed coverage for the assertions attributed to that test, even when they also cite prospective slice D or file-backed host evidence; the latter remains prospective. Other C3 table assertions without a named test remain prospective; sketches S1 to S10 were run but are not committed tests. A lifecycle-walk row that names no test is derived from the code and not yet matched to one. Use a fixed clock
and deferred reads/world outcomes, never live services. Mounted-core tests cover
promise settlement and contexts; deck-author tests use the public test deck.
Plugin tests use an emulated app, file-backed storage under a temporary home,
and recording calls. Abrupt-termination tests model quit-like recovery without
claiming a real app quit is graceful.

### The deck author's late guard and completion strategy

For the example deck, pure selection keeps required undo first and omits old
feedback. The two feedback actions below use separate non-exclusive groups;
a same-group array would supersede its earlier action, not sequence it.

```ts
// Select optional feedback from the actual first-admission time.
due: ({ endsAt, ended }) => endsAt === undefined || ended
  ? undefined
  : {
      at: endsAt,
      perform: (now) => endFocus().whenWorked(
        now.getTime() - endsAt.getTime() > 60_000 ? undefined : [flashDesk(), chime()],
      ),
    },
```

```ts
// A recorded start remains open until the test supplies its outcome.
await live.key(3, 5).tap();
await live.workRun(startFocus);
await live.advance(25 * 60_000);
expect(live.fired.at(-1)).toEqual({ action: "endFocus" });
await live.workRun(endFocus);
// The on-time selected feedback is now visible in fired.
```

Start the late test with `serving(focus, { endsAt: END, ended: false })` at
`END + 20 minutes`; assert endFocus fires, then `workRun(endFocus)` and assert
no flash/chime fires. A second test leaves startFocus open, advances past END
and sees a wait with no end. Settling the start then admits one late end without
feedback. `serve` can settle a run that expects its source, but `workRun` is the
clear choice when only the outcome should change. Neither tap nor advance
implies completion, and workRun never executes a body or its acknowledgement.

For required undo, the body's authoring shape is:

```ts
// A missing acknowledgement leaves the idempotent end retryable after restart.
async function endFocusRun(_payload, { write }) {
  await turnDndOff();
  await write(focus, (data) => ({ ...data, ended: true }));
}
```

This is a design fragment, not a live call or a new API. Keep the actual run's
existing payload/context types. It has no consuming `expect`. Test that body
through an exported helper with sentinel world/write stand-ins: no write before
success, no acknowledgement on world failure, one write after success. Core
and host tests execute a recording version to prove the runtime-owned write.
A public test deck's workRun cannot prove that body; with no simulated body
write it intentionally leaves the record due and may log still-due. Starting a
new test deck from served `ended: true` proves the acknowledged-record contract,
not that a body produced it. An external serve while an end is open is not a
substitute for an attributed own write and can make the piece stale.

### Case-to-assertion map

| Case / attempt counterexample    | Proving assertion                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| On time, equality and clock jump | No call before 18:30, one at it. Equal-clock data dispatches at event end without another advance. Jump to 18:50 re-plans at the endpoint with one late end and 18:50 context, not an intermediate time. Final stop before event-end dispatch makes no call.                                                                                                                                                                              |
| Deadlock / 3                     | Same-group `[chime(), end()]` dispatches chime then supersedes it with end; no sibling queues a barrier. A later chime write rejects. For sequencing use `chime().whenWorked(end())`: its awaited write settles before end begins. Repeat a due follow-on waiting behind an ordinary press: the press's writes and later input still progress.                                                                                            |
| Held press then lost work / 2    | A press starts while a due continuation waits and may supersede its open predecessor, with named cancellation. A never-begun piece survives a net-unchanged press and starts once it settles; it never holds that press.                                                                                                                                                                                                                  |
| Undone press / 1                 | Open a press with note=1. Due in its group applies no expectation and makes no call until it settles. A waiting ordinary press counts too, even on another read.                                                                                                                                                                                                                                                                          |
| Restored-field validation        | `due-write-boundaries.test.ts` asserts a change valid against the current value but invalid against the restored value is refused, leaving the parked piece intact, for both an ordinary body write and an expected change.                                                                                                                                                                                                               |
| Older ordinary write             | `due-write-boundaries.test.ts` asserts an older held ordinary write applies before a newer due request without overtaking it.                                                                                                                                                                                                                                                                                                             |
| Held write / 4                   | While ordinary input waits on slow, park a due write of note. A press of its group starts, aborts it and rejects the request without releasing slow. Repeat with slow never resolving.                                                                                                                                                                                                                                                    |
| Transitive source block / 5      | Due does not start ahead of its group's waiting press. Also start due first, then create a waiting press and due write: an unrelated press and ordinary run's write of note apply, overtake and reject that request. It creates no ordinary barrier.                                                                                                                                                                                      |
| Obsolete load callback / 6       | End needs history; snooze changes 18:30 to 18:40 and settles. Resolve history: no old end or expectation, one stale line, future 18:40 end. Repeat with snooze still open and with two different reads.                                                                                                                                                                                                                                   |
| Whole change / 7                 | Admission take-back briefly removes then restores the same moment: no stale cancellation or repeated wait. Repeat with awaited no-moment/same-moment writes and overlapping scopes. Only final net change cancels. Pure planning can repeat; actual admission cannot.                                                                                                                                                                     |
| Restored never-begun moment      | Reach 18:30 behind a busy group, move to 18:35, then restore 18:30 in separate settled presses. One old cancellation; after release, one late end and no attempted suppression. Restore an admitted/refused moment instead: one already-attempted line, no second call.                                                                                                                                                                   |
| Wait crosses time                | Release the group at 18:50; fresh perform(now) omits old feedback. One late line, one end, correct context.                                                                                                                                                                                                                                                                                                                               |
| Failure / 8                      | Fail an end and report actual fields restored in memory plus failed persistence if applicable. No same-mount retry. New mount retries only if its loaded record owes work. Own writes can end take-back. An equal later write can restore under #347; same-group supersession control preserves the later press after taking due back first.                                                                                              |
| Discovery / #354 / #361          | dueSources includes hidden-page, dial, strip, closed-content and invisible sources; all load at mount with no content drawing. Future/equal/past records behave. Non-due sources stay lazy without a list. Reject non-due entries and encountered unlisted due sources. Exercise conditional reads, relevant containers and dial/strip paths to catch omissions that may otherwise appear during use.                                     |
| Load spans moment / 9            | Mount 18:29, source answers 18:31 with 18:30 obligation: one late end. Also past before first read, equality and read-error recovery; no silent first-read cutoff.                                                                                                                                                                                                                                                                        |
| Refused continuation / 10        | End works, returned/declared continuation's expect throws: named not-performed and pending-part lines, no call. Invalid initial set performs no message/page effects. An externally busy continuation waits rather than being refused.                                                                                                                                                                                                    |
| False partial work / 11          | A begins, B is refused, A then fails: B's line predicts nothing about A's ownership; A later reports observed field restoration and persistence. Repeat with A already worked and B externally superseded.                                                                                                                                                                                                                                |
| Logger / 12                      | Throw on due wait/read-ready/validation/failure/detach/deadline lines and fallback. Independent reads/writes settle, later sources admit, presses start and no unhandled rejection escapes.                                                                                                                                                                                                                                               |
| Recurrence and scopes            | Own progression derives after settlement. A next moment already due when its piece began logs skip and never replays on later beats of this mount; restart may admit the same record once. External snooze cancels after its whole scope. Cross-source due removal/restoration is net-compared. Conservative cross-piece rejection is tested even for an acyclic wait and logs the conflict.                                                                |
| Future at detach / stop          | Let T be 18:30; mount {endsAt: T, ended: false} at T-500 ms. Retire or stop before T: no action, marker write or not-performed line. A successor mounted before T wakes for one end at T. Also retire at T-500 ms, advance to T+500 ms during grace, repeat retirement and stop: still no missed-work line; a successor loading the record at T+500 ms performs one late end. Mounted-deck tests cover these boundaries.                  |
| Validation and memory            | Null, invalid/non-Date, non-function and throwing due descriptions deduplicate and heal. Preserve `this`. Waiting plans do not consume attempts; terminal planning failures do. Late undefined/empty logs selected-no-effects once, later beats are quiet, each restart from unchanged data logs once again. No repeats after admitted failure take-back, replug or backward advance; distinct earlier unattempted moments stay eligible. |
| Downstream reactions             | Open warmLights; due ends focus; ordinary cool-light reaction may supersede the press. Late restart then end is an entry, so an unconditional ended reaction may chime; the taught clock-guarded alternative does not.                                                                                                                                                                                                                    |

#### C3 cases: two pieces on one source, and elapsed moments

These rows are the C3 tests for the two §4 decisions. Each runs on a mounted
deck from `MONDAY` with `advanceTo` as the only clock, a recording world whose
runs settle only when the test calls `work` or `fail`, and deferred loads made
with `Promise.withResolvers`. No assertion depends on wall time. “C2 today”
is C2's outcome that the C3 test must change, or keep, with its evidence; “—”
marks a row that was not run against C2.

| C3 test                                              | Proving assertion                                                                                                                                                                                                                                                                                                                         | C2 today                                                                                                                                                                                                            |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A later piece's write passes a parked request        | P at 18:30 parks an updater write of `note` (`n + 1`, `by: "p"`) behind a waiting press of its exclusive group. Q at 18:31 writes `note` (`n + 1`, `by: "q"`): it applies at once, with no wait, refusal or conflict line. When P's blocker clears, P's updater runs on Q's value: `n` is 2 and `by` is `"p"`. Neither piece is cancelled. | Same (sketch S9; `dueWriteWait`, `runtime.ts:3548`; `keptChange` on the current value, `:3631`). Kept. |
| Updaters compose on a shared source                  | Pieces at 18:30, 18:31 and 18:32 each append their name to a shared ordinary `history` while it loads, called in the order 18:32, 18:30, 18:31. After the load, `history` holds all three appends in moment order, `18:30;18:31;18:32;`, whatever the call order. No refusal, cancellation or conflict line.                                                                     | Same: all three land in moment order (sketch S10; `checkDueWrites`, `:3558`–`:3559`). Kept.                                                                                                                  |
| Due order decides across pieces                      | With `note` loading, a piece at 2 s writes first, then pieces at 1 s. Every request applies, by moment, then `dueSources` order, then call order, so the first call applies last. Within one piece, two writes keep call order.                                                                                                                                                                              | Moment, then list, then call order: every increment lands, and the first call applies last (“ready requests keep call order within a piece and scheduled moment then list order across pieces”, `due-writes.test.ts`). Kept; C3 keeps this assertion. |
| A piece's own write meets another piece's parked request | Accepted rule, listed due source. Q at 18:29 is admitted and its body stays open. P at 18:30 then parks a write of Q's listed source behind a waiting press of P's exclusive group. Q writes its own source: refused at once with the cross-piece line naming P and 18:30, and Q's piece is cancelled with the conflict reason. Q's source then holds only P's change. | Not reachable: P cannot write Q's listed source at all (`runtime.ts:3614`). |
| A pending piece waits, not conflicts                 | While P's request for `note` is parked, R's initial set expects a change of `note`. R logs `an external change of note has not settled` once, holds nothing, and admits after P's operation settles. No conflict line; an ordinary press of `note` still overtakes P meanwhile.                                                              | Same wait (`externalChange`, `runtime.ts:2779`, `:2873`; the wait line is seen in sketch S9). Kept.                                                                                                                  |
| An applied write imposes nothing                     | P's write of `note` has applied and P's body is still open. Q's write of `note` applies at once, after P's; no conflict line, no cancellation.                                                                                                                                                                                         | Same (`runtime.ts:3548` ignores due operations). Kept.                                                                                                                                                              |
| Ordinary input still overtakes                       | With P's request still parked and Q's already applied, a newer ordinary write of `note` overtakes P's request under C2's rule. Q's applied change stays; P's piece is cancelled.                                                                                                                                                           | Ordinary overtaking as in “ordinary writes overtake a parked due request and cancel every remaining part”, `due-writes.test.ts`. Kept.                                                                               |
| B elapses while A is open                            | Reminders A 18:30 and B 18:31 in one source. A begins 18:30, its body stays open, the clock moves to 18:32, then A works. One late B at 18:32 with began-late and context `now` 18:32; no skip line. Run with A consuming in `expect`, and with A's body acknowledging after success.                                                         | B is skipped with `the next recurring moment is not in the future` and not called in this mount (sketches S1 and S2; `runtime.ts:3005`–`:3010`).                                                                    |
| A mount after both times, earliest-only plan         | Load at 18:32: A late, then the skip line for B with `it was already due when the work before it began`, no B call; later beats are quiet. A new mount at 18:33 from the same record performs B once.                                                                                                                                       | Same outcome under the old reason (sketch S3). Only the reason changes.                                                                                                                                    |
| A mount after both times, sweeping plan              | `perform(now)` returns one `remind` per item reached at `now`, in a non-exclusive group. Load at 18:32: A and B in one piece, nothing skipped. The same plan in an exclusive group supersedes A with B, as §5 states.                                                                                                                       | Same (sketch S4). Kept; E teaches it.                                                                                                                                                                     |
| Old-time recurrence cannot replay                    | A 15-minute tick due 18:30, mounted at 18:50, writes 18:45 from its old schedule: one skip line, no call on later beats. Restart at 18:51 admits one late tick. Control: writing 19:05 from the run's `now` stays live.                                                                                                                  | Skipped, as in the lifecycle walk's skipped-recurrence row.                                                                                                                                                          |
| A held old-time recurrence | The same tick, held behind a press of its exclusive group for 20, 60 or 120 minutes. Each runs at most two steps: the held one and 18:45. Held 20 minutes, 19:00 then runs on time, as with no hold. Held longer, 19:00 is skipped with the catching-up line and later beats are quiet; a later mount runs it once. | — |
| A short hold changes nothing | Reminder schedules run alone and beside a touch, an edit or a slow save of another field at many offsets. Every variant whose hold ends before the held piece's next-but-one moment performs and skips exactly what the schedule alone does, including an edit that holds a catching-up B from +2.6 s to +3.6 s, before C at +3.75 s. | — |
| A long hold replays one moment | The same schedules with holds over more than one moment: no moment runs twice, and of the moments that elapsed during each hold, at most one beyond the held piece still runs. A follow-on held across B, C and D after A ran on time runs only B late. A held A whose body outlasts B's moment, held past C, runs B late as catching up and skips C. | — |
| Two short holds | The same schedules beside pairs of touches, the second opening just after the first ends, and beside random sequences of two or three short activities. A moment that elapsed between two holds that each end before the held piece's next-but-one moment is judged as if no hold had happened: with touches holding A until +2.9 s and B from +3.1 s to +3.65 s, C at +3 s runs. | — |
| A moment between a begin and a held admission | Reminders A, B and C one second apart; an edit holds B's admission until after C's moment. B's `now` is the real clock. Earliest-only: C runs late once. Sweeping: B's piece performs B and C. Neither runs C twice. | — |
| A body outlasting its period                         | A 1-second tick derives its next moment from the run's `now` and stays open 4 s. At settlement, one late tick runs and works at once; its own next moment is future. Two calls in total, not five.                                                                                                                                                         | Skipped (“derives its next moment after settlement, skips an elapsed recurrence, and permits it after restart”, `due-dispatch.test.ts`). C3 replaces that assertion and adds the old-time control above.        |
| A body that always outlasts its period | A 1-second tick due at +1 s derives its next moment from the run's `now`, and every run stays open 4 s. Runs at +1 s and, catching up, at +5 s with began-late. At +9 s, +6 s is skipped with `it elapsed while the work before it was catching up`. Advance to +30 s: no third call and no further line. Stop and mount again at +31 s on the same world: one late tick at +31 s and one catching-up tick at +35 s, then the skip line at +39 s. | One call at +1 s; at +5 s, +2 s is skipped with `the next recurring moment is not in the future` (`runtime.ts:3005`–`:3009`), then quiet. This is the shape of “derives its next moment after settlement, skips an elapsed recurrence, and permits it after restart”, `due-dispatch.test.ts`. |
| A chain of late reminders | A 18:30, B 18:31 and C 18:33, earliest-only plan. A's body stays open until 18:32; B is admitted late at 18:32 and its body stays open until 18:34. At 18:34 C is skipped with the catching-up line; no C call in this mount. A new mount at 18:35 from the same record performs C once. Control: B works at once at 18:32, so C schedules normally and runs on time at 18:33. | B is skipped at 18:32 (`runtime.ts:3005`–`:3009`) and stays the current moment, so neither B nor C is called in this mount, as in sketch S8. C3's test first pins it. |
| An unrelated touch does not change the rule          | As the earliest-only row, but an ordinary edit of another field of the source is open across A's settlement. B is still skipped. Repeat the B-elapses row with the same edit: B still runs late once.                                                                                                                                      | The edit makes C2 admit B late in both rows, because the skip requires no external change (`runtime.ts:3005`; sketches S5 and S6).                                                                                  |
| A third reminder behind a late one | A 18:30, B 18:31 and C 18:31:30; A's body stays open until 18:32, then works. B is admitted late and begins at 18:32. With an earliest-only plan, B runs and C gets the skip line, with no C call in this mount. With a sweeping plan, B's piece performs B and C. | B is skipped at `runtime.ts:3005`–`:3009`, which marks it attempted, so no piece is made for it (`:3018`). The skip writes nothing, so while the record keeps B, an earliest-only `due` keeps describing B and never C. Sketch S8 agrees: one call, A, and the skip line for B. C3's test first pins it. |
| Failure after the piece's own write | A 18:30 and B 18:31. A's body writes its acknowledgement of A, the clock moves to 18:32, then A fails. One late B at 18:32. Repeat with an ordinary press of A's exclusive group superseding A after the acknowledgement, once with a press that never touches A's source and once with one that expects a change of it: one late B both times. Control: A fails before any own write, so the record still owes A; one still-due line for A, no B call, no retry of A. | Sketch S7 agrees with this reading for all three variants. Failure logs B's skip with `the next recurring moment is not in the future`, by the §4 path: the own write ends the take-back (`runtime.ts:3633`), the cancelled piece is finished (`:2985`), and the `:3005` guard holds. Supersession gives the same skip only when the press never touches A's source. A press that expects a change of it marks the source externally changed (`:3083`, `:2756`–`:2764`), so the guard fails and B is admitted late (`:3018`). C3's test first pins each variant. The control's still-due outcome is “failure settlement reports still-owed data once without retrying”, `due-dispatch.test.ts`. |
| An external move stays eligible                      | Reminders A 18:30 and B 18:31. A's body is open from 18:30. At 18:31 an ordinary press adds Z at 18:25; when it settles, A's piece is cancelled for the moved moment and Z runs at once, late. Control: the press after A settled at 18:30 also runs Z at once. Contrast an ordinary edit of only `note` opened at 18:31 and still open at 18:32: nothing moves, and at A's settlement at 18:32 one late B, as with no edit.                                                                                                                                                                                                                                      | Settled control: same (“a distinct earlier unattempted moment is not lost to a high-water mark”, `due-dispatch.test.ts`). Open variant: Z was admitted only after A's aborted body reported back, because A's operation still held the source; C3's test pins that wait and then Z at once ([as built in C3](#as-built-in-c3)). The still-open `note` edit makes C2 admit B late through its touched-source exception (`:3005`); one that settled before A's settlement does not. Kept, apart from that exception.                                                                                                      |

##### Sketch inputs

The “C2 today” outcomes marked S1 to S10 come from mounted-deck sketches
against revision `261f4f3a`. They are not committed tests; C3's tests first pin the
same outcomes. Each sketch uses the setup below, with the per-sketch inputs
in the table.

- **Deck and world.** The deck is
  `defineDeck({ device: STREAM_DECK_PLUS_XL, dueSources, pages: [page("home", [])] })`,
  mounted with `mountDeck` on `recordingWorld()` from the core runtime test
  helpers. Time is `MONDAY` plus an offset (`later(ms)`).
- **Delivery.** Each step is followed by 40 awaited microtasks.
- **Moment mapping.** In the reminder sketches, +1 s stands for 18:30, +2 s
  for 18:31, +2.5 s for 18:31:30, +3 s for 18:32 and +5 s for a late mount.
- **Reminder source.** `reminders` has shape
  `{ "a?": "date", "b?": "date", "c?": "date", note: "integer" }`. Its `due`
  returns the earliest item still present. `perform` returns `remind(id)` for
  that item, or, when sweeping, one `remind` for every item at or before
  `now`.
- **Reminder action.** `remind` either removes its item in `expect`, or, as
  “body”, has no `expect`, and the test writes the removal through the run's
  context. Its group is not exclusive, except in S7.

| Sketch | Sources and moments                                                                                                                                  | Mount, clock steps and presses                                                                                                                                                                                                 | Outcome                                                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| S1     | A +1 s, B +2 s; `remind` removes its item in `expect`                                                                                                | Mount at `MONDAY`; advance to +1 s, then +3 s; work A's run; advance to +4 s                                                                                                                                                   | One call (A); B logged `the next recurring moment is not in the future`                                                       |
| S2     | As S1, body acknowledgement                                                                                                                          | As S1, but before working A's run, write `{ a: undefined }` through its context                                                                                                                                                | As S1                                                                                                                         |
| S3     | As S1                                                                                                                                                | Mount at +5 s; work A's run; advance to +6 s; stop; mount again at +7 s on the same world                                                                                                                                      | A late at +5 s, B skipped; the second mount calls B once                                                                      |
| S4     | As S1, sweeping plan                                                                                                                                 | Mount at +5 s; work every run; advance to +6 s                                                                                                                                                                                 | A and B both called, both items removed                                                                                       |
| S5     | As S1, plus ordinary `edit` with no `expect`                                                                                                         | As S1, but at +3 s press `edit` and write `note: 1` through its context; work A's run, then `edit`'s; advance to +4 s                                                                                                          | B called, began late at +3 s                                                                                                  |
| S6     | As S5                                                                                                                                                | Mount at +5 s; press `edit` and write `note: 1`; work A's run, then `edit`'s; advance to +6 s                                                                                                                                  | A and B both called late at +5 s                                                                                              |
| S7     | As S2, with `remind`, `press` (no `expect`) and `touch` (`expect` adds 1 to `note`) in one exclusive group                                           | Advance to +1 s; write `{ a: undefined }` through A's context; advance to +3 s. Then fail A's run (“fail”), or press `press` (“supersede”) or `touch` (“supersede touching”), fail A's run and work the press. Advance to +4 s | Fail and supersede: B skipped. Supersede touching: B called late at +3 s                                                      |
| S8     | A +1 s, B +2 s, C +2.5 s; as S1                                                                                                                      | As S1, then advance to +9 s                                                                                                                                                                                                    | One call (A); B skipped; no line or call for C                                                                                |
| S9     | Ordinary `note` `{ n, by }` and `slow`, whose load never settles until rejected. Timers P +1 s (`endP`, exclusive with `waiting`, which expects `slow`), Q +2 s (`endQ`), R +3 s (`endR` expects `note`) | Read `note`; advance to +1 s; press `waiting`; P writes `n + 1, by: "p"`; advance to +2 s; Q writes `n + 1, by: "q"`; advance to +3 s; reject `slow`'s load                                                                     | Q applies at once (`n` 1, `by` q); R waits on `an external change of note`; after the rejection P applies: `n` 2, `by` p |
| S10    | Ordinary `history` `{ log: "string" }` whose load is deferred; timers at +1 s, +2 s and +3 s with actions `one`, `two`, `three`                         | Advance to +3 s; write appends from `three`, `one`, `two` in that order; resolve the load                                                                                                                                      | `log` is `one;two;three;`: all three land, in moment order                                                                   |

##### What lifecycle events do to these decisions

Both decisions keep their state in mount memory: parked requests, attempt
memory, each piece's begin and ready times, catching-up flag, settlement time and accumulated wait, and each source's relevant holds with their start, end and late-run use. Nothing is persisted beyond the kept
record. Replug keeps that memory (`replugged`, `runtime.ts:2706`, reloads
only unreadable sources and retries failed saves). Detach and final stop
refuse every parked request (`cancelDueAdmissions`, `:2820`). A detached build
derives no new piece (`:2982`). Rows marked D need its file-backed host
evidence. Each mounted-core row uses the controlled-clock setup above.

| Event          | Parked request on ordinary data                                                                                                                 | Refused piece and its record (listed due source)                                                                                                                                                                                                 | Elapsed moment                                                                                                                                                                                                                   | Test that pins it                                                                                                                                                                                                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replug         | Stays parked and applies in due order once its blocker clears. If its source's load had failed, the refused request is not retried when replug reloads the source; see “Replug after failed load” below. | Stays refused. The moment remains attempted, so no second call in this mount. A record still owed logs still-due once when the piece settles. | The open piece keeps its begin time and catching-up flag. Holds survive replug: a short hold preserves the decisions; a long one permits one late moment and then a skip. | Executed: `due-pieces.test.ts`, “parked requests survive a replug and apply in moment order once the load settles” and “a refused piece stays refused and reports its owed record across a replug”; `due-elapsed.test.ts`, “an open piece keeps its begin time across a replug”, “a catching-up piece keeps its flag across a replug”, “a completed hold record survives replug until its moments are judged”, and “a failed source reloaded by replug holds due admission across two moments”; `due-latency.test.ts`, “a short hold on a follow-on survives a replug” and “a long hold on a follow-on survives a replug”. |
| Push           | Refused at processed detach with `this build detached` and never applied, as C2 already does. Its change is lost unless the successor's record owes it again. | Refused in the predecessor. After retirement and the covering-save drain, the successor loads the record with no attempt memory. If the take-back was saved, or the post-success acknowledgement never applied, it performs the owed moment once, late. | A moment that elapses during grace is not admitted by the predecessor. The successor admits it late from the loaded record. A moment skipped before detach stays in the record and is admitted once late.                          | Mounted core, then D: `retire` with two parked requests; both log `this build detached` (“rejects every parked request without waiting for its shared load”, `due-writes.test.ts`, detach). Mount a successor on the stored record at 18:32: one late B, and one late attempt for a refused piece whose record still owes it. |
| Plugin restart | Lost with the process; never applied or saved. If final stop runs first, it is refused with `the deck stopped`.                                | As push, but the new mount reads whatever reached disk, with no retirement drain. An unsaved take-back or acknowledgement leaves the earlier stored record.                                                                                         | As push: the new mount admits any reached moment from the record once, late.                                                                                                                                                    | Mounted core: stop with a parked request (the same test, stop variant), then `mountDeck` a new deck on the same recording world at 18:32: one late B, no applied parked change. D adds the emulated-app restart; whether final stop runs is its open question 5.                                                          |
| Reinstall      | As plugin restart.                                                                                                                              | As plugin restart, with the profile files retained.                                                                                                                                                                                              | As plugin restart.                                                                                                                                                                                                               | Mounted core: as plugin restart, starting a new deck definition on the same stored record. D adds bundle replacement with retained profile files.                                                                                                                                                                                                    |

### Lifecycle walk

Let `T = 2026-11-12T18:30:00.000Z`. `U` is the stored record
`{ endsAt: T, ended: false }`; `E` is `{ endsAt: T, ended: true }`.
The authoring consumption point is explicit in each case. Every host test uses
temporary files and recording calls; software restart models no real install.
In every push row, detach and its history reply precede the stated candidate
commit; unless a reply is explicitly delayed, the fake clock need not advance
between those ordered operations. Only fallback commits without a history
reply, with its named fresh-baseline log. File reads follow retirement and the
covering-save drain; there is no separate settlement gate. Reaction-cadence rows use seconds
within `2026-11-13T11:00:00Z` on the same fake host clock and a 30-second source.

| Event                                | Starting data and clock                                                                      | Event and expected action / line                                                                                                                                                                                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replug before due                    | U loaded at 18:29; no run                                                                    | Replug same worker, retaining data and attempts. Advance to T: one end, no interruption line.                                                                                                                                                                             |
| Replug while waiting / open          | At T, piece waits on an ordinary group run, or end already dispatched with E in memory       | Preserve wait/run; no repeated wait line. Resolve blocker for one end, or settle existing end with no second call.                                                                                                                                                        |
| Replug with parked write             | `end` due at T has parked a write of `slow`, whose load has not settled; replug at T, then the load rejects with `unreadable` | Replug does not reload the in-flight source (one load in all) and leaves the write parked. When the load fails, the write is refused with `<source>: what was due at T: end: its write of slow was refused: slow could not be read: unreadable`. Executed: `due-write-boundaries.test.ts`, “a replug leaves a parked due write on its in-flight load, and a failed load refuses it”. |
| Replug after failed load | Mounted at 2026-11-02 10:40 local; at +1 s, an end is due and its parked write of `slow` was refused when the load failed | Replug reloads `slow`, but does not retry the refused write or the attempted end. The unchanged owed record logs still-due once when the end settles. Executed: `due-write-boundaries.test.ts`, “replug reloads a failed source without retrying its refused due write”. |
| Replug with a held follow-on | Mounted at 2026-11-02 10:40 local; A runs at +1 s and an unrelated edit holds its follow-on across replug at +1.5 s | A short hold leaves the reminder decisions unchanged; a long hold admits one later reminder and skips the next. Executed: `due-latency.test.ts`, “a short hold on a follow-on survives a replug” and “a long hold on a follow-on survives a replug”. |
| Replug reload holds admission | Mounted at 2026-11-02 10:40 local; A is due at +1 s, and a source needed for admission has failed to load | Replug starts a pending reload; when it succeeds at +3 s, A runs, then B runs late and C is skipped. Executed: `due-elapsed.test.ts`, “a failed source reloaded by replug holds due admission across two moments”. |
| Detach or stop with an open hold | Mounted at 2026-11-02 10:40 local; A and B are due at +1 s and +2 s, and an unrelated edit holds A through +2.5 s | The successor loads the owed record at +3 s and admits A, then skips B as already due when A began. A predecessor's hold ends at or before detach or stop, before the successor's first begin, so it cannot affect the successor's decisions. Executed: `due-elapsed.test.ts`, “a hold open at detach does not cross to a successor” and “a hold open at stop does not cross to a successor”. |
| Plugin restart                       | Persist U at 18:29; no due admission                                                         | Restart shell through emulated app at 18:31 with same profile/files. After commit, ownership and load: one end, began-late at 18:31 in full ISO form. Persist E; second restart at 18:32 makes no call.                                                                   |
| Reinstall                            | Persist U at 18:29; old runs gone                                                            | Replace bundle fixture, retain profile files and mount at 18:31: one late end. Starting from E instead: none. A renamed profile is a different storage identity.                                                                                                          |
| Push: future description             | U loaded 60 s before T; no run                                                                 | Detach 60 s before T: no not-performed line and no run. Advance to T+1 s during grace and stop: still no missed-work line and no run. No marker write is derived from the code; the test does not check saves. A successor loading U then admits one late end. Executed in `packages/core/test/runtime/due-review.test.ts`: “keeps moments beyond retirement outside this build's missed-work report during grace” (retire, pass the moment during grace, stop, then a successor loads and performs one late end with the late `now`), and “hands a future obligation to a successor without reporting it missed (detach, stop)” (no report, successor wakes for one end at the moment). D adds file-backed push evidence.                              |
| Stop: future description             | U loaded at 18:29; T not reached; no run                                                     | Final stop at 18:29 emits no not-performed line and runs nothing; that it consumes no record is derived from the code, since the test does not check saves. A new mount loading U before T wakes for one end at T; loading at 18:31 admits one late end instead. Executed for the first half only: `packages/core/test/runtime/due-review.test.ts`, “hands a future obligation to a successor without reporting it missed (detach, stop)” (stop variant: no log line, no run, a successor loading 59 s before the moment wakes for one end at it). The late-end half has no test of its own after a stop before T; it is derived from the code. D adds file-backed stop evidence.                                     |
| Restart: future description          | Persist U at 18:29; no due admission                                                         | D's emulated host test restarts before T and relaunches with the same files at 18:31. U stays unconsumed: one late end. Save E and restart: no call. Stop before T is quiet; abrupt loss promises no final line. Device notification remains unobserved.                  |
| Reinstall: future description        | Persist U at 18:29; profile identity retained                                                | In D's bundle-replacement test, reinstall before T and load U at 18:31: one late end. Save E; another replacement makes no call. U is not consumed by teardown. A software stop before T is quiet; no device final-stop line is promised without observation.             |
| Push: waiting piece                  | U at T; ordinary run prevents first admission                                                | Detach before commit at T+300 ms: log detached-before-begin and write no marker. Successor commits reaction history; its due reads wait for predecessor retirement and save drain, then admit from loaded U.                                                              |
| Push: reaction newer read            | A none at :00; B meeting :20; detach/reply/commit :22                                        | Meeting starts :10. B compares :20 against :00 and enters once; A zero. Later :50 and 11:01:20 polls add nothing. No fresh warning; due waits for post-retirement kept reads.                                                                                             |
| Push: reaction stale read            | B none at :25; A enters meeting :30; detach/reply then commit :32                            | Meeting begins :27. Ignore B's :25 against A's :30. B polls :55 and 11:01:25 with the same meeting: no entry. Total one, in A. Do not retimestamp B's cached item at commit.                                                                                              |
| Push: changed reaction read          | Same name, different source or derivation; B reads :20, commits :22                          | After detach reply, changed reading starts fresh and logs its name/reason. No reaction entry at baseline, even when the observed values equal. Due derives from its own kept record after gates, not the reaction reset.                                                  |
| Push: renamed reaction               | New name, same reader; B reads meeting :20, commits :22                                      | Detach reply has no matching name. Start that reaction fresh with its named log, no baseline entry. Later real changes enter normally. Due source/file identity is unchanged by a reaction rename.                                                                        |
| Push: detach reply missing           | B meeting :20; detach requested :22, reply unavailable                                       | Stay uncommitted through the deadline/fencing path, then commit fresh with the named warning; ignore late history. Due waits for kept files after retirement/drain. Fallback is not proof of external completion.                                                         |
| Push: blocker at file hand-over      | U at T; ordinary old run remains open                                                        | Kept reads cannot finish while old work remains in grace. Settle at T+600 ms, drain saves, hand over and admit one late end. Repeat at the fixed abort/drain deadline; assert interruption and any pending-save deadline line.                                            |
| Push: queued snooze persists         | U due at T; serial snooze accepted before commitment                                         | Snooze applies 18:40 in grace and its covering save drains. Successor loads 18:40 and performs no 18:30 end. Repeat with a core-queued save; failure/deadline control logs storage/drain loss and can leave U.                                                            |
| Core: deferred result before due     | Mounted core only: U ready; uncommitted result moves end to 18:40                            | Mounted-core commit drains the result before due: no old end. The plugin variant keeps the result queued on its unready kept read until post-commit file hand-over, then moves the end before due admission. No plugin candidate loads before commit.                     |
| Control: never-held mount released   | B has pending reads; host detaches/releases it without granting file access                  | Released reads may resolve, but B never plans or dispatches. Late readiness cannot reactivate B. This is a mounted-core/control test; serialized plugin pushes cannot commit C before B's hand-over completes.                                                            |
| Push: worker blocked before detach   | U due T; old user code blocks across T; detach requested                                     | Candidate stays uncommitted. Let the T wake precede detach on unblocking: old end may dispatch once. Successor due waits for post-retirement loads. No-reply fallback requires host fencing/termination evidence.                                                         |
| Push: two serialized replacements    | B commits while A retires; C push arrives                                                    | C waits for A retirement/drain and B file hand-over. It then detaches B, takes B history and commits. No separate due settlement receipt or inherited barrier exists.                                                                                                     |
| Push: end works in grace             | Durable E; end dispatched T and open at T+300 ms                                             | Commit, work at T+600 ms, drain and hand over. No interruption. Feedback follow-ons get detached-before-continuation lines and never start. Successor loads E and makes no call; file access waits for this settlement.                                                   |
| Push: required follow-on dropped     | E saved; endFocus open with required restoreLights follow-on                                 | Commit at T+300 ms; endFocus works at T+600 ms. No interruption line. Assert restoreLights's exact detached-before-continuation line and no restoreLights call. Successor loads E and cannot recover that step.                                                           |
| Push: end fails in grace             | Durable E; open end fails T+600 ms after commit                                              | Eligible fields restore in memory; drain saves U before release. Assert failure/restoration but no not-kept warning on successful save. Successor loads U and may attempt late. Failed-save control retains E and logs not-kept plus storage loss.                        |
| Push: end outlasts grace             | Same durable E and open end                                                                  | Abort at existing deadline, logging grace interruption then rather than at commitment. Successor loads E and makes no call. Later outcomes start no effect/log.                                                                                                           |
| Push: mark after success, fails      | Persisted U; no consuming expect; end dispatched T                                           | Detach/reply/commit T+300 ms; old end fails in grace. U stays stored. After retirement/drain and load, successor attempts once. No due attempt history transfers; failure names no expected change.                                                                       |
| Push: mark after success, succeeds   | U persisted; external end open; no acknowledgement                                           | After commit, success in grace permits a non-waiting in-body ended write. Drain E before hand-over: no successor repeat. A waiting write refuses; failed/deadline save can leave U and permit replay. An acknowledgement follow-on remains dropped. Assert file contents. |
| Push: admission turn                 | `end` dispatched at T (1 s after MONDAY) and open; `other` and `note` loaded; retire, then a press (event) or the first write of a due check calls `write(other)` | The write is refused and `other` is unchanged. Logged: `<source>: what was due at T: end: its write of other was refused: it would wait after this build detached`. Executed: `due-write-boundaries.test.ts`, “a grace write cannot await the current synchronous admission turn (event, due check)”. |
| Push: unavailable data               | `end` dispatched at T (1 s after MONDAY); `note` has never loaded, or its one load failed; retire at T | A write of `note` is refused with the same `it would wait after this build detached` reason, and no kept read or retry starts: zero loads if `note` was never read, still one if its load had failed. Executed: `due-write-boundaries.test.ts`, “a grace write starts no load of unavailable data (previous failure: false, true)”. |
| Push: parked due write               | Dispatched due awaits an unapplied write at T                                                | Detach rejects the old parked write; clearing its blocker cannot apply it. A new write from an active dispatched body may apply only without waiting and before release/deadline. No continuation or new due admission starts.                                            |
| Push: file save already issued       | E issued; A idle at T; carried focus/r1                                                      | E/r1 saved: no replay. Proven U/r0: suppress load; first check replays E with no idle entry, then fresh-baseline/log. Unknown outcome: unknown-revision fallback. Cleanup bound with possible old writer also logs unconfirmed release.                                   |
| Push: save queued only in core       | U save in flight; E/r1 core-queued; A idle T                                                 | Drain E while A holds files; B loads E/r1, no replay. Failed save with U/r0 suppresses load through first check, then rebases/logs. No refusal merely at commitment.                                                                                                      |
| Push: covering-save outcomes         | Snooze, take-back, acknowledgement and queued E; saves succeed                               | Retire/drain before file access. B loads 18:40 after snooze, U after failure take-back, E after completion/queued consumption. No old-time end or acknowledgement replay; U remains owed after failed end.                                                                |
| Push: rollback comparison            | U/r0 stored; carried idle/T read E/r1                                                        | First due check applies E: equal idle adds no entry. At check completion rebase/log rollback once. Later real focus enters focusing, then idle on its end. A waiting group or open body cannot retain the old point.                                                      |
| Refused push / uncommitted candidate | Predecessor U at 18:29; candidate committed:false                                            | A candidate refused before detach performs nothing. A successful replacement waits for detach/history reply, then commits reactions. Due waits for kept reads after predecessor retirement/drain. Failed-reply fallback starts fresh, logged.                             |
| Accepted serial input at push        | Ordinary press accepted before commitment, queued behind its predecessor; due piece pending  | Detach must not discard this explicit request or its result. In grace it starts/settles or is aborted with #301's log. Predecessor due remains disabled; accepted changes drain to storage or report failure/deadline loss.                                               |
| Explicit final stop                  | U and never-begun piece, or dispatched end at T                                              | Waiting piece logs stopped-before-begin. Open dispatch gets final-stop interruption and abort. No later due effect/line. This is not evidence of app-quit notification.                                                                                                   |
| App quit: waiting                    | U persisted; at T group prevents admission                                                   | Abrupt loss at T+300 ms requires no final line. Relaunch 18:31: U gives one late end. Live behaviour beyond §5's observation remains unknown.                                                                                                                             |
| App quit: dispatched                 | Durable expect-consumed E, or post-success U not yet acknowledged; call open at T            | Abrupt loss promises no grace/interruption line. Relaunch 18:31: E makes no call despite unknown completion; U permits one late end. For an unsettled acknowledgement save, allow either stored record and assert its corresponding outcome.                              |
| Restart after skipped recurrence     | Tick due T with 15-minute period starts 18:50, wrongly writes nextAt=18:45 from old schedule | Own next moment is past: one recurrence-skip line, no replay on later beats. Restart 18:51 from 18:45 permits one initial late tick. Control derives 19:05 from run's 18:50 now and stays live without restart.                                                           |
| Restart after late no-op             | Optional feedback's U selects undefined at 18:50                                             | One selected-no-effects line, no call/late-began; later beats quiet. Restart from same U at 18:51: one no-effects line again. A durable data-only consume action prevents repeated diagnostics.                                                                           |

Additional reaction walks cover every carried dependency, including pending
provenance and read failures. A non-due preference alone rebases at its first
successful load. With dnd older first and focus pending, do not rebase until
focus's first successful load and check; synchronous E adds no B idle entry.
An asynchronous post-success E write after the one rebase can enter idle again:
A idle once, B idle once. The rollback reason alone does not explain that repeat.
Planning failure, empty/no owed work, refusal, waiting group and an open body
complete a due check but never waive another still-read carried dependency's
pending state. Omitted sources use the unread reason.

File-backed proven-older rows require slice B's post-drain receipts. #301's
older-revision comparator tests use constructed provenance; its own report
covers matched or unknown binding before B.

| Recovery order                                                                               | Expected outcome                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Disk full: dnd/r2 loads first; carried dnd/r3 and focus E/r1; focus provenance still pending | Keep carried idle, no fresh baseline/log yet. Load focus U/r0, process synchronous E replay while dnd is behind, then rebase once to idle. A idle once, B zero; one rollback line.          |
| Dnd or focus read fails before later success                                                 | #301 retains a required unreadable source pending; prove its composition with the due check without an extra idle entry.                                                                    |
| Post-success replay remains asynchronous                                                     | Once all carried dependencies resolve and the first check starts an open end, rebase to focusing with no entry and one rollback line. Later successful E write enters idle: A once, B once. |
| Failed carried dnd is dropped by the current branch; no rollback occurred                    | A quiet point used dnd/r3. Failed read is dropped by complete off. After holds, baseline off without its entry, with one unread-source line. Later meeting entry works.                     |
| Candidate never reads a carried source                                                       | Do not load it for recovery. Only a complete observation may classify it unread; after any older holds, take the fresh baseline and unread-source log.                                      |
| Ordinary start-focus press arrives while recovering                                          | Apply queued F at load before the first check. Press runs and saves; its end stays future. Rebase to focusing with no entry and the rollback line: a lost reaction entry.                   |
| After slice B: forwarding before load or after failure                                       | Untouched pairs/receipts forward unchanged. The outstanding-load case holds; required unreadable sources remain pending under #301; prove the composed outcome A idle once, B/C zero.       |

| Branch and hold case                                       | Required observation and result                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routine push reads focus before dnd                        | A deep uses saved focus/r4 and dnd/r3. At commit focus is loading, so dnd stays pending and gets no omission log. Focus resolves running, then the branch reads dnd. Once complete, compare normally: deep unchanged, no entry or diagnostic.                              |
| Pending poll before the kept branch                        | Calendar has not answered, so carried focus/dnd not yet reached remain pending. A completed successful report then selects the branch; no unread diagnosis comes from the provisional loading observation.                                                                 |
| After slice B: U omits dnd until E replay                  | A idle used E/r1 and dnd/r3; failed save leaves proven U/r0. U's complete focusing branch omits dnd, but focus's first-check hold prevents a fresh baseline. Replay E reads dnd again and matches; after the check rebase to idle. A idle once, B zero; one rollback line. |
| After slice B: omitted dnd remains omitted at the boundary | Resolve the omitted source but keep focus's first-check hold. After synchronous E replay and a complete idle observation, take the unread-source fresh baseline with no entry. A idle once, B zero; one unread-source line.                                                |
| Unread path absorbs Done                                   | A failed dnd read is dropped by a completed off branch after Done. At the recovery boundary baseline off with no off entry and one unread-source line. Done's body and save proceed; later entries still work.                                                             |

Applying expected changes and synchronous world dispatch share one admission
turn. Before admission a detached pending piece changed no due data; a call
that throws synchronously gets failure handling. The push cases independently
assert detach-reply ordering, reaction starting points, execution outcome,
memory restoration, the covering-save outcome and revision provenance of the file loaded.
Repeat the changed-reader row with the same source but a changed projection,
and the same name but another source. Use fake clock ticks for the full
30-second cadence; inspect both builds after the later polls, not a first match.
Repeat the queued-snooze case with a save queued in core before commitment,
not just a queued press starting afterwards. Repeat
the dropped-required-follow-on case with restoreLights returned by the run,
rather than declared with whenWorked; both must have the same named omission.
Quit-like process loss supplies no invented grace or guaranteed final diagnostic.

## 7. How deck-kit teaches it

The model teaches a kept obligation and one clock. A timer's start writes the
moment and finishes; an after belongs to a live run. List **due sources only**
in dueSources, including invisible and closed-content sources. Adding due to
an existing source requires adding that source to the list in the same change.
Test the intended restart behaviour and exercise conditional container/dial/strip
paths; a missing member can first surface as a refused operation during use.
Decks using only ordinary kept data need no list change.

The curator teaches both consumption points: expect-time consumption for
repeat-sensitive optional feedback; post-success own writes for required
idempotent undo. Mark-after-success needs no new acknowledgement API. Teach its
possible duplicate after success/refused persistence, and test its body helper
with sentinel stand-ins. An admitted piece's attempt memory prevents repeated
work while its record still owes the end in this mount. Do not claim workRun
executes that body or simulates its attributed own write.

Build-a-key teaches tap/start, explicit workRun(startFocus), advance and end;
restart past the moment; an unsettled start that keeps due waiting; and snooze
while another source loads. A late-feedback test chooses declared follow-ons
in perform(now), settles the end, and inspects fired. A valid late undefined
logs one no-effects line per mount and leaves its record unchanged. A data-only
action can deliberately consume optional work instead. For recurrence, derive
the next moment from the run's now rather than the old scheduled time; a body
lasting beyond its period can still trigger the documented past-next bound.
Explain that a skipped recurrence is eligible again on a new mount, not on later
beats in the same mount.
For a reminder list that should continue after a skip, teach the earliest
selection with `wasSkipped(at)`. Test consecutive skips, a later reminder
running in the same mount, and a new mount admitting a retained skipped item.

The designer teaches that due-caused reactions retain ordinary supersession and
need their own late-feedback guard. Exclusive has one meaning: a later admitted
same-group action supersedes an earlier one. Separate groups allow overlap;
whenWorked expresses a runtime sequence, not durable completion across a push.
Required multi-step undo belongs in one run with acknowledgement after all steps,
in separate due obligations, or behind independent post-success step markers
that leave the remaining steps owed. A detached successful prefix can lose even
a required follow-on, with its named drop line and no recovery from a consumed
marker. Optional feedback may accept that loss. Ordinary accepted input follows
#301's separate result contract. Retirement drains its saves before successor
loads; save failure or the deadline can still leave an old obligation. Teach
revision-qualified reaction comparison and its logged provenance fallback.
Retain #347's equal-later-field limit and exclusive-group remedy. No field
versioning or causal no-undo guarantee is added. Each implementation slice
updates its own TSDoc/examples/teaching and dated instrument entry; there is no
period where public behaviour contradicts teaching deferred to another PR.

## 8. Public API and later write contract

**Implemented authoring API.** C1 implements the source-local `due(data)` returning
`DueWork` and the deck's `dueSources` registration, as recorded in
[core's API report](../../packages/core/etc/core.api.md). Issue #437 adds the
optional `wasSkipped` predicate to that callback for mount-local selection.
C2 implements the due-body write
contract for the owning source and ordinary kept sources. Writes and expected
changes to another listed due source were refused until C3, which admits them
under the conservative conflict rule (§4).

The core root also exports the supported registration check
`assertDueSourceRegistration(deck, source)` for hosts that serve source data
outside `mountDeck`, such as `@liquideck/testing`. A kept source with `due`
must be the same source object listed in that deck's `dueSources`. A missing
registration throws an Error naming the source and saying it has due work but
is not listed in the deck's `dueSources`. The check neither loads data nor
claims a source name. Initial servings are all checked before the recording
world changes; later serving is checked before healing failures or settling
runs. No metadata map or extra deck or test-deck object member is exposed.

Alternatives included duplicating the check in each host, exposing source metadata,
or adding a separate public entry point. The shared root check keeps the rule in
core and lets hosts validate served data without exposing the metadata. A subpath would add a public entry point, packaging and documentation to maintain; the root export instead adds a host-facing name to the namespace deck authors use, although authors need not call it.

```ts
/** One kept source's obligation at one scheduled moment. */
export interface DueWork {
  /** Due moment, snapped forward unless made exact. */
  readonly at: Date;
  /** Pure plan at the current beat; repeatable before any effect begins. */
  perform(now: Date): Effects;
}

// Addition to KeptSourceSpec<Shape>:
/** Pure obligation from kept data and, for lists, this mount's skip history. */
due?(data: DataOf<Shape>, wasSkipped?: (at: Date) => boolean): DueWork | undefined;

// Addition to DeckSpec:
/** All this deck's kept sources with due; every entry loads at mount. */
readonly dueSources?: readonly KeptSource<unknown>[];
```

An absent dueSources means no due definitions belong to this deck. Non-due kept
sources require no list and keep current lazy use. Validate entries at mount;
refuse an unlisted due source on any encounter. An unimported or never-encountered
omission is not detectable, so registration/restart teaching is substantive.

| Name / contract                  | Benefit and cost                                                                                                                                                                                                                                                                                                                                           | Decision                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| kept: complete membership        | Short, but can mean stored values and makes every ordinary kept deck register sources with no scheduling need.                                                                                                                                                                                                                                             | Rejected.                                                                     |
| keptSources: complete membership | Names source definitions clearly. If a source is already listed, adding due later needs no list edit, reducing one omission risk for closed content. But every kept deck must migrate, and omissions can refuse unrelated ordinary reads/presses only during use. It still cannot find an unimported source.                                               | Rejected: the scheduling benefit does not justify that cost to non-due decks. |
| dueSources: due-only discovery   | Directly names the mount-loading responsibility and leaves non-due decks unchanged. An unlisted due source in closed content may never be encountered and is silently unchecked. Registration tests exercise closed content and restart records to guard against omission. Adding due requires one list edit and a restart test, including closed content. | Accepted and implemented in C1.                                               |
| due: due-only discovery          | Short but too easily confused with the source's obligation callback.                                                                                                                                                                                                                                                                                       | Rejected for the deck member.                                                 |

A different API shape registers a source and its obligation callback together
at the deck. Each obligation then has one declaration: a source has no `due`
member that could be omitted from a separate list. The encountered-but-unlisted
due-source refusal disappears, although an entirely omitted registration still
needs authoring coverage. Defining the callback after the source also avoids
the self-inference cycle of an initializer whose actions expect that source.

The cost is moving the obligation away from the source's shape and
`StateSpec.expires`, and making shared scheduling across decks a registration
that authors must share or repeat. The two-member recommendation keeps a
source's scheduling meaning beside its data definition and lets each deck list
that source directly. It pays for that locality with two edits and a possible
use-time refusal. The single-registration shape remains an API alternative.
C1 adopted and implements the two-member recommendation with that cost,
including the surface beyond the naming table.

Due work relies on the [hand-over dependencies](#hand-over-dependencies),
which land independently of due API acceptance. C1 uses those existing boundaries
without adding a due-only host readiness permit or transferring due-attempt
history.

The due API covers:

- due descriptions, pure reevaluation, source/moment identity and terminal/no-op
  attempt memory. An explicit DueWork-or-undefined return can break an inference
  cycle when the description's actions expect that source.
- RunContext.write's due-origin ordering, overtaking/drop, cross-piece conflicts
  and authority refusal. Normal write ordering is unchanged. C2 implements
  cancellable requests for own-source and ordinary kept writes,
  including non-waiting writes from active dispatched bodies during grace. A newer ordinary write or a newer ordinary press whose expected change targets the same source can overtake a parked due write;
  both log `a newer ordinary write overtook it`.
  Processed detach disables due admission and pending work. No new host
  readiness permit, authored member or public stop signature is proposed.
- Exclusive keeps existing supersession. Due admission waits for external
  contention rather than changing its meaning inside a set. The own-set
  supersession diagnostic and non-cancellation of its successor are explicit.
- nextDue includes future due moments; equality/past dispatch at event end;
  advanceTo uses the endpoint. Wake/frame queries do not execute perform.
- MountOptions.log adds §5's forms and memory-versus-persistence qualification.
  No new public save-success API or automatic retry mechanism is added.
  Refused requests use `<source>: what was due at <at>: <action>: its write of <name> was refused: <why>`,
  including `a newer ordinary write overtook it`, `this build detached` and
  `it would wait after this build detached` (including an event or due check
  already in progress). C3 adds
  `what <other> had due at <other at> is changing <name>` for a cross-piece
  conflict on a listed due source (§4). Ordinary data has no such refusal. A refused grace write starts no kept read or retry. Overtaking cancels the remaining
  piece with `the remaining work was cancelled after <action>'s overtaken write`.
- The test deck adds no member. Fired exposes pure late choice; workRun settles
  recorded bodies but does not execute them. Served restart data tests the
  record contract, while plugin tests prove file-backed ownership and recovery.
  Simulator reload uses its memory initial data, not plugin storage.

## 9. Implementation slices

Each row describes a slice with a public behavioural counterexample and its
stated acceptance. C1 uses the API it adopted and implements; later contracts
still need their stated acceptance before implementation. Every row
ships matching TSDoc, package changeset where needed, relevant examples and
teaching; later teaching work is integration coverage, not permission to leave
an intermediate contract undocumented. No hidden execution trigger is needed.

| Slice                                     | Outcome and proving test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Depends on                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A. Contain settlement reporting           | Throwing logger/fallback cannot strand a kept load/save, queued press or independent source. Existing public mounted-deck tests demonstrate failure before and progress after. Useful without due work.                                                                                                                                                                                                                                                                                                                                                                                                                | Diagnostic containment acceptance                                                       |
| B. Retire before file hand-over           | Keep predecessor file access through accepted ordinary work and the one-second covering-save drain. Ordinary snooze, field take-back and core-queued save survive push; a zero-run report cannot bypass queued saves. Test exact drain-deadline and unconfirmed-release lines, known/unknown provenance and bounded join failure. Build on #301's report for retirement/drain messages, ordinary attribution and known/unknown provenance. No due API or reaction entry logic. Assert normal input proceeds while kept controls load. Preserve native joins across later pushes and report physical write uncertainty. | A; #369 decision; #301 counter/report/detach request; kept persistence/#347; no due API |
| C1. Discover and dispatch due work        | Add due API/discovery, fresh planning, attempts, clock dispatch, non-reserving waits and same-set exclusivity. Public mount/World and test-deck tests pin late choice, settlement, groups, invisible discovery, equality/jumps, plan errors and no-op outcomes. Consume #301's processed-detach signal: disable due admission and cancel never-begun pieces; C2 owns body-write handling. Expose first loaded-record due-check settlement to #301's hold rule. Do not add a shell hand-over protocol or repeat B's drain.                                                                                              | B; #301; due API/admission and discovery (adopted by C1)                                |
| C2. Permit non-blocking due writes        | Admit separate cancellable due-body requests observing ordinary precedence and allowing overtaking. HW/HC-shaped never-settling-read tests show ordinary presses/writes progress; detach rejects parked requests. Permit non-waiting writes by already-dispatched bodies before release/deadline. Prove saved acknowledgement prevents replay, with failure/deadline controls. Keep conservative source-operation waits.                                                                                                                                                                                               | C1; due-write ordering acceptance                                                       |
| C3. Compare complete external changes     | Attribute and merge per-source scopes through runs, own writes and continuations; include cross-source due changes and conservative conflict rejection, replacing C2's refusal of another listed due source. On ordinary data, two pieces' requests stay independent and ready ones keep C2's order; refusal is limited to the accepted rule on listed due sources (§4). A next moment that elapsed after its piece began is admitted late, at most once in a row; one already due at the begin, or elapsing behind a catching-up piece, is skipped (§4). Mounted-deck tests under a controlled clock pin no-moment/same-moment across awaited writes, overlapping operations, obsolete load callbacks, external snooze, acyclic conflict rejection, every row of §6's C3 cases and past-next recurrence/restart. C3's tests first pin each row's “C2 today” outcome, where it has one, against the C2 code, then show the change; this includes the C2 test named there whose expected outcome C3 changes. Until C3, C1/C2 may wait more conservatively but must never cancel per intermediate write or block ordinary input. | C2; net-scope and conflict-policy acceptance (accepted); two pieces on one source (decided); elapsed moments (decided)          |
| D. Prove generation and storage hand-over | Add file-backed host evidence for C1/C2 readiness and detach controls. Cover grace outcomes, failed/deadline saves, dropped required continuations, serialized successive pushes, accepted serial snooze, restart/reinstall/replug and abrupt termination. No new runtime gate waits until this slice.                                                                                                                                                                                                                                                                                                                 | C3; C1/C2 host controls; interruption-policy acceptance                                 |
| E. Integrate teaching and API evidence    | Cross-package checks and executable authoring examples cover late guards, no-op/restart, start settlement, both consumption strategies and recurrence. API reports, public docs, deck-kit pages and instrument entry agree with the fully composed feature. Body helpers have their own sentinel tests; no claim that test deck runs them.                                                                                                                                                                                                                                                                             | C1–D and applicable API/design/teaching acceptance                                      |

### Hand-over dependencies

**The reaction push hand-over (#301) supplies** the per-source applied-revision identity:
profile/storage key and source name, owning-build lineage and monotonic number.
Applied expected changes, body writes and take-backs advance it, including
writes of equal values. Coalesced saves keep the revision actually serialized;
callback completion cannot relabel a save with a later memory revision. The reaction push hand-over (#301)
supplies the detach request, processed detach/history, reading identity, item
and original host time/kept-revision maps, comparison, recovery, the read-retry rule, and named fresh fallbacks. Its detach
report records each source's held revision and latest revision confirmed saved,
separately from the revision used by an earlier reaction observation.

Every source named by a transferred point or inherited report has an explicit
report entry. If a build has neither successfully loaded nor written a source,
it reports the held and confirmed-saved revisions it inherited, unchanged. A
failed or outstanding load does not erase that inherited pair. If there was no
inherited provenance, report explicit unknown for that source; never omit the
source or treat a missing entry as a report that might arrive later. Comparison
points retain their own item/time/revisions independently of these per-source
report entries.

Before B, a successor may bind a loaded value to the reported confirmed-saved
revision only if no value was written after that confirmed save and no unsaved
write remained when the reply was captured. Otherwise the loaded revision is
unknown, with the named whole-reaction fresh fallback. Do not label disk data
with the held memory revision or stale reply-time saved revision just because
its load is later. A save still pending at the reply can complete afterwards; a
core-queued save can instead be refused. Time alone never qualifies the result.
Before B, this binding yields matched or unknown; it cannot prove an older
loaded revision. The reaction push hand-over (#301) tests the older-revision comparator with constructed
provenance and tests the unknown path with its own report. A file-backed
proven-older hold becomes reachable with B's post-drain receipts.

**Slice B (#367) builds on #369 and precedes C1.** It uses that counter, report and detach
request, whose first occurrence starts B's one-second retirement/drain deadline.
B owns retirement-time file access, accepted-queue and covering-save reports,
ordinary save attribution and known/unknown storage receipts. It adds the
corresponding core, host and storage messages and updates `PROTOCOL`. The
counter's label says which data was serialized; B's attribution says whether the
covering save succeeded, failed, was refused or remained unconfirmed at the
deadline. B introduces no second counter and has no due API gate. #347 supplies
its ordinary field semantics; A supplies reporting containment.

The host observes `handover.retirement`, a named `RetirementReport` including
accepted queues and core-coalesced saves, before release. `HostedDeck` shares
the mounted deck's `handover` object. `handover.receiveKeptReceipt` associates
a released `KeptReceipt`, or explicit `"unknown"`, with reads independently of
reaction commitment. `handover.invalidateKeptReceipt` separately clears saved
evidence, including a receipt delivered afterwards. Protocol 11 introduced
pending/save flags, release receipts and unknown provenance. The host owns the
single deadline. Core owns operation revisions and suppresses queued-save
dispatch after stop.

B's post-drain receipt, bound to the source and loaded data, supersedes the
reply-time saved figure. A source whose file an intermediate build never wrote
or replaced keeps its earlier receipt unchanged, even if that build's read is
outstanding or failed. Merely passing file ownership neither advances its
revision nor changes known evidence to unknown. Inherited unknown evidence
stays unknown. A push replacing an outgoing deck delivers `"unknown"` if it
lacks a trustworthy receipt or an earlier writer may still save. A mount with
no outgoing deck skips receipt delivery. A new confirmed storage result can
update its source receipt.

B's emulated pushes prove ordinary snooze, field take-back and coalesced/queued
saves without due sources. Zero open runs cannot bypass queued saves. Pin early
completion, failed saves, the exact one-second deadline line, the two-second
unresponsive release and failed ten-second join outcomes, and untouched receipts
forwarded through unloaded/failed-read intermediates. C1 adds due-qualified
context to B's ordinary attribution; it does not implement the report or drain.
The reaction push hand-over (#301) and B retain their respective protocol changes; no authored testing API
or due-only host readiness permit is added.

**C1 consumes the replacement boundaries and adds due controls.** On processed
detach, disable due admission and cancel never-begun pieces. C2 owns the
body-write boundary described below. Hold the existing detach reply across T: no old due admission or candidate
commit. Block before processed detach and let T's wake run first: old due may
start while the candidate remains uncommitted. Use B's post-retirement read and
#301's fallback without reimplementing their shell work. Drain deferred ordinary
results before due admission. Attribute due take-back diagnostics to B's covering
save outcome. Notify the reaction hand-over when the loaded record's first due check settles,
including no work, replay, failure/refusal and the non-admission outcomes stated
in §5. C1's tests prove that integration, not another reaction comparator. C2
adds the cancellable body requests described below.

**C2 permits writes from dispatched bodies and cancels pending requests.** Detach
rejects every already-parked request. An already-dispatched body may apply its
own write without waiting, before release/deadline; if it would
park, reject it and prove it cannot apply when the blocker later clears. No
new admissions or continuations start. Test success-before-write, saved E with
no successor replay, and failed/deadline saves with U replay. Until C3 supplies
cross-piece scopes, C1/C2 refuse due-origin expected changes or writes to another
listed due source. C2 permits the piece's own source and ordinary non-due kept
sources. C2 preserves C1's cross-source expectation check and refuses body
writes to those same listed sources before their change callback runs. An
ordinary change settling during grace still reconciles the open owning piece
before its write can apply; this never derives or admits successor work or
adds a new could-not-be-worked-out planning warning after detach.

**C3 enables cross-piece changes** with the attribution, net comparison and
conflict tests in §4, replacing that explicit interim refusal. On ordinary
kept data, another due piece's body write never overtakes, queues behind or
is refused because of a parked request. Ready requests keep C2's order, by scheduled moment, then due list, then
call, and a pending piece's expected change waits
([§4](#when-two-due-pieces-meet-on-one-source)). Refusal is limited to the
accepted conflict rule on listed due sources. Overtaking stays an
ordinary-change rule. C3 also applies the begin-time rule for elapsed moments
([§4](#a-moment-that-elapses-behind-an-open-piece)).
C1/C2 could wait more conservatively but must not cancel on an intermediate ordinary write or
add any ordinary input barrier. Each slice ships its actual limited contract
and teaching. D adds complete file-backed evidence for gates already required
and wired in B, the reaction push hand-over (#301) and C1/C2; it does not postpone ordinary persistence
or predecessor due disablement until an integration-only slice.

#### As built in C3

C3 refines §4's begin from first admission to the later of the piece's moment and the settlement of the work before it, on that work's own timeline. The aim is to bound the effect of how long work holding admission takes: a hold ending before the held piece's next-but-one moment preserves runtime perform/skip decisions, while a longer hold permits at most one additional elapsed moment to run before skipping the rest. Building C3 also settled four points the rules leave to the code:

- **The conflict rule is symmetric on a listed due source.** A due write of a
  listed due source is refused, and its piece cancelled, whenever another due
  piece's unfinished operation has touched that source: by an expected change,
  an applied write or a parked request. This includes the source's own piece
  while it changes its own record, so a cross-source writer meeting an open
  owner is refused too. At most one due operation therefore holds a listed
  source's scope at a time, and no due write ever waits on due work. A piece
  that has not begun, or a continuation waiting between runs, waits instead; it
  holds no operation, so no cycle can form.
  The check is made when the write is called. A parked request is not checked
  again when it applies: its operation already holds the source, so any other
  due write of it is refused at its own call and any expected change of it
  waits at admission.
- **A waiting continuation holds no scope.** Between a run's settlement and
  its follow-on's admission, the piece's operation has no outstanding run or
  write, so it holds no scope: other pieces' comparisons of the sources it
  touched are made then, and their writes of those sources are not refused.
  The follow-on starts a further scope that holds only what it touches
  itself. Counting waiting continuations would let two continuations each
  wait on the other's piece.
- **A cancelled piece's scope ends when its bodies are aborted.** Its
  take-back has applied and an aborted body's writes are refused, so it can
  change nothing more. Its sources no longer hold other work while the aborted
  executions report back, and its settlement is judged at the cancel too,
  however it was cancelled. A cross-piece refusal of a body write made while
  no due check, event or operation is running settles the piece before the write call returns. One
  made while any of them is running, for example before the body's perform
  call has returned, is settled when the work that started it ends, in the
  same turn; so is any other cancel made while a due check is running, such as
  a refused continuation. Work a reaction enters meanwhile is ordinary work,
  not the cancelled piece's. The next moment gets the same begin-time
  judgement whether an aborted body reports back first, the clock moves on
  first, even in the same turn once the refused write or its encloser has
  returned, or it never reports back. Through C2 the
  sources waited: the "external move" case in §6, read there from code as
  admitting Z at once, waited for A's aborted body to settle when measured
  against the C2 code. C3 admits Z at once.
- **A piece's own changes are never another operation's move.** While an
  ordinary operation's change of the source is open, the piece's body writes
  wait for it, and the comparison runs before they apply. A body write that
  meets another due piece's change is refused instead (bullet 1). A take-back
  of one of the piece's runs cannot wait: it lands inside the open change.
  Whatever ended the run, whether its failure, a press that superseded it or
  a press whose own expected change touches the source, the take-back is the
  piece's own progress. The comparison's starting moment moves with it, and
  the piece is judged as if nothing else had touched the source. The
  superseder's own changes are compared as usual, so the outcome is the same
  whether or not the superseder touches the source, as long as its own change
  leaves the moment alone.

#### Open questions

Questions 1–3 were delivered and tested in C1. Question 4 was
delivered and tested in C3. This list's questions 5 and 7 remain open for
their owners; question 6 records the B decision.

1. **Failed-read recovery and retries — C1 integration, delivered and tested in C1.** #301 keeps a
   required unreadable source pending. Inputs and successful reports from another
   source the reaction read can request a retry; clock beats, redraws, failure
   delivery and unrelated reports cannot. This rule composes with
   the loaded record's first due check, including transient kept-read and poll
   failures, without an extra entry. In `due-dispatch.test.ts`, “unreadable
   obligation data can recover on replug and then admit late” and “completes
   the loaded due check before a rollback baseline” cover these boundaries.

2. **Retry permission — C1 integration, delivered and tested in C1.** #301's `canRetryLoad` query
   permits or refuses another load without establishing revision evidence. Due
   work uses that existing boundary rather than introducing a retry timer.
   `due-dispatch.test.ts` tests “holds the carried point through a failed due
   read and its later permitted first check.”

3. **Shape-reset ordering — C1 integration, delivered and tested in C1.** #301 selects unknown,
   shape reset, unread, then older revision. This ordering composes with C1's
   due-check holds; it does not require a new recovery cause.
   `due-dispatch.test.ts` runs “holds the carried point through a failed due read and its later permitted first check” with and without a shape reset, against a failed read and an older revision. That varies the shape reset against an older revision only; the position of the unknown and unread causes in the order is #301's and is not retested here.

4. **Advancing through distinct elapsed obligations — owner: C3, with C1's
   attempt model and E's teaching.** Rule 8 cannot distinguish another item in
   a list from a recurrence calculated from an old time. With reminder A at
   18:30 and B at 18:31, B can pass while A's body is open. Likewise, a mount
   after both times can select only A. When A settles and exposes B, the
   current rule consumes B without calling it until another mount.

   Selecting every currently elapsed item in `perform(now)` handles the second
   case only; an item can still elapse after that plan while its run remains
   open. A single source can reliably expose one pending moment, or advance to
   a genuinely future moment after settlement, but the earliest-of-a-list
   pattern in [owed work](owed-work.md#limits) cannot yet
   promise each independent reminder during one mount.

   **Decided:** distinguish them by the piece's begin time, with no new
   discriminator or acknowledgement rule
   ([§4](#a-moment-that-elapses-behind-an-open-piece)). A moment that elapsed
   after the piece began is admitted late subject to the hold and catching-up rules; one already due at the begin was
   visible to `perform(now)` and is skipped as before. A piece admitted late because it elapsed while its predecessor was open
   is catching up and does not carry a further moment reached on its own timeline, even if an unused hold contains it. Admission late after a
   hold alone does not make it catching up; each hold has its own one-late-run limit (§4). Case 1 then performs B
   late. Case 2 performs B when the plan selects every item reached at `now`,
   and otherwise logs the loss for this mount. §6's C3 cases prove both, the
   old-time recurrence control and C2's touched-source exception.

5. **Restart and reinstall stop semantics — owner: D, using C1/C2 stop controls
   and B's storage outcomes.** Neither the idle restart rows nor app-quit
   evidence decides whether either event requests final stop before process
   loss. Establish the software event path and qualify any device-dependent
   behaviour before asserting a final-stop interruption line.

   Add the following two cases for each event, retaining the profile identity:

   | State at restart or reinstall                                                       | Required assertions after the event                                                                                                                                                                                                                          |
   | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | An end was dispatched and remains open; disk holds consumed E or still-owed U       | Record whether final stop ran or the process disappeared. E means no new end on relaunch; U permits one late end. An explicit stop uses the final-stop interruption line; abrupt loss promises no final line. External completion remains uncertain.         |
   | The end succeeded and an acknowledgement save of E is still in flight over stored U | Control whether U or E reaches disk, then assert the corresponding one late end or no call after relaunch, and the save/stop diagnostics the chosen path actually permits. Do not claim a completed end was interrupted merely because its save was pending. |

   Decide each event separately. If both use abrupt loss, state why these are
   the app-quit dispatched/save cases; if final stop is requested, prove its
   logs and save boundary instead of inferring a drain from its name. The
   table gives conditional assertions, not a selected event classification.

6. **Repair after uncertain writer release — B (#367) decision.** There is
   no automatic resave of successor memory. Release is confirmed only after
   the store's issued operations settle; successful native termination also
   fences that worker. A timeout proves neither. While that writer is tracked,
   later pushes replacing an outgoing deck receive `"unknown"` for the whole
   profile. Old saves can overwrite a successor's new value, and the shell
   leaves that writer's temporary files available.

   On late confirmation, invalidate the successor's potentially overwritten
   saved evidence without changing held values or dispatching a repair write.
   A successful save after that boundary restores evidence for its source;
   a failed save cannot. This deliberately makes no promise to recover a newer
   F overwritten by old E: restarting before another ordinary save loads E.
   The narrower resave alternative would write only sources whose saved
   evidence was invalidated and whose held revision is newer than the last
   file revision observed by the successor. If old E merely replaced the
   successor's F, it restores F, including F's future owed end. Under the chosen
   no-resave rule, restarting from E can permanently forget that end.

   The guard does not establish the final file's meaning. For a source holding
   `endsAt` and `note`, a successor can hold `{ endsAt: 40, note: 0 }` while an
   accepted predecessor body finally saves `{ endsAt: 20, note: 7 }`. Replaying
   the held source recovers the end at 40 but loses the accepted annotation;
   replay could also undo a consumed marker written by a late end result.
   A plain data file supplies neither field ownership nor a final revision to
   resolve that choice. Limiting the replay to invalidated sources leaves
   this conflict within each source, introduces another fallible save and
   cannot recover held memory lost before confirmation.

   The deciding difference is visibility. A narrower replay still needs a
   merge contract that plain JSON cannot express, so it could silently replace
   another accepted value. In this E/F case, no-resave loses at most F, the one
   owed value at stake. Late confirmation now emits a warning in the normal
   deck log naming the source: it says a previous build may have overwritten
   its saved data, that held data was not resaved, and to check the saved value
   and redo the change if needed. The user can therefore recover the intended
   change without an automatic whole-source replacement choosing for them.
   Keep confirmation as an evidence change with that warning, and keep writes
   as admitted deck work. No merge or automatic replay contract is introduced.
   The ordinary file-backed lifecycle tests cover old E
   replacing successor F, forwarding uncertainty, late confirmation, restart,
   and later successful/failed saves. No due call or repair gate is added.

7. **Observing lifecycle events on a device — owner: D's lifecycle evidence.**
   Extend the optional app-quit observation to a plugin restart and a bundle
   reinstall. For each, observe a waiting piece, a dispatched end, and a pending
   acknowledgement save; inspect callbacks, final diagnostics and the kept file
   before and after relaunch. Separate those observations from emulated event
   tests. Until observed, record restart/reinstall notification and save
   completion as unknown. Like the existing app-quit observation, this work
   gates no implementation slice and authorizes no experiment.

## 10. Open questions and limits

Questions 1–5 were accepted when C1 was scoped; C1's ticket (#290) builds on them and takes this section's decisions as accepted, except question 6. They answer #359's and #361's questions. C1 and C2 implement and test their delivered portions. Questions 6 and 7 are accepted and implemented in C3. Question 8 is decided with no code change. Question 9 is open.
Delivery ownership and ordering remain in the
[hand-over dependencies](#hand-over-dependencies); the questions below do not
reopen those contracts.

1. **Wait versus skip.** Accepted: non-reserving waits with explicit overtaking
   and possible starvation. This answers #359's wait-or-skip question in favour
   of running a promised end when its prerequisites become available. C1 and C2 implement this policy in their scope.
2. **Due-only discovery and naming.** Accepted: dueSources, not complete kept
   membership. Complete membership saves a list edit when due is added later,
   but costs every kept deck and detects no wholly unseen source. Due-only
   discovery requires an explicit registration/restart test when due is added,
   including closed content: otherwise a wholly unseen omitted source is silently never checked. The single deck registration considered in §8
   removes the double declaration and unlisted-due refusal at the stated cost
   to source-local teaching and reuse. C1 uses source-local `due` plus `dueSources`: locality and reuse
   outweigh the two-edit cost. Registration
   teaching and restart coverage remain required.
3. **Past-at-load work / #361.** Accepted: late admission from loaded records,
   not #361's log-and-skip outcome: skipping a promised undo leaves it undone.
   Revise #361's past-record outcome and proving tests before it is picked up.
   D and E must preserve this accepted policy; no discovery ticket should silently build
   the opposite past-moment policy.
4. **Planning time and no-op.** Accepted: pure perform(now) before first
   admission, selected-set stability afterward, and one selected-no-effects
   diagnostic per mount for a valid empty result. An unchanged record repeats
   that diagnostic after restart. C1 implements this contract; E must preserve its run-body
   timing limit; no extra testing API is proposed.
5. **Persistence and interruption.** Accepted: synchronous dispatch and no
   automatic detach/final-stop take-back. B drains ordinary failure
   take-backs and permitted writes from dispatched bodies within the same one-second bound.
   Durable expectation-time consumption can still lose recovery after abort,
   an unsaved take-back or an omitted required continuation. Prefer post-success
   marking for idempotent undo, while teaching replay if acknowledgement fails
   or misses the deadline. C1 implements the loss policy; C2 adds
   body writes, and D/E prove both strategies. No graceful app quit is assumed;
   the optional §5 observation gates no slice.
6. **Complete scopes and conflict policy.** Accepted: per-source net scopes
   through external-operation settlement, including cross-source due writers.
   The conservative conflict rule deliberately rejects some acyclic due-write
   waits to avoid cycle tracking, and logs each conflict. No ordinary press or
   write ever depends on a due request. C3 implements this policy; questions 7
   and 8 apply it and do not reopen it.
7. **Past next recurrence and distinct elapsed moments.** Decided: divide at
   the piece's begin time (§4), the later of its moment and the same source's previous piece settling on that piece's own timeline, or, with no previous piece or after an external change moves or removes its moment, the clock at derivation. This refines
   the former first-admission rule: unrelated latency no longer moves the
   boundary. A hold ending before the held piece's next-but-one moment preserves runtime perform/skip decisions;
   a longer hold permits at most one late run before skipping the rest. A piece
   admitted late after a hold alone is not catching up. A newly derived next moment already due when
   the piece began is skipped for this mount, with normal late admission on a
   later restart from that record. A moment reached on the own timeline after the piece began is admitted late
   at settlement as catching up, unless that piece was itself catching up or
   the moment fell in a hold whose late run was used. A moment reached on a
   catching-up piece's own timeline is skipped and logged, even if it falls
   in a hold whose late run remains unused. A moment still future on the own
   timeline can use an unused hold allowance (§4). Without that bound the rule would contradict rule 8: a 1-second
   tick whose body always takes 4 s would run back to back for the whole
   mount, where C2 stops it after one call. With it, the tick runs twice and
   then stops for the mount. The cost is a reminder C at 18:33 that elapses
   behind late B's open body: it waits for a later mount. The skip prevents an in-mount replay loop;
   it does not make a recurring timer self-healing. For reminders A at 18:30
   and B at 18:31, B passing while A's body is open runs late. A mount after
   both runs B only if `perform(now)` selects every item reached at `now`; a
   plan that selects only the earliest item loses B for that mount, with a
   log line. The late admission is not a promise for every elapsed reminder:
   a C at 18:31:30 is judged against B's late begin, so only a plan that
   sweeps every item reached at `now` performs each one. The begin-time test
   applies however the piece ended. A piece that fails or is superseded after
   its own write consumed A still admits B late. C2 already sends such a piece
   through the same settled branch as a worked one. The alternative, skipping every reached moment after a
   failure, would drop an independent reminder because of A's outcome.
   Rejected: keeping C2's skip of every reached moment, which no plan
   can avoid in the first case; admitting every reached moment, which replays
   an old-time recurrence through each missed period; an author-declared
   independence flag on `DueWork`; no bound on late admission; letting a later
   elapsed moment supersede an earlier one, which changes nothing because a
   source exposes one current moment; and skipping only a moment the piece
   itself derived, which the runtime cannot distinguish from B and which
   would restore C2's skip of B. Teach next-from-run-now and the plan-time
   sweep. §6's C3 cases pin each row. C3 implements it.
8. **Two due pieces on one ordinary source.** Decided: keep C2's
   application order. Each request waits only on ordinary blockers; requests
   released together apply by scheduled moment, then `dueSources` order, then
   call order; and no request is refused, overtaken or cancelled because of
   another piece. Updater writes compose on the current value, so a shared
   `history` keeps every append. The reason is a property: a deck's behaviour
   depends only on its data, its input and the clock, never on how long a
   body takes. Tests on a controlled clock can pin every outcome, and a log
   read in due order tells the same story on every run (S10 ends
   `one;two;three;`). No code changes, and the committed ordering test stays.
   A request held by an ordinary blocker still lands after a later unheld
   one, under this or any order, so a field set without reading the current
   value can end with the held value, unlogged.

   On ordinary data the accepted conflict rule excludes one option: a due
   write may not wait behind another piece's parked request. It neither
   requires nor forbids refusing a write that need not wait, and since no
   write there waits on due work (`:3803`), its rejection remedy is never
   triggered. On a listed due source, a write during another piece's
   external scope is refused and logged (§4).

   Rejected: call order across pieces. Its deciding case is a set-style
   `mode` that an 18:30 piece sets at 18:35 from a fresh fetch, after an
   18:31 piece set it at 18:31 from older information; due order lands the
   older value last. Call order would land the fresher one, but body latency
   would then pick the winner, and the same data, input and clock could end
   differently on each run. Freshness is the author's to state: put such
   writers in one exclusive group, which serializes them, or write with an
   updater that reads the current value when it applies and keeps the
   fresher one.

   Also rejected: refusing a write that meets another piece's parked
   request, and cancelling its piece. It is better for an ungrouped
   set-style field whose writers' follow-ons assume the value they set, such
   as a `lights` mode set cool by a focus end and warm by a sunset timer:
   refusal logs the collision and stops the stale follow-on, where the
   decision lets the held mode land last, unlogged. The same exclusive group
   removes that case. Refusal is source-wide: it keeps one of three
   overlapping appends to a shared source, cancels the other two pieces with
   take-back, and leaves a cancelled piece's acknowledgement undone. Waiting
   behind the parked request is excluded by the accepted rule, and letting
   the newer write overtake drops an earlier piece's change and
   acknowledgement. §6's C3 cases and its lifecycle table pin each row.
9. **Loss without confirmed release.** The late-confirmation warning is the
   only announcement that an unconfirmed old writer may have overwritten kept
   data, and it fires only when the same shell later confirms that writer's
   release. After a restart or reinstall without that confirmation, the loss
   is never announced: a fresh shell keeps no record of the unconfirmed writer
   and loads what the file holds, so a due end the successor had saved can be
   gone silently. [Kept sources](kept-sources.md#limits) records this as a
   known limit. A late save by an unconfirmed old build can also restore a due
   record from before an end that already ran; a fresh shell then loads it and
   admits that end late again (question 3), so the end replays. An
   emulated-app test executes the replay from a restored record; whether a
   real old writer can survive a restart is unobserved. Open: accept it for
   owed records, or keep the uncertainty record across shells so a later
   shell can warn. No recommendation yet: the kept-sources note's earlier
   acceptance covered only lost kept values, and it now waits on the device
   observation below. D and E, which prove
   restart behaviour of owed work, wait on it. The device observation that
   decides it is whether an old worker blocked in a rename survives a real
   restart or reinstall and lands its rename after its release was reported
   but before the fresh shell's sweep removes its temporary file. A rename
   that lands after that sweep finds its file gone and fails.

The [hand-over contract](#hand-over-dependencies) fixes the composition for
C1/C2 and the D/E integration evidence. C1 adopted and implements the
source-local `due(data)` / `DueWork`, `dueSources`, and
`assertDueSourceRegistration` discovery and admission surface in §8. This does
not settle the complete external-change contract. C2 implements the accepted
body-write ordering; C3 implements cross-source scopes and conflicts.

Limits that remain:

- No exactly-once external completion. Durable expectation-time consumption can
  lose required undo on abort, unsaved failure take-back, dropped required
  continuation or abrupt termination. Post-success acknowledgement can fail or
  miss the deadline and permit duplicates. Retirement avoids refusal merely at
  commitment; it cannot make a filesystem operation or external effect succeed.
- Detach/history precedes reaction commit; fallback fences old authority and
  starts fresh with a log. Loading evaluations cannot diagnose an unread
  source. A complete omission resolves that dependency but its distinct fresh
  start follows every proven-older hold. Unknown provenance also waits for
  those holds. A baseline can absorb the transition that drops a read, a
  press's included, while its body and save proceed. Async post-rebase writes
  can repeat an entry. Due work transfers no attempt history and admits only
  after its post-retirement kept read. Native/external operations can outlive
  bounded cleanup, with reported uncertainty. No drain deadline restarts or
  durable execution journal, due retry cadence or fairness guarantee is added.

- Reactions remain ordinary presses and may supersede a press. #347 can
  restore an equal later field value; use an exclusive group for the documented
  remedy. Exclusive has one supersession meaning within every admitted set.
- One source exposes one current moment, not timer history. Empty late choices
  and skipped recurrences can remain recorded and become eligible again after
  restart. Attempt history grows with an unbounded series during a mount;
  replacing it with a high-water mark would lose legitimate older replacements.
- An unfinished external writer can postpone due work forever; in-flight code
  may ignore abort. Whole-change comparison cannot undo an external effect.
  Initial late choices are testable on the test deck, but body and later-stage
  timing need helper tests. A read that never succeeds supplies no invented
  deadline. App quit has no promised final log or save completion.
- C1/C2 implement the authoring API and limited body-write contract in §8. The remaining slices and
  their stated contracts are not established by that implementation; this note
  does not claim real installation, hardware or external-service validation.
