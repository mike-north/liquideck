---
"@liquideck/stream-deck-app": minor
---

Add `StreamDeckApp.alertSlot(slot)` to request the app's temporary alert on a visible key; resolution acknowledges sending the command, not drawing an alert or restoring an image. The emulated app records alerts and `pluginOperations` (installs and restarts) and retains its installed profile layout across deck replacements.
