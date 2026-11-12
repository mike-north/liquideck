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
A moment is performed at most once while the deck runs: work still due after
it is performed, because its run failed and its change was taken back, is
tried again when the deck next starts, and work whose effects leave it due is
logged once. Due work's runs start only once its changes to kept data are
kept, so a deck that cannot keep that the work was done, including an old
build during a push, does not perform it.

The deck finds due work only on a kept source a control reads. `nextDue`
includes due work, and `advanceTo` performs what falls due on the way at the
end of the move.

Write `due`'s return type, `DueWork | undefined`, when its work is an action
whose expected change writes the same kept source; TypeScript cannot infer
the two otherwise.
