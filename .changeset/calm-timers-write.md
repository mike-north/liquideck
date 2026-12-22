---
"@liquideck/core": minor
---

Allow dispatched due actions to write their own source and ordinary kept data
without holding up input. Waiting requests can be cancelled or overtaken by
newer ordinary writes. Detach rejects parked requests while active bodies may
make non-waiting writes during retirement grace. A saved acknowledgement after
successful idempotent undo prevents replay from that record on restart.

Ordinary changes apply to restored fields when they cancel a waiting due
write. Each request names its own blocker, and refused retirement writes
start no kept read.
