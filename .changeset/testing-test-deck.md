---
"@liquideck/testing": minor
---

Replace headless buttons, flows and stand-ins with startDeck and serving at the
root import. The test deck drives the same surface contract as the device on a
fixed clock, records actions, and answers the deck's fetches and feed
connections with what the test serves and emits, without reaching the world.
