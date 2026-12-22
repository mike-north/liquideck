---
"@liquideck/plugin": minor
---

Ship the deck's profile inside the plugin and declare it in the manifest, so it
installs with the plugin and `liquideck-plugin pack` writes one file to open.
When the deck shows a page for any reason but a swipe on the device, the plugin
now moves the device to that page too, so the device and the deck no longer
drift apart after a key that shows a page.
