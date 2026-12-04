---
"@liquideck/core": minor
"@liquideck/stream-deck-app": minor
"@liquideck/plugin": patch
---

Retain predecessor kept-file access while accepted work and covering saves drain
within the original retirement deadline. Include core-queued saves in ordered
settlement reports, stop dispatching them during cleanup, and carry source-bound
saved-revision receipts before successor kept reads. Keep unconfirmed old-writer
provenance unknown across pushes. Protocol 11 requires reinstalling the plugin
shell.

Expose `KeptReceipt` and the named `RetirementReport` for host storage evidence.
Deliver receipts or explicit `"unknown"` through `handover.receiveKeptReceipt`,
and use `handover.invalidateKeptReceipt` independently when an old writer confirms release.
Hash kept data only after validation, using the same storage JSON identity on
load and save; refused loads have no receipt identity.
