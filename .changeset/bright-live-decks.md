---
"@liquideck/plugin": minor
---

Install the SDK shell once, then use `liquideck-plugin push <deck-module>` to replace the running deck from the project's live folder without a reinstall. Incompatible builds are refused. When a supported shell reply calls for installation, the command prints recovery steps for the archive it wrote. Each replacement gets a fresh worker; stopping and terminating the old one aborts runs, closes feeds and reclaims leaked timers.
