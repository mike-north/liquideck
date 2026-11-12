---
"@liquideck/testing": patch
---

The test deck performs work a kept source has due. `fired` lists its actions
beside those of presses and `perform`. `startDeck` with a kept source served
past its due moment performs that work at once, late, as a restart after the
moment does, so a deck's own test shows a restart. `advance` performs the due
work it passes at the end of the advance: on time when the advance ends in
the moment's beat, otherwise late and logged, and each period a recurring
kept source missed in turn; in an exclusive group, each period's run fires
once the test settles the one before it by serving the kept source. Work whose effects leave it due is logged as still
due as soon as it is performed, so a deck's restart test shows the mistake.
