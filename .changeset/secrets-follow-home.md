---
"@liquideck/secrets": patch
---

The secret store now finds its folder from the `HOME` of the environment it runs in, so a deck worker started with its own `HOME` reads and stores secrets there and never reaches the real home folder. When `HOME` is missing, empty or relative, a source or action that declares a secret fails, and the deck's log says which of the three it saw and to set `HOME` to the absolute path of the home folder; a deck that declares no secret is unaffected.
