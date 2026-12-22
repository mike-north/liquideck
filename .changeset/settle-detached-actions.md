---
"@liquideck/plugin": patch
"@liquideck/stream-deck-app": minor
---

Let a committed replacement's detached predecessor finish its open action executions for up to one second before stopping its deck and terminating its worker. Idle predecessors stop immediately, and the replacement remains usable during settling. Shutdown and worker failure cancel the grace while preserving owned, bounded cleanup.

Read core's scalar count through `HostedDeck.handover.openRuns`, and query fresh, correlated counts over the worker port so queued input, serial actions and stale reports cannot cause early retirement. Completed expectations, source operations and leaked timers do not prolong settling.

Advance the fixed-shell protocol to 3. Shells using the previous index-based protocol also need a reinstall to provide run reporting and bounded settling; deck-code replacement alone cannot update an installed shell's lifecycle behavior.

Preserve complete builds published while an acknowledged predecessor settles, including before pointer/request selection and while older storage is being removed. Only previously accepted obsolete builds are deletion candidates. Private producer ownership protects publication through selection and acknowledgement; uniquely claimed old storage can be removed without deleting or blocking a fresh publication of the same hash. Genuinely obsolete accepted builds still get cleaned up.
