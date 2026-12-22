---
"@liquideck/core": minor
"@liquideck/plugin": patch
---

A live world no longer logs a polled source's failure on every fetch, and
`LiveWorldOptions.log` is removed. The deck logs a failing source once per
reason and once on recovery (`mountDeck`'s `log`); the live world's own
per-fetch line duplicated it, so one outage was a line every poll. The plugin
no longer passes the option.
