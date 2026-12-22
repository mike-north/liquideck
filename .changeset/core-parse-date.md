---
"@liquideck/core": minor
---

Add `parseDate(value)` for a client's date at the fetch boundary. Only
`null` and `undefined` mean no date; valid `Date` objects return as is.
Strings must use ISO calendar notation, with date-only strings meaning
local midnight and offset-free date-times meaning local time. Invalid
dates, non-ISO strings and unsupported types throw so counting and filtering
fail the refresh rather than silently losing an item. Shapes still require
`Date` values.
