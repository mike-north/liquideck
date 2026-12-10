---
"@liquideck/core": minor
"@liquideck/plugin": minor
---

Add `defineUndo` for actions that need one saved undo record before their start callback runs. The plugin confirms a durable save after flushing the record and its directory entries. A missing save reply can leave the key showing saving indefinitely.

List each `defineUndo` slot in the deck's `undos`. Every listed slot loads at mount, even when no control reads it. The deck refuses an unlisted start before saving or dispatching the effect. The running deck attempts overdue undos automatically, including after remount. An explicit undo can end the effect early. Both callbacks use the saved record's ID. The service must safely handle repeated undo requests for that ID and reject a late start for the same ID after undo succeeds. A retry can overlap an earlier request that did not answer.

Once the service confirms reversal or absence, the deck retries only saving the completion. Timeouts and retries require a scheduled moment the deck clock can reach. While the save is outstanding, a key reading the slot can show that the effect is undone and the save is pending or failed. The deck accepts another start only after the slot is durably clear.

Do not copy saved undo files between profiles or change which account a saved name means while an undo may be owed. Within one plugin process, the incoming build waits for earlier writers to release before reading or writing a protected slot. Cross-process locking, push and transfer refusal, recovery when no keys are showing after a plugin restart, and upgrade cutover remain open.
