---
"@liquideck/core": patch
---

Allow data for an optional shape field to omit the field or set it to
`undefined`. Required fields and value types are still checked.
Code that assigns this data to a type requiring an optional field must now
allow that field to be absent.
