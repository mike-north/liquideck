---
"@liquideck/core": patch
---

Log a failing source once. A polled source's failure is logged on the first
poll that fails and a feed's on the first reconnect that fails; the same reason
is not logged again, a new reason is, and a source that works again is logged
once as recovered. The image budget's docs now cite the device check's measured
figures.
