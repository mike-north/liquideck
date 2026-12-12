---
"@liquideck/plugin": patch
---

Pack and push share ownership of an output folder while selecting a build, awaiting a push response or writing an installable. A command that finds the output already owned or encounters an unusable claim exits 3 with a diagnostic, including when permissions prevent reclaiming a stale claim. CLI help lists the exit statuses for both commands.

Pack and push leave a read-only archive intact and report why a replacement could not be written. A writable archive is replaced atomically with its access permissions preserved. Archive publication replaces a FIFO at its destination without opening the FIFO for writing.
