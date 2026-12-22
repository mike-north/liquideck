---
"@liquideck/core": minor
"@liquideck/testing": minor
---

A test reaches a source's next fetch without knowing its cadence:
`advanceToNextFetch(source)` on the test deck moves the deck clock to the
moment the deck next fetches that polled source, whether the source names its
own `cadenceMs` or uses the 30 s default, and resolves once the fetch's answer
reached the deck. What falls due on the way happens, as with `advance`. Unlike
`replug()`, no other source is fetched out of turn, and a control shows
something new only when what it reads changed, so a test that serves a new
value and moves to the fetch shows that the scheduled fetch delivered it. Use
it instead of advancing by a cadence the test retyped or imported, and instead
of `replug()`, which fetches every source at once and so passes whether or not
the deck fetches on its schedule.

The mounted deck gains `nextFetch(source)`, the exact moment the deck next
fetches a polled source: one cadence after where the deck clock stood when its
last fetch answered or failed.

After `stop`, `nextDue()` no longer answers a source's next fetch or a feed's
reconnection, which a stopped deck never performs, so it agrees with
`nextFetch(source)`.
