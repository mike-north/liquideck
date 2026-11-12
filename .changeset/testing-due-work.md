---
"@liquideck/testing": patch
---

Record kept sources' due work in `fired`. A deck started with kept data
past its moment performs that work late; assert `fired` before reading
the source, because a test read itself discovers the source.

`advance` performs passed due work at the end of the move: on time inside
its moment's beat, otherwise late and logged. For each source without
open work, only its first period's effects happen before the promise
resolves. Later periods have changed no data, messages or pages. Settle
the open runs with `workRun` or by serving their expected data to let the
deck ask what is due next. `failRun` takes the change back unless the kept
source was written later. Without a later write the work stays owed until
the next start; with one the change stands, the failed moment is not
retried, and a not-performed line names its source and moment. Every
action group follows this rule.

Work whose expected change leaves it due is logged as still due. A waiting
or open run is stale only when an earlier press changes its due moment;
later presses, unchanged moments and presses before a follow-on existed
do not make it stale.
