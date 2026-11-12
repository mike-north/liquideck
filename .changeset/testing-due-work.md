---
"@liquideck/testing": patch
---

Record kept sources' due work in `fired` and their reports in `logged`.
A restart test starts with kept data past its moment and asserts `fired`
before reading the source, because a test read itself discovers the work.
`advance` performs due work at its endpoint. Later periods wait for the
open piece's runs to settle, and due work waits for an exclusive group's
open run instead of superseding it.

A moment is not performed twice while the deck runs. `failRun` records one
due failure line naming the source, moment and failed run, with ordinary
failed-action rollback. It is not retried while the deck runs; a failed
end is tried again at the next start because its change was taken back,
performed late and logged late. A run's own kept write remains kept, so
work it ended is no longer due and is not redone.
