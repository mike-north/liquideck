---
"@liquideck/testing": patch
---

Document TestDeck's on-time due work: advancing to or past a pending
moment records its actions in `fired` at the endpoint. Busy groups skip
work, with a not-performed report in `logged`. A moment missed because
its group was busy is logged and never performed later. This is a known
limit of this version, to be addressed by the later design in #359.
Due work never holds or supersedes presses; a press can supersede it.
Failure and supersession are logged and not retried. A moment is never
performed twice while running; a later moment can schedule more work.
Work already past at startup or owed across a restart is not performed.
`failRun` uses ordinary action rollback and records one due-failure line.
