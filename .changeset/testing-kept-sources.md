---
"@liquideck/testing": minor
---

The test deck holds kept sources in memory, one test deck at a time.
`serving(source, data)` starts a kept source as if `data` were kept, as
after a restart; `serve` stands in for a write mid-run, through the deck's
own `write`, then settles as worked the open runs that expect it, and heals
a `fail`, even when the data is then refused; `fail` makes saving fail from then on, seen at the next save, or
makes the kept source unreadable before it is first read; `read` sees what is kept; and `emit` and `disconnect` refuse a kept
source. The `made-in-its-place` rule places `defineKeptSource` in
`src/sources/`.
