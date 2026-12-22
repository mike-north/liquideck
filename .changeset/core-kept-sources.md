---
"@liquideck/core": minor
---

Add kept sources: world data the deck keeps itself, such as when a focus
timer ends. `defineKeptSource({ name, shape, initial })` makes a
`KeptSource`, which a key reads with `view.data` like any source. An
action's expected change (`patch`) is written at the press and taken back
if the run fails or is superseded; a run can also `read` and `write` it, and
a polled source's `fetch` can `read` it. Saves are one at a time and
coalesce to the latest value. A kept source that cannot be read has no
value and is stale, and a failed save keeps the new value and marks it
stale; both are logged once per reason. Kept data that no longer fits its
shape starts from `initial`, is logged, and is set aside at the first
write.

A press waits to start while kept data it changes loads, and presses and
writes keep their input order: a run's `write` made while an earlier press
of its exclusive group, or one that changes the same kept source, still
waits is held until that press starts, and dropped if that press supersedes
the run. A run's `write` made after its `signal` aborts (it was superseded,
or the deck stopped), or after the run settled, is dropped too. A write that
is dropped or fails is logged once and rejects for code that awaits it; one
nothing awaits is never reported as an unhandled rejection, so it cannot end
the deck.

Source names stay case-sensitive: `focus` and `Focus` are two kept sources,
each with its own data, and a `KeptStore` keeps each name in its own place.

`World` gains `load` and `keep`, and `World.fetch` now takes the deck's
`read` as `reads`. `liveWorld({ kept })` takes a `KeptStore`; with none, the
world keeps kept data in memory for its life.
