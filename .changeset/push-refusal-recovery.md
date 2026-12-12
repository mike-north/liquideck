---
"@liquideck/plugin": patch
---

Show the underlying errors and recovery steps when an installed plugin refuses a build. The shell reports its fresh-install decision separately from error messages. Push also recognizes the recovery wording shipped by older plugins and preserves any redraw failure they report. Fresh-install advice includes a shell-safe command for the archive written by push. If packaging fails, show that failure alongside the refusal and withhold uninstall instructions.

If a reused build directory differs from the freshly generated files, push directs the author to delete that directory and retry, even if a worker for the same build is still running. A refusal from an incompatible shell stays a refusal when the reply identifies the exact push.
