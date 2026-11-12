---
"@liquideck/testing": patch
---

The test deck performs work a kept source has due. `fired` lists its actions
beside those of presses and `perform`. `startDeck` with a kept source served
past its due moment performs that work at once, late, as a restart after the
moment does, so a deck's own test shows a restart. `advance` performs the due
work it passes at the end of the advance: on time when the advance ends in
the moment's beat, otherwise late and logged, and each period a recurring
kept source missed in turn. For each kept source with no earlier period still
running, only the runs of the first period the advance passed appear in
`fired` before the promise resolves. A period waiting on an earlier one
remains unfired. To see later periods fire, settle the runs ahead of them by
serving the kept source what `read` shows is kept (the last period's change,
kept already), or with `workRun` or `failRun`. This applies to every action
group; the period-ordering rule is on
[KeptSourceSpec.due](../packages/core/src/source.ts).

Work whose effects leave it due is logged as still due as soon as it is
performed, so a deck's restart test shows the mistake. A waiting run made
stale by a press is logged as not performed; due work's own writes and
take-backs do not invalidate it.
