---
"@liquideck/core": patch
---

The deck validates and keeps a plain-data snapshot of each polled report,
as it does for feed events. It keeps own enumerable string fields in records,
list items, and timestamps as plain `Date` values. Custom prototypes and
methods, shared object identity, non-enumerable record properties, symbol
keys, extra list properties, and `Date` subclasses and their extra properties
are lost. Producers can reuse their result objects without changing accepted data.
As before, a feed event's `at` and `seq` stamps replace fields with those names.
