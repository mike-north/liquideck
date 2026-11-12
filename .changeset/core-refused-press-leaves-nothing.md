---
"@liquideck/core": patch
---

A refused press leaves nothing behind. A press, a mount's `perform` or what a
run resolves to, whose action's `expect` throws, or whose expected change names
a source another source or feed already has the name of, is now refused before
anything changes: no effect of the set is performed, no expected change stays
laid over a source (`read` no longer reports `expected: true` for good), and no
open run of an exclusive group is superseded.

Every refused set a run resolves to is logged as `the run of <action>: <why>`, and a
press or `perform` refused for an `expect` that throws rethrows what it threw.
