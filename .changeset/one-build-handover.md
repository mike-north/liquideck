---
"@liquideck/core": minor
"@liquideck/stream-deck-app": minor
---

Use `deck.handover` on mounted and hosted decks to commit or retire a build,
observe its retirement and open runs, and pass or invalidate kept-data
receipts. Core exports `Handover`, and hosts expose the mounted deck's own
object. Move calls to the former top-level members under `handover`.
