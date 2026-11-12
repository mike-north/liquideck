---
"@liquideck/core": minor
---

Add due work on kept sources: `due(data)` returns a `DueWork`,
`{ at, perform }`, or `undefined`. End that work through its action's
expected change. The kept moment survives a plugin restart, a push or a
reinstall; a control must read the source for startup to discover it.
Annotate `due` as `DueWork | undefined` when its action writes that source,
so TypeScript can resolve their circular inference (TS7022).

Each kept source has one piece of work open at a time. The deck asks what
is due again after its runs and their continuations settle, fail or are
superseded. Later changes, messages and page changes wait too. A recurring
source catches up missed periods through that loop. Work found past is
performed late and logged; `perform(now)` lets the deck omit effects that
are wrong late. A clock jump performs due work at the end of the move.

Runs start after the work's changes and its kept source are saved. This
also prevents a retired build from performing work after a push hands
its data to a successor. A failed run's change is taken back and saved
before settlement, leaving that work owed at the next start only, unless
its kept source was written later. With a later write the change stands,
the failed moment is not retried, and a not-performed line names the
source, moment and reason. Keep the data used by `due` in a separate kept
source when other writes must not prevent retry. A press or another source's due work can still supersede runs in
an exclusive group.

A waiting or open run becomes stale only when a press that arrived before
it changes the due moment to another moment or none. A later press, an
unchanged moment and a press made before a follow-on existed do not make
that run stale. Due writes and take-backs do not make it stale either.
Dropped work is logged with its actual reason; work whose expected change
leaves it due is logged as still due.

Successful work is never performed twice for one moment. The mounted deck
remembers attempted moments until it stops. A stop before completion can
lose the one open period; no later periods were prepared. A failed attempt
may already have affected the world, so make effects safe to repeat and
keep anything that must not repeat outside the work or behind `late`.

See [KeptSourceSpec.due](../packages/core/src/source.ts) for the full contract
and log forms. Surface callbacks cannot turn completed work into a failure
or leave unhandled rejections.
