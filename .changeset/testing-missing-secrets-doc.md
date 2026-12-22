---
"@liquideck/testing": patch
---

`StartDeckOptions.missingSecrets` now says what a source with a missing secret
does to the data a test served for it: the data never reaches a key. The
reading has no `value` and is stale.
