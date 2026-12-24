---
"@liquideck/core": minor
"@liquideck/plugin": minor
"@liquideck/simulator": minor
"@liquideck/stream-deck-app": minor
---

Support single-model projects for the 15-key Stream Deck.

A fresh literal passed to `defineDeck` rejects 15-key dials and strips in TypeScript. A value annotated as `DeckSpec`, or another widened or spread declaration, is checked at runtime. An inferred `deviceFacts` result narrows its strip by `type`; a value widened to `DeviceFacts`, including `describeDeck(deck).device`, needs an explicit strip presence check.
