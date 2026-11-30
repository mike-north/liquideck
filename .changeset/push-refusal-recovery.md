---
"@liquideck/plugin": patch
---

Show the underlying error and recovery steps when an installed plugin refuses a build. Fresh-install advice includes a shell-safe command for the archive written by push, even when an older plugin reports the refusal. If packaging fails, show that failure alongside the refusal and withhold uninstall instructions.
