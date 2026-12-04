# Push hand-over: continuing what the deck observed

**Design decision for #369, 2026-11-14.** Checked against
`2ea31493d1761c86bc17de2cd7aa44c5a0eb00d6`, where #301 is merged.
Small A is selected for implementation; this note changes no runtime code. [Reacting to data](reacting-to-data.md#known-limits-at-a-push)
explains the shipped behavior. [Issue #369](https://github.com/mike-north/liquideck/issues/369)
names limits 1–5; its [sixth-limit comment](https://github.com/mike-north/liquideck/issues/369#issuecomment-6871355603)
adds the reset of UI state and page. [Issue #397](https://github.com/mike-north/liquideck/issues/397)
identifies the seventh, polled receipt-time limit. The #369
[model question](https://github.com/mike-north/liquideck/issues/369#issuecomment-6881065170)
asks what comparison memory belongs to.

**Chosen design: small Option A.** Consume a source floor only when a report
at least as recent as its inherited boundary arrives; older matching content
does not consume it. The code trace in §2 explains the intended outcomes of
[§5's proving cases, rows 2 and 3](#every-limit-including-the-costs-left-in-place)
without transferring source or control values. A kept dismissal covers Done
when that preference should persist. Limits 1, 4, 5 and 7 and the page case remain
open; the correction does not close #369. No frequency evidence establishes
which limit users encounter most.

B's extra plugin-visible benefit over that correction is avoiding the polled
branch wait in limit 5, plus UI/page continuity only with additional contracts.
For existing cursorless feeds it still needs floors and retains limits 1 and 4. A kept source already covers Done when dismissal should persist. Those gains
do not presently justify snapshot cloning, journals, owner matching and an
installed-shell migration. Sections 3–5 retain a concrete B candidate and its
acceptance cases so the comparison does not hide those costs or decisions.

Small change A is implemented. Option B remains deferred. The deck worker's per-call
clock round trip remains outside scope. BRIEF is unchanged.

## 1. What the current hand-over knows

At retirement the runtime freezes reaction definitions, last eligible items,
source report digests and kept revision evidence. Storage release separately
supplies post-drain receipts under protocol 11, after accepted queues and
covering saves settle within that same retirement deadline. The receipt binds
the loaded JSON to its saved revision. When replacing an outgoing deck, the
host uses `"unknown"` while an earlier writer may still save. This storage
ordering does not change small A's comparison floors or transfer values. Source values, control UI
values and the page are absent from that token
(`packages/core/src/runtime.ts:1681`,
`packages/core/src/reaction-history.ts:95`). Commit matches name and reading
identity, installs the old item and source floors, and tries a completed
candidate observation (`packages/core/src/runtime.ts:1655`). Thus saying that
Option A rebuilds comparison memory does **not** mean that it transfers no
memory today: it already carries an item, then reconstructs its usable input
context through independent reports.

A floor accepts either a report whose host receipt time is at least the old
report's, or equal content, including any retained matching feed event. It
then deletes that source's floor, even if another dependency still blocks the
reaction (`packages/core/src/runtime.ts:1868`). A separate strict comparison
requires the observation time to be later than the inherited reading
(`packages/core/src/runtime.ts:1899`). Source receipt time and reading time
serve different jobs.

Feed content is especially weak ordering evidence. Hashing removes the local
`at` and `seq`, and hashes the latest event; matching can search the retained
window (`packages/core/src/runtime.ts:1537`, `:1543`, `:1552`). Those stamps are
assigned by each runtime, not the producer
(`packages/core/src/runtime.ts:2210`, `packages/core/src/types.ts:195`). Two
identical payloads can be different occurrences. A late local receipt does
not prove a later producer event.

### All seven limits at this revision

The notice prefix is `the reaction <name>:`. These notices identify risky
comparisons, not proof that every such comparison repeated or missed an entry.
The cited implementation describes the checked revision. The tests characterize
the remaining limits and verify the fixes for limits 2 and 3 in #398.

| Limit                                                    | Condition and possible outcome                                                                                                                                                                                                                             | Full log line                                                                                                                                           | Evidence                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Repeated feed value**                               | Old feed sees home → car → home. The new connection still has home → car. Its earlier home satisfies content matching; another tracked read uses car before the delayed latest home arrives. Entries can repeat.                                           | `the reaction <name>: on push: <source> used an earlier matching report`                                                                                | `packages/core/src/runtime.ts:1879`; `packages/core/test/runtime/reaction-push-limits.test.ts:12` and `:58`                                                                                                                                                                |
| **2. Older equal data releases a floor — fixed by #398** | Older equal data permits comparison without consuming the inherited floor. Older differing cached data remains held until a recent report arrives, preventing the demonstrated repeated entries.                                                           | `the reaction <name>: on push: <source> used an earlier matching report`; `the reaction <name>: waiting on push: <source> has not caught up` while held | The former deletion is at `packages/core/src/runtime.ts:1886`; the corrected outcome is tested in `packages/core/test/runtime/reaction-push-limits.test.ts:118` and across lifecycle events in `packages/core/test/runtime/reaction-floor-lifecycle.test.ts:37` and `:50`. |
| **3. Early third build — fixed by #398**                 | A custom host prepares C before B commits. B retains and forwards A's outstanding boundary even after older equal data permits comparison, preventing the demonstrated repeated entries in C.                                                              | `the reaction <name>: on push: <source> used an earlier matching report` in B; `the reaction <name>: waiting on push: <source> has not caught up` in C  | Forwarding at `packages/core/src/runtime.ts:1695`; `packages/core/test/runtime/reaction-push-limits.test.ts:83`. The plugin's serialized two-push ordering is checked separately in `packages/plugin/test/live/reactions.test.ts:718`.                                     |
| **4. Backlogged feed meets receipt time**                | Old connection has reached office; the new one is behind. A delayed intermediate car event arrives after the old report time, clears the floor by time, and enters; delayed office enters again too.                                                       | `the reaction <name>: on push: <source> met the report time but may still lag in events`                                                                | `packages/core/src/runtime.ts:1878`; `packages/core/test/runtime/reaction-floor-boundaries.test.ts:70`                                                                                                                                                                     |
| **5. Short branch visit during catch-up**                | A reaction branches into and out of focus while its polled DND dependency is behind. Neither branch entry is accepted before DND reports. Successful on-schedule polling bounds that wait by a cadence; failures or delayed fetches provide no such bound. | `the reaction <name>: waiting on push: <source> has not caught up`                                                                                      | `packages/core/src/runtime.ts:1800`, `:1888`; `packages/core/test/runtime/reaction-push-limits.test.ts:33`                                                                                                                                                                 |
| **6. Done or page resets**                               | The old item is absent after Done or a page change. The new mount's initial local UI/page produces a defined item against that carried absence, entering again even with equal source data.                                                                | `the reaction <name>: on push: UI state or page may have restarted`                                                                                     | `packages/core/src/runtime.ts:1857`, `:1971`; `packages/core/test/runtime/reaction-ui-reset-limit.test.ts:9` and `:43`                                                                                                                                                     |
| **7. Polled fetch straddles an entry**                   | A candidate fetch samples a different value before the predecessor enters, but core receives it after that entry. Its receipt time clears the inherited floor; it can replace the carried item and a later poll can enter the predecessor's state again.   | `the reaction <name>: waiting on push: <source> has not caught up` while the report is pending; no receipt-time warning for the polled report           | `packages/core/src/runtime.ts:1527`, `:1878`, `:2260`; `packages/core/test/runtime/reaction-poll-receipt-limit.test.ts:11`                                                                                                                                                 |

Limit 6's diagnostic cannot distinguish a reset from new data or an explicit
preparation input. It is emitted at the first accepted differing local-reading
comparison, not as evidence that UI values were compared or restored
(`packages/core/src/runtime.ts:1857`). In particular, a delayed comparison
waits first; `reaction-ui-reset-limit.test.ts:31` asserts the notice ordering.

Recording when each poll started would change the receipt-time contract; that
open limit belongs to #369 and is not changed here.

## 2. Compare with the two smaller baselines

**Leave it:** retain the shipped floors and their notices, accepting the
trade already stated in `docs/research/reacting-to-data.md:264`–`:276`.
At the checked revision this costs no new protocol, migration or behavioral
change, but keeps the counterexamples in §1. Since #398, limits 2 and 3 no
longer reproduce; limits 1, 4, 5, 6 and 7 remain.

**Small A correction:** older equal data may allow a comparison to proceed
and perform an entry. That permission does not consume the floor: only a
report at least as recent as the inherited report may delete it. Later cached
observations must still satisfy that retained boundary.
The candidate change is the deletion condition in
`packages/core/src/runtime.ts:1886`, not a new freshness rule for external data.
Keep notices bounded once per reaction/source even when a floor remains;
otherwise the current deletion-based diagnostic bound would be lost.

### Trace of the floor-retention rule

At the checked runtime revision, restricting floor deletion to `byTime` leads
through the following code paths. The
[§5 proving rows](#every-limit-including-the-costs-left-in-place) state the
behavioral assertions still required:

- **Row 2:** `commitHistory` installs the inherited report map and tries the
  completed candidate reading (`packages/core/src/runtime.ts:1667`). An older
  equal primary V passes `byData` (`packages/core/src/runtime.ts:1879`). With
  deletion at `:1886` restricted to `byTime`, that source's :60 floor remains.
  Auxiliary recovery then exposes cached X from :35; it matches neither time
  nor V, so `sourcesCaughtUp` returns false (`:1888`, `:1895`) before entry
  comparison (`:1800`). A later V report meets the time boundary but equals
  the carried item, so it enters nothing (`:1907`). A subsequent Y enters once.
- **Row 3:** the same retained :60 floor remains in B after older V matches.
  `sourceReports` first forwards unresolved floors (`packages/core/src/runtime.ts:1697`), then replaces one
  with a local report only when the local report is at least as recent
  (`:1705`). B's :01 report therefore cannot lower :60. C's :40 cached X fails
  that boundary, and its later V matches the inherited item without entry.
  This derives the no-repeat assertions from existing forwarding, not a new
  snapshot-transfer contract.
- **Other rows:** `byData` still permits entries from retained feed content,
  `byTime` still admits later receipts, and a failed catch-up still withholds
  comparison (`:1878`–`:1895`). Therefore limits 1, 4, 5 and 7 remain. The
  [kept-dismissal case](#does-a-kept-dismissal-already-solve-done) below derives
  Done's persistent-data behavior independently of floor deletion.

The source schedules are
`packages/core/test/runtime/reaction-push-limits.test.ts:83` and `:118`.
They now assert the no-repeat and later-Y outcomes of the correction;
`packages/core/test/runtime/reaction-floor-lifecycle.test.ts:37` and `:50`
cover the retained floor across replug and fresh starts.

| Limit                             | Leave the documented floors                                                                                                                                            | Ship only the small A correction                                                                                                                            | B's additional benefit and cost over small A                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Repeated feed value**        | Earlier matching occurrence can expose cached car before delayed home.                                                                                                 | Remains: retained content can permit a comparison and entry while its floor stays live. The row-1 trace still permits dim-car then dim-home.                | Cursor-backed feeds can discard the old occurrences. Cursorless feeds retain this limit under the fallback below. Requires producer evidence, cursor validation and a candidate-event journal; copying payloads alone adds no guarantee.                                                                                                     |
| **2. Older equal data**           | Auxiliary recovery exposes old cached X and repeats X/V.                                                                                                               | Eliminates the demonstrated duplicate by retaining the primary boundary. No source values, token version, public API or shell change is needed.             | No additional gain for this schedule; snapshot copying and validation would replace a problem already solved more cheaply.                                                                                                                                                                                                                   |
| **3. Early third build**          | Custom hosts can weaken the forwarded boundary. The plugin serializes preparations and does not use this schedule (`packages/plugin/test/live/reactions.test.ts:718`). | Also eliminates this demonstrated duplicate: the unconsumed strongest floor is forwarded by existing `sourceReports` (`packages/core/src/runtime.ts:1695`). | No demonstrated incremental plugin gain. Carrying whole snapshots through multiple hosts is larger than retaining the existing boundary.                                                                                                                                                                                                     |
| **4. Receipt-time feed catch-up** | A delayed intermediate car event can meet the time boundary and enter again.                                                                                           | Remains: this correction does not change receipt-time admission.                                                                                            | Solved only for feeds with ordered occurrence evidence. Existing cursorless feeds still use floors and retain the limit. Making cursors mandatory would instead require changing every existing feed connection contract.                                                                                                                    |
| **5. Short branch visit**         | Focus on/off is missed while DND is behind; successful on-schedule polling bounds the wait by a cadence, not arbitrary failures.                                       | Remains; a stricter retained boundary may lengthen a particular wait. The row-5 schedule still loses the quiet/idle visit.                                  | Genuine incremental gain: carry DND=true so the visit reads quiet immediately. Costs copies of all available polled dependencies, not just the current branch, shape/provenance validation and ordered observations; open expectations add the fallback in §3. There is no measured incidence or transfer budget.                            |
| **6. Done/page reset**            | Local dismissal and page restart can repeat meeting. A saved dismissal can already avoid the Done repeat.                                                              | Same lifetime; no new owner matching or value serializer.                                                                                                   | A page-only transfer is much smaller than arbitrary UI transfer, but does not preserve a transient local dismissal. Preserving that dismissal requires compatible owner identity and restricted transferable values. The gain is unproved on installed page following; kept dismissal needs neither new contract when persistence is wanted. |
| **7. Polled receipt time**        | A fetch straddling the old entry can return stale data late and permit a repeated entry.                                                                               | Remains: the report still clears the floor by receipt time.                                                                                                 | Transferring a snapshot alone does not establish when a fetch sampled; changing the poll contract remains open under #369.                                                                                                                                                                                                                   |

### Why choose small A

Small A addresses the two duplicate schedules traced above at the existing
boundary. Do not count those
as two common user harms: one requires a custom host, and neither has published
incidence data. The repository provides controlled failures, not installed-use
measurements justifying B's migration cost. A's acceptance is the narrow
behavioral correction plus tests and bounded diagnostics; no implementation
is supplied by this note.

B would add source-sized payloads instead of digests, structured cloning and
shape checks, a held-event journal, optional cursor evidence, UI compatibility
metadata and a failure path for installing the transfer. With cursorless
feeds it is a **hybrid that retains floor machinery**, not a replacement for
it. It must be costed that way. No archive size, latency, traffic rate or safe
journal limit has been measured for B. The historical read-analysis figures
in `reacting-to-data.md:302` measure a different change.

Small A uses the existing version-1 token and shell messages; it does not
require reinstalling the shell. B needs a new token version
(`packages/core/src/reaction-history.ts:118`, `:148`). The opaque token can
already travel in the retire/commit messages
(`packages/plugin/src/live/protocol.ts:35`, `:92`), but owner/cursor negotiation
and install acknowledgement are extra protocol work. Budget for a shell
protocol change and reinstall; do not assume the installed protocol-10 shell
supports them (`packages/plugin/src/live/live-folder.ts:14`–`:22`).

### Does a kept dismissal already solve Done?

**Yes, for a dismissal whose lifetime is kept data.** Trace the following
proving case through the runtime at the checked revision. Define
`defineKeptSource({ name: "dismissal", shape: { dismissed: "boolean" },
initial: { dismissed: false } })`, a Done action that writes true through
`patch`, and a reaction reading calendar.on && !dismissed. Starting with
calendar.on=true shows **Meeting** without a light action. After Done has
saved successfully, the key shows **Meeting dismissed**. A held successor loads
that same true value and commits the old history: it still shows **Meeting
dismissed**, with zero successor light actions. A fresh mount with the same
saved data after stop also shows **Meeting dismissed**, with zero light
actions. Use in-memory load/save and action ports for this proving case.

The unchanged absent item follows the existing kept-source lifetime
(`packages/core/src/source.ts:331`), revision checks
(`packages/core/src/runtime.ts:1809`) and unchanged-item entry rule
(`packages/core/src/runtime.ts:1907`). It assumes the dismissal was actually
saved and the later load succeeded; an unsaved/rolled-back value has separate
fallbacks (`packages/core/test/runtime/reaction-revisions.test.ts:26`).

It is not an equivalent expression of a **transient** Done: a dismissal held
as local UI should reset at restart, whereas this one persists through restart
and reinstall. Nor does a kept boolean preserve the app's selected page.
Use kept data when that persistent preference is intended; do not call it a
complete solution for every instance of limit 6. Under chosen small A,
local UI and page reset remain documented costs. Broad UI transfer is deferred;
a page-only change can be considered independently if that is the remaining
user requirement and the installed observation in §7 supports it.

## 3. Concrete Option B candidate, deferred

These rules make B an assessable alternative; they are not obligations added
to small A. Continuity applies only to unchanged definitions. Changed,
unidentifiable or incompatible definitions take diagnosed fresh starting
points. That can absorb an entry and must not be advertised as full continuity.

### Transfer and polled observations

Call answered retirement R and enabling the successor's automatic entries C.
The predecessor owns automatic entries before R; the held successor draws but
cannot enter until C. Transfer matching last items/read identities, all
available polled reports including unused branch dependencies, original
freshness and report provenance, supported feed windows, compatible UI/page
values and the existing kept revision evidence. Source functions, secrets,
action executions and handles are not transferred.

Match source name and definition contract; validate data against the new shape.
Unknown data remains unknown. Install the copied reports and comparison items
atomically, without redating them. A candidate cache older than the copied
report cannot overwrite it. Compare a newer completed preparation endpoint
once; process new reports received during R–C in host order. Forward inherited
data/provenance unchanged until a real later observation supersedes it, even
when a custom host prepared a third build early. A failed refresh retains
cached data and does not date it anew. A later receipt is an observation, not
proof of a producer-side polled-data version.

### Cursor-backed feeds and the single cursorless fallback

**Propose optional producer occurrence metadata on a feed connection, separate
from its authored payload and local stamps.** A cursor must identify an
occurrence and order it within a stream/epoch across connections. Equal payloads
can have different cursors; a replay keeps its cursor. `FeedSpec` has no such
contract today (`packages/core/src/source.ts:168`); adding optional metadata
need not change existing event shapes or require existing feeds to adopt it.

For a feed that supplies validated ordered evidence, transfer its retained
window and latest cursor K. Journal candidate deliveries separately from its
`keep` window. At C:

1. Install old entries with their original stamps, entering nothing for copying.
2. Discard occurrences at/before K and deduplicate by cursor, not payload or
   receipt time. A delayed old occurrence after R is still old.
3. Apply candidate-only occurrences after K in agreed producer order, including
   all received during R–C. A newer occurrence received only by the candidate
   just before R also matters. Observe after each accepted occurrence before
   trimming the visible window to `keep`.
4. Continue that cursor boundary after C **and on reconnection/replug**. It is
   not just a commit-time filter. Preserve old stamps; assign new accepted
   occurrences stamps/counters on the continued deck clock, discarding their
   candidate-local stamps.

Old `[41:home, 42:car, 43:home]` plus candidate deliveries
`[42:car, 43:home, 44:office, 44:office, 45:home]` therefore enters office and
home once each, not car or the old home. Cursor 46 with payload home is another
occurrence, but a reaction returning only where stays in home and enters
nothing. Cross-source ordering uses the host observation order while preserving
each feed's agreed producer order. Gaps require an agreed contiguous watermark
or replay guarantee; an epoch change needs an explicit reset. Do not silently
sort available events and skip missing ones.

**Without a valid producer cursor, keep that feed's existing independent
candidate connection/window and the small-A content/receipt-time floor.** Do
not concatenate its old and candidate windows or claim which events are
candidate-only. Equal retained content permits comparison and entry;
only a sufficiently recent report consumes the inherited floor. Empty data
cannot prove receipt of an old event. This one fallback still governs cached
feed data at commit and subsequent observations; it forwards unresolved floors
across another push. It retains limits 1 and 4 and can wait on a branched feed
read. B thus cannot promise closure of all seven limits; the polled receipt-time window also remains.

A mandatory cursor or a single connection owner surviving build replacement
could remove that fallback, but would impose a new capability on every feed
or move user connection code out of its per-build lifetime. Neither is
recommended here. A journal is transient hand-over evidence, not owed work.
The cursor-backed suffix drain deliberately changes today's rule discarding
intermediate held entries (`packages/core/src/runtime.ts:123`, `:1656`);
its memory/overflow costs cannot be hidden in source `keep`.

### Candidate answer for UI owner identity and transferable values

Retain only BRIEF's owners: **the deck, a container or a key's factory**.
Propose an internal key formed from the authored module and state declaration
identity (explicit `name` when supplied, otherwise its owning binding/call
site), plus its owner path in the deck definition. A factory path includes
its distinct placed result/instance, not just the shared state call site.
A container path includes the enclosing owner and primitive shown item; carry
only a still-open matching showing, not an old closed showing or another
visit to the same item. If those instances cannot be distinguished, restore
none of the ambiguous values and baseline their affected reactions.

The compatibility identity includes initial value, handlers and expiry policy
with fixed captures. Changes make the value fresh rather than importing old
meaning. The page transfers only if it still exists and the host can honor
it. Copy absolute expiry deadlines; an expired value resets before comparison,
and a copy never renews its lifetime. Runtime owners and display names alone
cannot supply these cross-build identities today
(`packages/core/src/state.ts:4`, `:94`, `:106`, `:183`).

Propose transferable values restricted to null, undefined, booleans, strings,
finite numbers, ordinary valid Dates, dense ordinary arrays and plain records
of the same with enumerable string data fields; reject cycles, functions,
accessors, symbols and custom prototypes from transfer. Proxies remain unsupported, not reliably detected by a clone
check. This restriction applies to **transfer**, not to using `state<S>` in a
running deck: arbitrary S remains accepted today
(`packages/core/src/state.ts:76`). Failed validation leaves that owner's UI
fresh and diagnoses the affected reaction baseline; it must not fail silently
or compare a carried item against incompatible reset inputs.

This conservative key/value contract is preferable to serializing arbitrary
objects or matching duplicated names. It needs an implementation of identity
and instance matching, not an assumption that one already exists. Validate
as much as possible before R; any installation/validation failure after
irreversible retirement leaves automatic entries held until a diagnosed
fresh-start path can establish usable baselines. Never revive the predecessor
or extend its grace to conceal a failed transfer.

The cost to authors is explicit: an unrelated edit no longer resets compatible
modes. To deliberately start one value fresh on a push, give that definition
a new explicit `name` (part of this proposed identity) or change its initial
value/meaning; baseline reactions using the changed definition. An existing
reset message can reset a value without pushing. Restart resets all UI.
No global reset-on-push switch is proposed, and no such name-based transfer
behavior exists in small A.

### Candidate answer for an open expected change

**Do not transfer runs, overlay functions or an overlaid value as world data.**
Carry the raw report. If a predecessor's compared item depended on a source
with an unresolved expected overlay at R, mark that reaction for a diagnosed
fresh baseline in the successor, rather than compare its old overlaid item
against the copied raw value. Use the predecessor's last and held dependency
sets conservatively; where dependency evidence is insufficient, baseline all
potentially affected reactions, not guessed individual branches. Log a reason
such as `starting fresh on push: its expected change could not continue`.

For those reactions, the copied raw cache and preparation journal cannot
establish the new baseline: that would learn off and then repeat the old on
when its confirming report arrived. Instead wait for the predecessor's
confirmed disposal after its existing run grace, then obtain the first usable
report from a polled fetch started after that barrier, or the first actual
feed event from a connection started after it. The first such observation is
learning, not entry; a failed fetch, empty connection or clock tick supplies
no confirmation. Required kept loads still need their existing storage proof.
If required data never becomes usable, that reaction remains learning, with
its cause visible. Forward an unfinished baseline across another push rather
than claiming it completed from a copied cache.

This intentionally sacrifices entries during that interval and adds a
post-disposal observation barrier to B. It uses the existing run grace and
termination bound, not a longer deadline. It avoids replaying an execution or
making an expectation into truth; the later report is still only what the
source observed, not proof of an external action's final effect. A settled run
with an overlay still awaiting a confirming fetch counts as unresolved for this
barrier, even when `handover.openRuns === 0`. The count excludes settled runs
still awaiting confirmation. [`Handover.openRuns` at `c957aa69`](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/handover.ts#L76-L98).

Already admitted executions, results and follow-ons retain their existing grace
and stop behavior (`packages/core/test/runtime/reaction-boundaries.test.ts:120`);
none is replayed by the successor. UI state must not hold an obligation to
undo an action. Kept data retains its own load/save/take-back rules and
`KeptRevision` checks. Retirement freezes observations immediately; the host
then drains accepted work and covering saves before releasing file access.
`handover.retirement` covers accepted queues and covering saves, including
coalesced saves that can still be pending at zero open runs.
[`Handover.retirement` at `c957aa69`](https://github.com/mike-north/liquideck/blob/c957aa6946d094ad20188169002cbad0b8437a69/packages/core/src/handover.ts#L185-L203).
`handover.receiveKeptReceipt` supplies release-time storage evidence when an outgoing
deck is replaced. An unconfirmed writer can still replace a successor file.
When the host confirms release or termination of a writer it tracked, it
invalidates earlier save evidence without resaving held data.
See [kept-file hand-over](kept-sources.md#3-where-it-lives). This choice adds no deadline, new retry
or guarantee that a pending action's result will have reached the world.

The need for this fallback is concrete: views apply run-owned expected changes
(`packages/core/src/runtime.ts:2044`), report data excludes those overlays
(`packages/core/src/runtime.ts:674`), and a confirming report drops them under
its own ordering rule (`packages/core/src/runtime.ts:2166`). B must state this
lost continuity in its cost, rather than claim raw data alone closes every case.

## 4. Comparison memory, lifecycle and the clock

Under **chosen small A**, the carried item, observation records and source
floor are transient hand-over evidence for comparing readings. They are not
author-owned UI state, do not introduce an owner, and do not extend any UI
owner's lifetime. A matching push carries the previous item and report
boundary while the new build reconstructs comparable readings from its own
reports (`packages/core/src/runtime.ts:1667`). Source values remain data;
timestamps, digests and kept revisions provide comparison evidence.

A retained floor may outlive the first accepted comparison in that running
build, including a replug; it ends when a sufficiently recent report consumes
it. A new worker started without history learns starting points instead
(`packages/core/src/runtime.ts:1630`). None of this changes the deck,
container or key-factory ownership rule in `BRIEF.md:35`. **Small A proposes
no BRIEF sentence or change.** The
[reaction design's hand-over decision](reacting-to-data.md#hand-over-decision-for-369)
records the same boundary.

B's owner-continuity contracts remain deferred. Any future BRIEF sentence
classifying comparison memory or extending compatible owners across a push
belongs to those B contracts and requires explicit approval if B is pursued.
There is no approved sentence for B here; transferred source observations
would still remain data rather than UI state.

| Event                                            | Chosen small A                                                                                                                                                   | Deferred B candidate                                                                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Matching push                                    | Carry reaction items and retained floors, reconstruct comparable readings; local UI/page and feed windows still restart.                                         | Copy polled observations, cursor-backed windows and compatible UI/page. Cursorless feeds retain independent windows/floors; affected pending expectations learn afresh. |
| Replug                                           | Keep the worker, current item, UI and unconsumed floors; refetch/reconnect without redating cached reports. No new deduplication guarantee for cursorless feeds. | Also retain the transferred cursor boundary across reconnect, so old occurrences cannot roll back the copied window.                                                    |
| Plugin restart, crash, app quit, login or reboot | No predecessor: fresh UI and learned starting points; kept data has its own durable lifetime.                                                                    | Same. No transient transfer, cursor or UI snapshot is persisted or reloaded.                                                                                            |
| Reinstall, including a protocol upgrade          | Fresh UI/history and source learning; kept data still follows its separate contract.                                                                             | Same. A shell migration does not reload a prior transfer token.                                                                                                         |

These current distinctions are in `docs/research/reacting-to-data.md:222`,
`:354` and `packages/core/src/source.ts:173`; replug reconnects in
`packages/core/src/runtime.ts:2332`. B changes the push lifetime of transferred
data, not its classification. Its source API/deck-kit documentation would need
to change with that behavior, not ahead of it.

Both options retain **one authored deck clock** for `view.now`, timers,
animations and expiries (`BRIEF.md:36`). Host observations can happen between
draws while both deck clocks remain at mount time
(`packages/core/test/runtime/reaction-handover-contract.test.ts:26`). Small A
retains the existing observation clock and strict reading-time comparison; it
does not silently fix equal-time observations. B needs deterministic host
barrier/event ordering at equal milliseconds, separately from producer cursors.
At C its continued clock uses a nondecreasing endpoint: no rewind to preparation
time and no replay of elapsed beats. Buffered source observations are evaluated
in order at that endpoint; crossing a whole meeting enters none, ending inside
it enters once (`reacting-to-data.md:210`). This does not reconstruct every
past clock/feed combination.

The blocking worker mailbox in `packages/plugin/src/live/deck-worker.ts:120`
and shell answer at `packages/plugin/src/live/shell.ts:139` are unchanged.
Replacing that per-call clock round trip is outside #369 and is not counted
as a benefit of either choice.

## 5. Behavioral acceptance cases

Assertions concern intended entries and pictures, not captured log output.
Logs support diagnostics. Keep each regression test's failing result from
before the change. Use the emulated app, controlled source ports/clock, two
built workers and structured-cloned retire/commit tokens; run no real action
or connection, and never read the real home directory. The existing worker harness
is `packages/plugin/test/live/reactions.test.ts:99`. A custom-host test is also
needed for limit 3 because the plugin forbids its preparation schedule.

### Every limit, including the costs left in place

The replug, restart and reinstall rows use the row-2 schedule: the inherited primary
floor is at :60, a completed candidate V report at :05 has matched by content,
the live cache holds X reported at :35, auxiliary recovery is still pending,
and the carried reaction item is V. The key displays the current primary
value, independently of whether automatic entry comparison is allowed.

| Limit         | Current reproduction and assertion for small A                                                                                                                                                                                                                                                                                                                                                             | Additional assertion needed for B                                                                                                                                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1**         | Home → car → home on old, candidate home → car; pulse a tracked dim input before delayed home (`packages/core/test/runtime/reaction-push-limits.test.ts:12`). Small A still permits dim-car then dim-home; retain this negative example, not a false fixed claim.                                                                                                                                          | With cursor evidence, the pulse sees transferred home: only dim-home enters, never dim-car. Delayed old home adds none; new office enters once. Check `keep` 1, 2 and 3; cursorless control retains its documented limit.                                                    |
| **2**         | Old V → X → V; candidate older V then cached X while auxiliary fails; recover after commit (`reaction-push-limits.test.ts:116`). Require zero successor X/V actions. The §2 code trace requires this no-repeat assertion when deletion is restricted to `byTime`; it is not a claimed test result. Add a later Y report and require one Y, to show the retained boundary does not suppress normal entries. | Same outcome, no incremental gain; copied V must precede auxiliary recovery.                                                                                                                                                                                                 |
| **3**         | Prepare C with X before B takes A's final V, then clone B's history into C (`reaction-push-limits.test.ts:83`). Require zero B/C X/V repeats and preservation of A's :60 boundary, not B's :01 report. The §2 forwarding trace requires these no-repeat and retained-boundary assertions under the chosen deletion condition. Add Y and require one C:Y; retain the plugin serialized-push test.           | Same outcome through inherited source data/provenance, not an incremental plugin feature.                                                                                                                                                                                    |
| **4**         | Old home → car → office; new feed delivers car and office late (`packages/core/test/runtime/reaction-floor-boundaries.test.ts:70`). Small A still repeats both: a known-limit control.                                                                                                                                                                                                                     | Cursor-backed feed rejects both old occurrences, preserving office; new home enters once. Repeat with equal host timestamps. Cursorless fallback keeps the control's repeat.                                                                                                 |
| **5**         | Old DND=true and focus=false; candidate DND=false; after C focus on/off occurs before DND catches up (`reaction-push-limits.test.ts:33`). Small A still misses the visit; keep that counterexample explicit.                                                                                                                                                                                               | Copied DND makes quiet enter once on focus-on and idle once on focus-off; later equal DND adds none. Two new-only cursor-backed feed events during R–C must each enter even with `keep: 1`.                                                                                  |
| **6**         | Done suppresses an active meeting, or Work → Home leaves its item (`packages/core/test/runtime/reaction-ui-reset-limit.test.ts:9`, `:43`). Small A still repeats for local UI/page. Separately keep the saved-dismissal push/restart assertions in §2; they already prevent the persistent Done repeat.                                                                                                    | Compatible local dismissal/page restores the picture with no repeated lights; clearing dismissal or explicitly returning to Work gives one new entry. Test distinct factory instances, closed container and unchanged expiry. A page-only variant proves only the page case. |
| **7**         | A candidate poll samples off before the old on entry but returns after commitment (`reaction-poll-receipt-limit.test.ts:11`). Small A still permits the later on entry; keep the earlier-receipt control.                                                                                                                                                                                                  | Recording poll start time requires a separate receipt-time contract decision under #369.                                                                                                                                                                                     |
| **Replug**    | Replug at :64 while the primary refresh remains pending; recover the auxiliary at :70. The key still shows **X**, but no X entry occurs: replug neither consumes the :60 floor nor redates cached :35 data. Answer the new primary fetch with V at :71: the floor is consumed, the key shows **V**, and no repeated V enters. A later Y report shows **Y** and enters Y once.                              | The stronger cursor/window assertions for B are separate below.                                                                                                                                                                                                              |
| **Restart**   | Stop that build with its :60 floor still live. At :70 start a new worker with no history and serve primary X and usable auxiliary data. The key shows **X**; first data is learned with no X entry and no inherited floor. A later primary Y report shows **Y** and enters once.                                                                                                                           | Transferred B state is likewise not persisted; its UI/feed pictures are specified below.                                                                                                                                                                                     |
| **Reinstall** | From the same retained-floor state, emulate a new installation at :70 with no token; serve primary X and usable auxiliary data. Initial UI/page and key **X** are learned without entry. No old floor is loaded; a later Y shows **Y** and enters once. Kept dismissal, if present, retains its separate data lifetime.                                                                                    | A B protocol-upgrade reinstall must also start without a transient transfer token.                                                                                                                                                                                           |

The lifecycle outcomes follow `replugged` preserving the running source objects and
only scheduling fresh I/O (`packages/core/src/runtime.ts:2332`), report times
being captured independently of later reads (`:1957`), and no-history
commit/first-report learning (`:1630`, `:1953`, `:1979`). Replug is therefore
not a way to clear a retained floor; restart and reinstall establish new
readings instead of carrying that evidence. The assertions are required tests,
not results reported by this note.

The chosen correction addresses the two traced target schedules while retaining
limits 1, 4, 5 and 7 and the page case. A kept dismissal covers Done as described
in §2; local transient dismissal still has the lifetime distinction stated
there. Worker emulation, bounded logging and the later-Y assertions remain
requirements of a product implementation.

### Lifecycle pictures after B's stronger push

These are **unimplemented B tests**, not results attributed to small A. Use
one deck with initial Work page, a Home page, and a transient local Done value
initially false. Both pages show the mode and a separate feed label. Calendar
meeting is 11:00–12:00 on 2026-11-02. Before 11:00 it reports no meeting; at
11:00 its report enters meeting and records one light action. At 11:10 tap
Done and switch to Home. A cursor-backed feed has received 41:home, 42:car,
43:office, with `keep: 2`; K=43, visible window [42:car, 43:office]. Its own
entry actions are recorded separately from lights.

At 11:30 perform an unchanged B push and establish the following common
starting point: **Home**, mode picture **Meeting dismissed**, feed picture
**office**, retained window [42,43], total meeting light actions still one.
Then run each lifecycle case from a separate copy of that state:

| Event and served data                                                                                                                             | Expected picture, data and actions                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Replug at 11:31**; calendar still reports the same meeting; reconnect delivers cursor 42 then 43                                                | Home / **Meeting dismissed** / **office** throughout. Window remains [42,43]; zero extra feed entries and zero extra lights. Then cursor 44:home yields feed picture **home**, window [43,44] and exactly one feed entry. This proves the copied K survived reconnection, not just that the worker survived. |
| **Plugin restart at 11:31**; stop the worker, mount with no token, serve the same active meeting; feed connects empty and initially emits nothing | Initial Work page / **Meeting** / **No events** after learning. Dismissal is false; no window or cursor is restored. Zero restart light actions. Deliver cursor 43:office: it is now a first live occurrence, yielding **office** and one feed entry. The prior push's K cannot suppress it across restart.  |
| **Protocol-upgrade reinstall at 11:31**; no transfer token, same meeting, empty new feed connection                                               | Initial Work page / **Meeting** / **No events**, no restored dismissal or window and zero light actions. This is an emulated reinstall, not proof of the installed app's page. Deliver cursor 43 and expect **office** and one feed entry, as for a fresh connection.                                        |

A first install at 11:31 has the same learned picture and no light action.
For the kept-dismissal variant, restart and reinstall instead show **Meeting
dismissed** after the saved true value loads; that different picture is exactly
why kept data is not a substitute for the transient UI lifetime. Cursorless
feeds make no new replay-deduplication promise in these cases.

### Other boundaries of the candidate

- Exercise cursor overlap, equal payloads with different cursors, duplicate
  deliveries, pre-R candidate-only occurrences, R–C bursts, gaps, reordered
  deliveries, epoch reset and journal overflow. A second push cannot lower K.
- For an open expected change, use raw off data with an expected on overlay.
  On both success and failure after R, copied off and reports whose fetch
  began before confirmed predecessor disposal cannot complete the baseline.
  Serve on after a fresh post-disposal fetch in the success case, off in the
  failure case: each is learned without an entry. A subsequent off → on
  observation enters once. Also test a
  completed run still awaiting confirmation, and serial result/follow-on once
  in the predecessor only. Unreadable/older/reset kept loads retain their
  existing evidence checks and take-back behavior.
- For transfer rejection, use duplicate owner keys, a noncloneable UI value,
  changed handlers/initial/expiry, closed showing and removed page. Require
  fresh affected pictures plus the diagnostic baseline, with no comparison
  against mismatched memory. Test a deliberate state-name change as the
  author's fresh-at-push case and an unrelated picture edit as continuity.
- Timeout must still join predecessor termination before fresh reactions run;
  failed join leaves them held. Late history, duplicate commit/retire and stop
  cannot restore authority (`packages/plugin/src/live/shell.ts:968`–`:995`).

## 6. Captured objects remain a documented limitation

Keep post-declaration mutation outside read-identity detection. Captured
objects must remain fixed; changing inputs belong in data or owned UI state.
The analyzer rejects reassigned bindings and parameters but explicitly excludes
property mutation (`packages/plugin/src/live/reaction-identity.ts:79`, `:93`,
`:111`). A captured `const policy = { threshold: 5 }` can retain its identity
when later code assigns `policy.threshold = 10`, invalidating comparison
meaning despite a const binding. Both A and B retain that risk.

Detecting direct property writes alone misses aliases, imported helpers and
collection methods; freezing objects changes author code without proving
arbitrary captured services' meaning. Retain the stated boundary from
`reacting-to-data.md:278`–`:283`, rather than advertise partial detection as
complete. Characterize direct and aliased property mutation as unsupported,
with fixed-literal and reassigned-binding controls. No identity expansion is
part of the narrow correction.

## 7. Remaining evidence and decisions

The UI and pending-overlay paragraphs above are candidate answers, not blank
questions. Their conservative lost-continuity cases are reasons to defer B,
not silently widen the selected small A. Before choosing B, establish:

1. **Feed capability:** which intended transports provide stable ordered
   occurrence/epoch evidence, contiguous progress and replay? The generic API
   proves none of that. Optional adoption retains floors for all other feeds.
2. **Owner matching:** can the proposed declaration-plus-owner-path key
   distinguish factory instances and live container showings without unsafe
   matches? Confirm transfer validation and post-R failure behavior against
   §3's candidate, including its intentional fresh-start cases.
3. **Expected changes:** validate the proposed affected-reaction baseline when
   overlays remain, including completed runs awaiting confirmation. Do not
   trade away kept-data ownership, take-backs or admitted follow-ons.
4. **Cost:** measure snapshot clone/shape validation and journal load with
   representative large values/bursts; choose a bounded memory and overflow
   outcome without increasing existing deadlines. No safe cap is measured here.
5. **Installed page:** on the **Stream Deck + XL**, switch from the initial page
   to another page, push an unchanged deck, and record which page the app shows
   after the successor's appearance replay and any profile request. Record
   app version, revision and page/profile commands with the observed page.
   This observation is still owed and gates a future page-continuity change
   for limit 6; it does not gate small A. Emulation alone cannot establish it.
   Retain the existing
   installed latency and sleep/wake questions in `reacting-to-data.md`'s Limits.

Absent evidence that the remaining waits or repeats justify a broader change,
retain the documented limits with the small floor-retention correction.
