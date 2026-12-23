---
"@liquideck/core": patch
---

Drawing and layout now read the grid and picture sizes from the deck's device instead of assuming the Stream Deck + XL. `DeckSpec.device` is typed `DeviceType`. Nothing a deck does changes.
