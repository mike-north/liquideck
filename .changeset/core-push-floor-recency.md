---
"@liquideck/core": patch
---

After a push, a reaction no longer enters again for states the previous build
already handled when a source first returns older data that matches the
previous build's last report. The inherited report boundary now stays until a
report at least as recent arrives, including across a second push prepared
before the first commits; until then the reaction logs that it is waiting.
