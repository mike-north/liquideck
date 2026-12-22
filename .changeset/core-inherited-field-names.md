---
"@liquideck/core": patch
---

A data shape can name a field `toString`, `constructor` or any other name every
object inherits, and `defineRoles` accepts such a role name. A source's shape is
compiled and its data checked against own properties only, so a missing
`toString` field is reported as missing and an unlisted one as not in the
schema.
