---
"@liquideck/simulator": patch
---

Preview decks copied from the deck-kit examples, with or without the Node-only `@ofocus/sdk` installed. The simulator always supplies a stand-in for that SDK. It uses the other stand-ins when Vite has no browser implementation, and sources or actions that need the Mac report their usual failures.

One limit: a project that checks whether one of those native features exists and uses its own fallback may now find a stand-in that fails when called, or fail to load in the preview.
