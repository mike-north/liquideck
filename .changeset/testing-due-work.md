---
"@liquideck/testing": patch
---

The test deck performs work a kept source has due. `fired` lists its actions
beside those of presses and `perform`. `startDeck` with a kept source served
past its due moment performs that work at once, late, as a restart after the
moment does, so a deck's own test shows a restart. `advance` performs the due
work it passes at the end of the advance, late; an advance that ends exactly
on the moment performs it on time.
