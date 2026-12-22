---
"@liquideck/plugin": patch
---

A deck that crashes while another is taking over is now logged, reported and retired even when its successor is refused. If the successor is accepted and then crashes while the push is still being answered, the status reports the successor's crash, not the deck it replaced. A first deck that fails to load waits for a push instead of being loaded again on the next slot change.
