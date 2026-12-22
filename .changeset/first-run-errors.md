---
"@liquideck/plugin": patch
"@liquideck/simulator": patch
---

Show the deck on the first `liquideck-simulator` run in a new project. The page
and the deck could load two copies of core, and the page then refused the deck
as not made by `defineDeck` until the simulator was restarted.

Report every `liquideck-plugin` failure. A deck that could not be built, a
missing file and an unknown option printed nothing and exited 0, which for a
push reads as "running". They now print the reason and exit 1, or 2 for a usage
mistake. `--help` prints the usage. A missing deck file also stops
`liquideck-simulator` with a message.
