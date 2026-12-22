---
"@liquideck/plugin": patch
---

What a deck's code writes to the console (an action's `console.log`, say) now
reaches the plugin's log beside the deck's own lines, at the console method's
level. Before, it went nowhere on the device.
