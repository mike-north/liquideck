---
"@liquideck/simulator": patch
"@liquideck/stream-deck-app": patch
---

Keep the simulator's current images and diagnostics bounded as a deck runs.
The emulated app keeps the latest image of each visible slot separately from
its optional command, request, alert and plugin operation histories. History
is recorded by default for tests that inspect those sequences. Violation
handlers receive a typed kind identifying what the app would get wrong.
