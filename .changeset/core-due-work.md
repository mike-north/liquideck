---
"@liquideck/core": minor
---

Add on-time due work to kept sources. `due(data)` returns a future
`{ at, perform }` opportunity, or `undefined`. Reaching that moment while
the deck runs performs its effects; a clock jump performs them at its
endpoint. A changed moment replaces the pending one before it arrives.

Busy exclusive groups skip the work, including a busy follow-on, with a
not-performed line. A moment missed because its group was busy is logged
and never performed later. This is a known limit of this version, to be
addressed by the later design in #359. Due work never holds or supersedes
a run, press or write. A press can supersede open due work, logged as
not performed. A failed end is logged once and uses ordinary action
rollback. Neither loss retries the moment. A running deck never performs
the same moment twice; only a later moment schedules more work.

Work already past at startup or owed across a restart is not performed.
The focus example derives its elapsed display from kept time independently
of whether its end action ran.
