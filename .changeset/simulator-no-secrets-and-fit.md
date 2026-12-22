---
"@liquideck/simulator": minor
---

Add `liquideck-simulator --no-secrets`, which runs the deck on an empty secret
store so every secret reads as not stored and the user's own store is never
opened, and `--help`. The deck viewer now scales the whole deck down to fit a
window narrower than the device, keeping its proportions and hit targets.
