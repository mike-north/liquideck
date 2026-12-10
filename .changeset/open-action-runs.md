---
"@liquideck/core": minor
---

Expose the number of action executions whose outcomes the world has not yet reported through `MountedDeck.handover.openRuns`. Count aborted executions until they settle, and exclude completed runs retained only for expected source changes. Surfaces can use this count with a bounded retirement deadline without receiving action details.
