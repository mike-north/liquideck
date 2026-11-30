---
"@liquideck/plugin": patch
---

Pack and push share ownership of an output folder while selecting a build, awaiting a push response or writing an installable. A command that finds the output already owned or encounters an unusable claim exits 3 with a diagnostic, including when permissions prevent reclaiming a stale claim. CLI help lists the exit statuses for both commands.

Installable archives are replaced atomically and retain an existing regular archive's access permissions. Pack and push never open the existing archive path for writing, so a FIFO at that path cannot stall a producer.
