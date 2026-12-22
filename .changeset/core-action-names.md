---
"@liquideck/core": patch
"@liquideck/testing": patch
---

The deck refuses two different actions with one name, such as the built-in
`openUrl` beside a deck's own `openUrl`. `fired`, `failRun` and the deck's log
tell actions apart by name, so a test could not tell them apart and `failRun`
could fail the wrong one. A press that is a value is refused when the deck
mounts; a press that is a function, at the first press that fires the second
action, with none of its effects. The same action used twice, and a deck's own
`openUrl` with no use of the built-in, are fine.

Fixes #195
