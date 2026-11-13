---
"@liquideck/core": minor
---

Add due work to loaded kept sources. `due(data)` gives a moment and what
to perform, or `undefined`. Reaching that moment performs the work; a clock
jump performs passed work at its endpoint. An equal-clock moment performs
now. A changed moment replaces pending work before it arrives.

A busy exclusive group skips an initial set whole, with a not-performed
line. A busy or refused continuation names the skipped action and says the
earlier part's change stays. A moment missed because its group was busy
is logged and not performed later. This is a known limit of this version,
to be addressed by the later design in #359.

Due work never holds or supersedes a run, press or write. A piece's own
actions can share an exclusive group without superseding each other. A
press can supersede due work; a failed action uses ordinary rollback.
These losses are logged and not retried. A refused or failed part drops
remaining effects and continuations with a report for each dropped part.
A running deck never performs the same moment twice.

The deck finds work only on loaded sources. A moment passed during a read
is logged as not performed because its data was not yet read. A moment
already past at startup is not performed. The focus example derives its
elapsed display from kept time independently of whether its end action ran.
