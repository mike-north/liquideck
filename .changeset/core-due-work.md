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
at once, late, so a recurring kept source catches up each period it missed.
[KeptSourceSpec.due](../packages/core/src/source.ts) gives the period-ordering
rule, its cost for a long run, and how an action that steps from kept data
builds on an earlier period's change. Messages and page changes happen at
once. A press, or another kept source's due work in the group, still
supersedes the work's runs in that group. Each superseded period is logged
as not performed, and the data goes back to where the last period found it
unless the press changes it. Work left due at that remembered moment is
performed again only when the deck next starts. A deck that wants to skip
missed periods works out the next moment from `now`.

The work must end through the expected change of an action `perform` returns.
The deck checks this as the work's runs start, and logs work its effects
leave due as
`<kept source>: what was due at <moment> is still due after it was performed; it is performed again when the deck next starts`.
Work that ends only through a run's `write`, or a follow-on effect, ends after
that check, so it is logged that way too; and if a push hands the kept data
to the new build while that run is going, the run's write is not kept and the
new build performs the work again.

A moment is performed at most once while the deck runs and the work stays
due at it, even when the work moves back to a moment it already performed.
Work still due after it is performed, because its run failed and its change
was taken back, is tried again when the deck next starts. Later writes
prevent earlier periods' changes from being taken back: failed
or superseded earlier periods are lost, even across a restart. Only the last
period's change can be taken back when the whole burst is superseded.
Once the clock moves
on, the deck forgets moments the work is no longer due at, so it remembers no
more than the moments in play, and new work due at a forgotten moment is
performed. Work found due at a moment still remembered is logged once, when
nothing else in the log says why, as
`<kept source>: what is due at <moment> was performed already; it is performed again when the deck next starts`.

Due work's runs start only once its changes to kept data, and the kept source
itself, are kept. A deck that cannot keep its kept data, including an old
build during a push, starts none of them, and logs
`<kept source>: what was due at <moment> was not performed: <why>`. The same
line says when another run of its group supersedes a run of the work, before
or after it reaches the world, even if another of its runs went ahead. Each
waiting run is checked again as it is about to reach the world. Only a
press's changed data, or a press-made change being taken back, can make it
stale; due writes and take-backs from any source cannot. A stale run is
logged in the not-performed form with `a press changed what was due` as the
reason. Re-saving equal data does not change what is due. The rule identifies
work only by its moment: replacing it with different work due at the same
moment still lets the old run start. `perform` retains the work object as
its receiver, so class-based work can read its own data.

A run's results and its `whenWorked` follow-on belong to the same period;
the period-ordering rule applies to their runs too. A throwing surface
`changed` callback neither changes the attribution of performed work nor
leaves an unhandled rejection. If a run cannot leave its gate, it settles
before the runtime reports that it was not performed, so later periods can
proceed and the settled moment can be forgotten.

A `due` that throws, or gives anything other than due work or `undefined`
(such as `null`, a moment that is not a `Date`, an invalid `Date`, or a
`perform` that is not a function), is logged as
`<kept source>: what is due could not be worked out: <why>`, and nothing is
due; the load, write or take-back that asked goes on as usual.

When the deck starts, it finds due work only on a kept source a control
reads. `nextDue` includes due work, and `advanceTo` performs what falls due on
the way at the end of the move.

Write `due`'s return type, `DueWork | undefined`, when its work is an action
whose expected change writes the same kept source: without the annotation,
TypeScript reports that the kept source implicitly has type `any` (TS7022).
