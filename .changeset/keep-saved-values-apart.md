---
"@liquideck/plugin": minor
---

The plugin now saves kept values under `~/.local/state/liquideck-kept`.
If your profile has saved values in `~/.local/state/liquideck`, quit
Stream Deck to stop the old plugin and check on the real devices that
nothing is waiting to be undone. Create the `liquideck-kept` parent
directory, then move the entire profile folder into it in one rename
while the destination folder is absent. Restart Stream Deck. The plugin
log gives the paths for your profile. Fresh installs with no former
saved values start normally.
