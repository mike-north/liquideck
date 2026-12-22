---
"@liquideck/plugin": patch
---

A deck that was waiting for the Stream Deck's slots now loads when they
arrive, even if a push of a different build was refused in the meantime.
Before, that refusal made the deck wait for the next push instead, so it stayed
dark although its slots had appeared.

Likewise, a deck that failed and waits for its next push is no longer reloaded
by slot changes after a push of a different build was read.
