---
"@liquideck/plugin": patch
---

Show the underlying error and recovery steps when an installed plugin refuses a build. The shell sends its installation decision separately from the diagnostic so text quoted in a deck error cannot trigger reinstall advice. Push recognizes the fixed refusal wording from earlier shells and preserves their redraw diagnostics.
