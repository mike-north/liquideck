---
"@liquideck/stream-deck-app": patch
---

A key going down that throws is logged as "A key going down failed" rather
than "A key going down was refused". The key is still pressed when its own
`down` throws, so it gets its `tap` and `up`; "refused" stays for a press
whose release performs nothing.
