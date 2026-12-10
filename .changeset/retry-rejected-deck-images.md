---
"@liquideck/stream-deck-app": patch
"@liquideck/plugin": patch
---

Retry rejected key and touch strip images so a still deck can recover without another press or state change. The updated worker retries direct sends when it receives the rejection. The updated shell also retries images it releases after activation. Retries share the image budget, respect the animation cadence, and stop when superseded or when their slot or deck goes away. A sustained failure is reported once per slot and reason while retries continue.

Pushing a new worker leaves the installed shell in place. Older shells log a rejection for an image released after activation. The key or slice can stay stale until another redraw sends an image for that slot.
