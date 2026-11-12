---
"@liquideck/core": minor
---

Add due work: a kept source can say what it has due. `defineKeptSource`'s
spec takes an optional `due(data)`, which returns a `DueWork`, `{ at, perform }`,
or `undefined` when nothing is due. The deck works it out again whenever the
kept data changes (when it loads, at each write and at each take-back), and
performs it at its moment, snapped to the beat unless made with `exact`, as a
press's effects are performed. Nothing else is kept, so work due at a moment
still happens after a plugin restart, a push or a reinstall: a focus timer's
end is performed even if the plugin stopped before it.

Work the deck finds already past, when it starts or after the clock jumps
past it, is performed at once, late, and logged as
`<kept source>: what was due at <moment> was performed late, at <moment>`.
`perform(now)` is given the clock, so a deck decides what is wrong to do late.
Work that moves itself on to a moment that has also passed is performed again
at once, late, so a recurring kept source catches up each period it missed; a
deck that wants to skip them works out the next moment from `now`.

Each moment is performed at most once while the deck runs, even when the work
moves back to a moment it already performed. Work still due after it is
performed, because its run failed and its change was taken back, is tried
again when the deck next starts. Work whose effects leave it due is logged
once its runs have worked, so work that a run's `write` ends is not reported.

Due work's runs start only once its changes to kept data, and the kept source
itself, are kept. A deck that cannot keep its kept data, including an old
build during a push, performs none of them, whether the work ends through an
expected change or through a run's `write`, and logs
`<kept source>: what was due at <moment> was not performed: <why>`. The same
line says when a press supersedes a run of the work before it starts. A run
of the work that waits behind an earlier press starts only if the kept source
still has that work due at that moment once the press is performed, so a new
start pressed first is never undone by the end it replaced.

A `due` that throws, or gives anything other than due work or `undefined`
(such as `null`, a moment that is not a `Date`, or an invalid `Date`), is
logged as `<kept source>: what is due could not be worked out: <why>`, and
nothing is due; the load, write or take-back that asked goes on as usual.

When the deck starts, it finds due work only on a kept source a control
reads. `nextDue` includes due work, and `advanceTo` performs what falls due on
the way at the end of the move.

Write `due`'s return type, `DueWork | undefined`. Its work changes the same
kept source, so without the annotation TypeScript reports that the kept
source implicitly has type `any` (TS7022).
