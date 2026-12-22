---
"@liquideck/core": patch
---

`key()` and `KeySpec.hold` say what a hold does when a key leaves it out: it
does the key's `tap`, so a key with only a `tap` runs it on a hold. A key with
only a `hold` does nothing on a tap, and a `hold` of `[]` makes a hold do
nothing.
