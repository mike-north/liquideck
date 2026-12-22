---
"@liquideck/simulator": minor
---

Replace createSimulator with the `liquideck-simulator` command, whose page
drives JSX decks through the same surface contract as the plugin, including
pages, holds, dials and the deck clock. The package exports nothing: the
command is its whole interface. Remove the old simulator FIFO.
