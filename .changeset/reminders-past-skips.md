---
"@liquideck/core": minor
---

Let a kept reminder list continue after a skipped moment. The optional
`wasSkipped(at)` predicate passed to `due` lets the list select its next item
without removing skipped reminders from kept data. A new mount can attempt
those reminders again.
