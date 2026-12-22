---
"@liquideck/stream-deck-app": minor
---

Add the package that holds LiquiDeck's model of the Stream Deck app: `hostDeck`,
which hosts a deck on the slots the app reports and keeps the device's page in
step with the deck's; the `StreamDeckApp` seam it drives; `profileLayout`, which
decides which slots of each profile page carry the plugin's action; and
`emulateStreamDeckApp`, the app played in process as hardware runs observed it,
which reports what the real app would get wrong through a `violation` handler.
