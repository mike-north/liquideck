---
"@liquideck/testing": patch
---

Document TestDeck's due work: advancing to or past a pending moment records
its actions in `fired` at the endpoint. Work equal to the current clock
performs now. Only loaded kept sources contribute due work; a moment
passed during a read is logged as not performed because its data was not
yet read. Past moments at startup are not performed or recorded in `fired`.

A busy initial set is skipped whole. A busy or refused continuation names
the omitted action while keeping the earlier part's change. A moment missed
because its group was busy is logged and not performed later. This is a
known limit of this version, to be addressed by the later design in #359.
Due work never holds or supersedes a run, press or write. A press can
supersede due work, while a piece's own actions do not supersede each other.
Failure and supersession are reported and not retried; a running deck never
performs one moment twice. `failRun` applies ordinary rollback. Remaining
work after a refused or failed part is dropped with diagnostics.
