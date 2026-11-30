---
"@liquideck/plugin": patch
---

Show the underlying errors and recovery steps when an installed plugin refuses a build. The shell reports its fresh-install decision separately from error messages. Push also recognizes the recovery wording shipped by older plugins and preserves any redraw failure they report. Fresh-install advice includes a shell-safe command for the archive written by push. If packaging fails, show that failure alongside the refusal and withhold uninstall instructions.
