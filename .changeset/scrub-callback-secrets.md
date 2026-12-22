---
"@liquideck/core": patch
---

A failing action or feed no longer writes a declared secret's value to the log; the value is scrubbed as it already is for fetch failures. An action or feed whose run was superseded or stopped while its secrets were being looked up no longer starts.
