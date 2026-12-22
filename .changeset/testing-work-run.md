---
"@liquideck/testing": minor
---

Add `workRun(action)` to the test deck: the oldest open run of the action works, and its follow-on is performed. Like `failRun`, it passes over a run the deck has aborted. A run that expects no change of data, such as `openUrl`, can now work in a test. `fired` lists a follow-on's actions after the action they waited on, and a follow-on the deck refuses is logged rather than rejecting `workRun`.
