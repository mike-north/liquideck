---
"@liquideck/core": minor
"@liquideck/stream-deck-app": patch
---

Keys and dials can define `end` for a matching release or cancellation when the page changes or the pressed slot disappears. If updating the deck clock fails during a physical release, the surface consumes the release and cancels the press so its `end` can still run. Closing a container or changing its showing ends its held presses. Within one showing, replacing or removing a key cancels its press if it defines `end`. The handler belongs to the original control and receives its down reading. Releases without a matching down do nothing; one used to act as a tap, or a `press` on a dial. A press held across a page change is now cancelled, even when the same key sits at that place on both pages. A surface calls the new `MountedDeck.cancelPress(control)` when a held control's slot goes away.

When its held key leaves view or its press is otherwise cancelled, the mic example queues a mute behind any earlier unmute. If the mute command fails, the mic stays live and the failure is logged without a retry. Update the deck project's own `@liquideck` packages before pushing to a compatible installed shell.
