---
"@liquideck/core": minor
"@liquideck/testing": patch
"@liquideck/stream-deck-app": minor
"@liquideck/plugin": minor
---

React to entering a state from data, UI state or the clock, across the whole
deck. Initial readings and first source reports establish starting points;
clock walks react at their endpoint. Tests record reaction actions in
`fired`, and the places check keeps reactions beside controls.

Uncommitted mounts draw and discard entries until commitment. A standalone
commit takes fresh starting points. During a push the predecessor retires
and supplies its last reaction items and reading times before the successor
commits. Matching names and read definitions (including their helpers, captured
constants and source contracts) continue from that history; the branch may
consult a different subset of those sources. Give reactions stable names for
continuity when moving within a file. Captured definitions include their
resolved paths, so moving them across files can start fresh.
The first comparison requires a newer candidate observation; later entries
continue from that point. New, renamed or changed readings
start fresh with a diagnostic. A failed or unanswered predecessor also gives
each reaction a logged fresh start within the retirement grace. Both builds
date observations using the shell's clock. The predecessor transfers report
times and digests for all its sources, including those outside the last branch.
An entry requires each consulted report to meet its source's time floor or
supply matching digest evidence from that observation. A successful comparison
ends reading-time ordering. Each source's floor clears when that source catches
up or the reaction takes a fresh baseline. Other floors remain across later
comparisons and pushes. Waiting logs once per reaction and source.
For a feed, retaining the predecessor's latest event establishes catch-up even
when the new connection has a shorter history. Fingerprints are memoised and
computed only when retirement or a report floor needs them.
UI and kept changes cannot advance another source's reports. A performed entry is included
in the transferred point even if it used cached auxiliary data after a failed
refresh. First mounts commit without predecessor history and issue no push
warning. A failed predecessor and a missing retire reply have distinct reasons.

The transfer preserves source observation times and the kept revisions each
reading used. Each owning build advances a kept source's operation counter;
saves retain the operation they serialized. The separate retire report names
held and confirmed saved revisions. Before storage receipts are available,
only an unchanged fully saved value can match a load; other loads have unknown
provenance. Constructed evidence can establish an older file, which cannot produce a reverse
entry: after required loads settle, the successor establishes a fresh baseline
and logs the rollback. Unprovable revisions also receive a logged fresh start.
A successful own load supplies its local revision-zero root to the next build
unless it bound to known inherited evidence. Hosts must let the predecessor's
saves drain before allowing successor kept reads; the plugin enforces that
storage ordering separately from reaction commitment.
UI or clock changes cannot bypass revision checks. Future normal entries
remain eligible after a baseline.

A transfer waits for an evaluation's reads to finish before identifying a
kept dependency its branch has left behind. That case has a separate diagnostic
from unprovable revision evidence. Its fresh baseline waits for any older-data
recovery still in progress and uses an observation whose reads supplied data.
A failed read can identify an omitted dependency but cannot supply a baseline;
an unanswered first poll cannot supply one either. A source the reaction still
needs but cannot read retains the predecessor's point and prevents entries
until a read succeeds, including when storage refuses retries. Recovery
and kept-data fresh starts can absorb an entry caused by a press; the press
itself and its data changes still run.

A replacement that has not loaded a source relays its inherited held and saved
evidence to the next build, even without a local read. Failed reads still used
by a reaction share one retry on ordinary input or a successful report from
another source that reaction reads. Reports outside its dependencies, clock
changes and failure delivery grant no retry and add no wake.
Storage/world ports can withdraw retry authority after release or while a
previous writer is unconfirmed.

Hand-over history is opaque to authors. Only retire produces its nominal token, which hosts forward unchanged.
Hosts use commitWithoutHistory for an unavailable predecessor, with a named and
runtime-validated cause. The plain commit method takes only retired history.
Unrecognised tokens are logged and treated as failed history before commitment. The reply remains eligible until
the existing retire grace ends, even after the predecessor's runs settle.

Read analysis loads the pinned TypeScript compiler only during deck builds.
Analysis failure or an unresolved read leaves the build usable and starts the
affected reaction fresh with a diagnostic during replacement.

Explicitly requested run results are performed and logged even before
commitment. The shell accepts the replacement after replay acknowledgement
and waits for the predecessor's retire reply before enabling its reactions.
Kept-data ownership transfers separately afterward. Retiring the predecessor ends new automatic entries. Already admitted work,
its returned effects and `whenWorked` follow-ons retain their bounded chance
to finish.
Withheld navigation and alerts from a retired build return failures and are
logged, as is input queued for a candidate whose preparation is refused.
The worker protocol is now 10, requiring a reinstall when updating an installed
shell from the preceding protocol.

### Known limits at a push

- Repeating feed values can match an older occurrence in the new connection.
  A fresh read before the latest event arrives can repeat an entry; a retained
  occurrence need not identify the same delivery. The line is
  `the reaction <name>: on push: <source> used an earlier matching report`.
- Matching data from an older completed observation releases that source's
  floor even when observation-time ordering still refuses the comparison.
  A later read of newer cached data that is still behind the predecessor can
  repeat states already entered. The same earlier-matching-report line identifies it.
- A custom host that prepares a third build before the intermediate build
  commits can repeat entries after an older matching report supplies the
  forwarded time. The earlier-matching-report line appears in that intermediate
  build. The plugin serializes these activations.
- A feed delayed by multiple events can supply an intermediate event with a
  sufficiently recent receipt time. This can repeat the intermediate and final
  entries. The line is
  `the reaction <name>: on push: <source> met the report time but may still lag in events`.
- A branch can enter and leave a state while one of its polled sources waits
  for its next report. Those short-lived entries can be missed during the hold,
  which fits within one cadence when polling succeeds on schedule.
  It logs `the reaction <name>: waiting on push: <source> has not caught up`.

Captured declarations also have limits: object and array bindings follow their
initializers, while mutable or reassigned bindings, enclosing parameters and
unresolved imports start fresh. Later property edits to captured objects are
not analyzed; captured values are treated as fixed at declaration. Reported
source values, including nested objects and dates, must not be mutated by reads
or expected changes.

A pushed build also starts its UI state and page anew. If a reaction keeps its
old item but a Done dismissal or page choice is lost, that difference can
perform the entry again. The first accepted differing item that reads UI state
or the page logs `the reaction <name>: on push: UI state or page may have restarted`.
This line identifies a possible cause; it does not establish that a reset was
the only change. Later ordinary entries after the comparison do not log it.

Hosts query retry permission through `World.canRetryLoad` and
`KeptStore.canRetryRead`. The query grants another data-load attempt, never a
retry of failed reaction effects. History and entry behavior are otherwise
unchanged.

Retirement preserves the follow-ons of work already admitted. A successful run
can perform both its returned effects and its `whenWorked` set before stop;
both keep the ordinary refusal and failure logs.

The mounted and hosted lifecycle operation is `retire()`, and the mount's host
clock is `now`, matching the surface's provider. After an unanswered retirement,
the plugin joins
the old worker's termination before starting the new deck's reactions. A late
history reply cannot reset or commit the new deck again. If termination cannot
be confirmed, the new automatic entries remain held.
