---
"@liquideck/core": patch
---

Kept sources, polled sources, and feeds now accept data for a nested list
field named `oneOf`, including when the list item is declared in another
JavaScript realm. Whole-deck eval mapping and count-key grading use the same
distinction between nested lists and the closed string choices declared with
`oneOf(...)`.

A list item is recognised as a plain object by the built-in object methods its
realm provides. A shape is not guaranteed to be read correctly in a realm whose
built-in object methods have been deleted or replaced.
