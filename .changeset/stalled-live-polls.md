---
"@liquideck/core": patch
---

A polled fetch that has not answered 60 seconds after the live world started it
now fails. The deck keeps the last value, marked stale, and polls again on the
source's cadence. The abandoned fetch can keep running, but its late outcome
never reaches the deck.
