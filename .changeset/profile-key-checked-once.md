---
"@liquideck/plugin": patch
---

Packing or pushing a deck with no pages now fails at the command line with a message saying a deck needs at least one page, instead of producing a plugin that cannot start. An installed plugin whose `bin/live.json` is malformed now refuses to start with a message naming that file and telling you to pack and install the deck again.
