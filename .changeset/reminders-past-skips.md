---
"@liquideck/core": minor
---

Let a kept reminder list continue after a skipped moment. The deck now calls
`due` with a second argument, the `wasSkipped(at)` predicate, even when the
callback declares only `data`. A list can use it to select its next item while
leaving skipped reminders in kept data for a new mount to attempt.
