---
"@liquideck/plugin": patch
---

Show the shell's refusal together with any archive or build-record read failure. When the build record and archive are usable, the install command opens the archive written by push, with shell quoting for the exact path. The CLI keeps a failure exit status until pack or push completes its outcome.
