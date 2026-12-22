---
"@liquideck/core": patch
---

`openUrl`'s doc says it is fired, failed and logged like any other action but
checks its payload when it is called, and that it expects no change of data,
so no control shows it as pending.
