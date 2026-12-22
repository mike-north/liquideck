---
"@liquideck/core": patch
---

Keep the last reading stale when a source returns malformed data, with concise diagnostics that identify unreadable fields and protect secret values. Feed events are checked as captured and recover when a valid event arrives.
