---
"@liquideck/core": minor
"@liquideck/stream-deck-app": minor
"@liquideck/simulator": minor
---

Core: `World` now carries the secret store it reads, and `liveWorld` requires
that store. Hosts without secrets can use `noSecrets` from core. This breaks
every `World` implementation and every `liveWorld()` call without options.

Stream Deck host: the host protects its deck's log with the store on its world,
so the world it is given must carry `secrets`.

Simulator: deck logs remove declared secret values obtained from the store.
