---
"@liquideck/core": minor
"@liquideck/stream-deck-app": minor
---

Core exports `Handover`, and hosts expose the mounted deck's own object.
This is a breaking API change with no aliases. Access `commit`,
`commitWithoutHistory`, `retire`, `retirement`, `receiveKeptReceipt`,
`invalidateKeptReceipt`, and `openRuns` through `deck.handover` on mounted
and hosted decks.
