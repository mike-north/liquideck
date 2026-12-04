---
"@liquideck/core": minor
"@liquideck/stream-deck-app": minor
"@liquideck/plugin": patch
---

Use `deck.handover` on mounted and hosted decks to commit or retire a build,
observe its retirement and open runs, and pass or invalidate kept-data
receipts. Core exports `Handover`, and hosts expose the mounted deck's own
object. Move calls to the former top-level members under `handover`.

Protocol 13 groups hand-over calls on the worker port. An older installed
LiquiDeck shell requires a fresh plugin install to run protocol 13 builds.
