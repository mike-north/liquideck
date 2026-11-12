---
"@liquideck/core": minor
---

Add due work on kept sources, so a kept timer's end is discovered after a
restart or push. `due(data)` returns `{ at, perform }` or `undefined`; end
that work through an action's expected change. A placed key, dial or strip
must read the source for startup to discover it.

One piece is open per source. Later changes, messages and page changes wait
until its runs and continuations end. Due work waits for an exclusive group
instead of superseding its open run, including another source's work. A
later due moment replaces the source's one waiting description. Staleness
compares an earlier press's complete change, including its take-backs and
replacement writes, rather than an intermediate value.

A moment is not performed twice while the deck runs. A failed end logs one
not-performed line naming its source, moment and failed run, and uses
ordinary action rollback. It is not retried while the deck runs; a failed
end is tried again at the next start because its change was taken back,
then performed late and logged late. A run's own kept write remains kept,
so work it ended is no longer due and is not redone. Failed work may already
have affected the world.

Runs begin after their changes are saved. Late work and clock jumps are
logged, and `perform(now)` supplies the clock for choosing the next moment
or omitting effects that are wrong late. Annotate circular source/action
inference with `DueWork | undefined` (TS7022).
