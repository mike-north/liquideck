---
"@liquideck/core": patch
---

Align the `openUrl` OmniFocus example with deck-kit. Validate the selected
task's ID, including repeating-task IDs, before requesting the explicit
task URL. Report invalid IDs through the deck's action-failure log.
